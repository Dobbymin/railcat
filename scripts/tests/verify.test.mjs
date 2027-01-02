import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInstaller } from "../install.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const VERIFY = "skills/railcat/templates/project/.claude/skills/verify/SKILL.md";
const RESULTS = ["통과", "실패", "미실행", "해당 없음"];

describe("verify skill and principle documents", () => {
  it("ships the verify template with a copied install, although its folder is hidden", () => {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-verify-inst-"));
    try {
      runInstaller({ dest, copy: true });
      assert.equal(fs.existsSync(path.join(dest, VERIFY.replace(/^skills\//, ""))), true);
    } finally {
      fs.rmSync(dest, { recursive: true, force: true });
    }
  });

  it("keeps verification in Core, without a reference into an optional pack", () => {
    const own = ["references/verify.md", "templates/project/.claude/skills/verify/SKILL.md", "templates/project/.claude/skills/verify/verify.sh"]
      .map((f) => `skills/railcat/${f}`);
    const shared = ["playbooks/verify.md", "playbooks/test.md", "playbooks/steps/verification.md"];
    for (const rel of [...own, ...shared]) assert.doesNotMatch(read(rel), /railcat-(scaffold|migrate|deploy)/, rel);
  });

  it("uses the same four results in the skill, the worker report and the PR template", () => {
    assert.match(read(VERIFY), /^---\nname: verify\ndescription: \S/);
    for (const rel of [VERIFY, "agents/railcat-worker.md", "skills/railcat-github/templates/github/pull_request_template.md"]) {
      for (const result of RESULTS) assert.ok(read(rel).includes(result), `${rel}: ${result}`);
    }
  });

  const VERIFY_SH = path.join(REPO_ROOT, path.dirname(VERIFY), "verify.sh");
  const PR_SH = path.join(REPO_ROOT, "skills/railcat-github/scripts/pr.sh");

  // a clone with an origin, on an issue branch, with the verify skill committed, plus a second worktree
  function withRepo(fn) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "railcat-verify-")));
    const repo = path.join(root, "repo");
    const wt = path.join(root, "wt");
    const sh = (cwd, command, env = {}) =>
      spawnSync("bash", ["-c", command], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
    const git = (cwd, ...args) =>
      execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
    const v = (cwd, args, env) => sh(cwd, `bash .claude/skills/verify/verify.sh ${args}`, env);
    try {
      git(root, "init", "-q", "--bare", "-b", "main", "origin.git");
      git(root, "init", "-q", "-b", "main", repo);
      fs.mkdirSync(path.join(repo, ".claude/skills/verify"), { recursive: true });
      fs.copyFileSync(VERIFY_SH, path.join(repo, ".claude/skills/verify/verify.sh"));
      fs.writeFileSync(path.join(repo, "app.txt"), "broken\n");
      git(repo, "add", "-A");
      git(repo, "commit", "-qm", "init");
      git(repo, "remote", "add", "origin", path.join(root, "origin.git"));
      git(repo, "push", "-q", "origin", "main");
      git(repo, "switch", "-qc", "feat/1-a");
      git(repo, "worktree", "add", "-q", "-b", "feat/2-b", wt);
      return fn({ root, repo, wt, sh, git, v });
    } finally {
      for (const dir of [repo, wt]) v(dir, "end 미실행");
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  // a negative id asks about the whole process group
  const alive = (pid) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  it("binds the result to a commit: no pass for uncommitted, untracked or edited-during-the-run code", () =>
    withRepo(({ repo, git, v }) => {
      const broken = git(repo, "rev-parse", "HEAD");
      fs.writeFileSync(path.join(repo, "app.txt"), "fixed\n");
      assert.match(v(repo, "begin").stderr, /uncommitted/);
      git(repo, "checkout", "-q", "app.txt");
      fs.writeFileSync(path.join(repo, "config.local"), "x\n");
      assert.notEqual(v(repo, "begin").status, 0, "untracked file");
      fs.rmSync(path.join(repo, "config.local"));

      assert.equal(v(repo, "begin").status, 0);
      fs.writeFileSync(path.join(repo, "app.txt"), "fixed\n");
      assert.notEqual(v(repo, "end 통과").status, 0);
      assert.notEqual(v(repo, `gate ${broken}`).status, 0);

      git(repo, "commit", "-qam", "fix");
      const fixed = git(repo, "rev-parse", "HEAD");
      assert.notEqual(v(repo, `gate ${fixed}`).status, 0, "not verified yet");
      assert.equal(v(repo, "begin").status, 0);
      assert.equal(v(repo, "end 통과").status, 0);
      assert.equal(v(repo, `gate ${fixed}`).status, 0);
      assert.notEqual(v(repo, `gate ${broken}`).status, 0);
    }));

  it("keeps a live lock, and takes over one whose session died together with its processes", () =>
    withRepo(({ repo, wt, v }) => {
      assert.equal(v(repo, "begin").status, 0);
      // the command runs a child, as a dev server does
      const pid = Number(v(repo, "start app 'sleep 300 & sleep 300; true'").stdout.match(/pid (\d+)/)[1]);
      assert.equal(alive(pid), true);
      assert.equal(v(wt, "begin").status, 75, "a live lock is not taken");
      assert.equal(alive(pid), true);

      const soon = { RAILCAT_VERIFY_LEASE: "2" };
      spawnSync("sleep", ["3"]);
      assert.equal(v(repo, "renew").status, 0);
      assert.equal(v(wt, "begin", soon).status, 75, "a renewed lock is not taken");
      spawnSync("sleep", ["3"]);
      assert.equal(v(wt, "begin", soon).status, 0, "an expired lock is taken");
      assert.equal(alive(-pid), false, "the process group of the dead session is stopped");
      assert.notEqual(v(repo, "end 통과").status, 0, "the old owner cannot record a result");
      assert.equal(v(wt, "end 통과").status, 0);
    }));

  it("lets the same checkout start over at once after an interrupted run", () =>
    withRepo(({ repo, v }) => {
      assert.equal(v(repo, "begin").status, 0);
      assert.equal(v(repo, "begin").status, 0);
    }));

  it("turns auto-merge off before every push and merges only a verified head", () =>
    withRepo(({ root, repo, sh, git, v }) => {
      // gh stub: one open PR whose auto-merge state is a file and whose head is the pushed branch
      const bin = path.join(root, "bin");
      const armed = path.join(root, "armed");
      const calls = path.join(root, "calls");
      const mergedFile = path.join(root, "merged");
      fs.mkdirSync(bin);
      fs.writeFileSync(
        path.join(bin, "gh"),
        `#!/usr/bin/env bash
pushed=$(git ls-remote origin refs/heads/feat/1-a | cut -f1)
echo "$pushed $*" >> "${calls}"
case "$*" in
  "api graphql "*isMergeQueueEnabled*) echo false;;
  "api graphql "*) ;; # no comments
  "repo view "*) echo main;;
  "pr view "*baseRefName*) echo main;;
  "pr list --base "*|"api repos/{owner}/{repo}/deployments"*) ;;
  "pr list "*) [ -f "${armed}" ] && echo 7; exit 0;;
  "pr view "*mergeStateStatus*) echo CLEAN;;
  "pr view "*state*) [ -f "${mergedFile}" ] && echo MERGED; exit 0;;
  "pr view "*) echo "$pushed";;
  *--disable-auto) rm "${armed}";;
  "pr checks "*) printf 'check\\ttest\\tpass\\n';;
  "pr merge "*) touch "${mergedFile}";;
esac
`,
        { mode: 0o755 }
      );
      const pr = (args) => sh(repo, `bash "${PR_SH}" ${args}`, { PATH: `${bin}:${process.env.PATH}` });
      const REVIEW_SH = path.join(REPO_ROOT, "skills/railcat-github/scripts/review.sh");
      const reviewed = () => sh(repo, `bash "${REVIEW_SH}" begin && bash "${REVIEW_SH}" pass </dev/null`);
      fs.writeFileSync(path.join(repo, "app.txt"), "fixed\n");
      git(repo, "commit", "-qam", "fix");
      assert.equal(reviewed().status, 0);
      const verified = git(repo, "rev-parse", "HEAD");
      v(repo, "begin");
      v(repo, "end 통과");
      assert.equal(pr("push").status, 0);
      const merged = pr("merge 7 test");
      assert.equal(merged.status, 0, merged.stderr);
      assert.equal(fs.existsSync(mergedFile), true);
      assert.doesNotMatch(fs.readFileSync(calls, "utf8"), /--auto/);
      fs.rmSync(mergedFile);
      git(repo, "push", "-q", "origin", "HEAD"); // the merge deleted the remote branch
      fs.writeFileSync(armed, ""); // somebody turned auto-merge on in the browser

      fs.writeFileSync(path.join(repo, "app.txt"), "worse\n");
      git(repo, "commit", "-qam", "worse");
      assert.equal(reviewed().status, 0);
      assert.notEqual(pr("merge 7 test").status, 0, "local HEAD is not the PR head");
      v(repo, "begin");
      v(repo, "end 실패");
      assert.equal(pr("push").status, 0);
      assert.equal(fs.existsSync(armed), false);
      const disable = fs.readFileSync(calls, "utf8").split("\n").find((l) => l.includes("--disable-auto"));
      assert.ok(disable.startsWith(verified), "turned off while the verified commit was still the head");
      assert.notEqual(v(repo, "skip docs").status, 0, "a failed commit cannot be waved through");
      assert.notEqual(pr("merge 7 test").status, 0);
      assert.equal(fs.existsSync(mergedFile), false);
      git(repo, "switch", "-q", "main");
      assert.notEqual(pr("push").status, 0, "never on the default branch");
    }));

  it("points every design reference to docs/DESIGN.md", () => {
    const files = execFileSync("git", ["ls-files", "skills", "commands", "README.md", "docs"], { cwd: REPO_ROOT, encoding: "utf8" })
      .trim()
      .split("\n")
      // verify.md explains how to move a DESIGN.md from the repo root
      .filter((f) => /\.(md|rs|sh)$/.test(f) && !f.endsWith("references/verify.md"));
    for (const f of files) {
      for (const line of read(f).split("\n")) {
        if (/`DESIGN\.md`/.test(line)) assert.match(line, /repo root|location/, `${f}: ${line}`);
      }
    }
  });
});
