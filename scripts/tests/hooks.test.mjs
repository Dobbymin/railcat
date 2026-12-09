import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");
const SESSION_START_PATH = path.join(REPO_ROOT, "hooks", "session-start.mjs");

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function runGuard(payload, cwd) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [GUARD_PATH], {
    input,
    cwd,
    encoding: "utf8",
  });
}

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-guard-"));
  git(["init", "-q", "-b", "main"], dir);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], dir);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"], dir);
  return dir;
}

describe("guard-bash.mjs", () => {
  it("blocks dangerous git and docker commands and allows safe ones", () => {
    const repo = makeTempRepo();
    try {
      const check = (expectedCode, branch, cmd) => {
        try {
          git(["switch", "-q", branch], repo);
        } catch {
          git(["switch", "-q", "-c", branch], repo);
        }
        const res = runGuard({ tool_input: { command: cmd } }, repo);
        assert.equal(res.status, expectedCode, `[${branch}] ${cmd} -> ${res.status} (stderr: ${res.stderr})`);
      };

      check(2, "main", "git commit -m x");
      check(2, "main", "git push");
      check(2, "feat/1-x", "git push origin main");
      check(2, "feat/1-x", "git push origin HEAD:main");
      check(2, "feat/1-x", "git push origin +main");
      check(2, "feat/1-x", "git push origin HEAD:refs/heads/main");
      check(2, "feat/1-x", "git commit -n -m x");
      check(2, "feat/1-x", "git push --force");
      check(2, "feat/1-x", "git push -f origin feat/1-x");
      check(2, "feat/1-x", "git commit --no-verify -m x");
      check(2, "feat/1-x", "docker volume prune -f");
      check(2, "feat/1-x", "docker system prune -af --volumes");
      check(2, "feat/1-x", "docker compose -f prod.yml down -v");

      check(0, "feat/1-x", 'git commit -m "feat: main 화면 (#1)"');
      check(0, "feat/1-x", "git push -u origin HEAD");
      check(0, "feat/1-x", "git push origin fix/main-page");
      check(0, "feat/1-x", "git log -n 5");
      check(0, "feat/1-x", "git push --force-with-lease");
      check(0, "feat/1-x", "docker image prune -af");
      check(0, "feat/1-x", "docker compose down");
      check(0, "main", "git status && git pull");
      check(0, "main", "git switch -c feat/2-y");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("supports Antigravity CommandLine payload", () => {
    const repo = makeTempRepo();
    try {
      const blocked = runGuard({ tool_input: { CommandLine: "git push origin main" }, cwd: repo }, repo);
      assert.equal(blocked.status, 2);

      git(["switch", "-q", "-c", "feat/9-agy"], repo);
      const allowed = runGuard({ tool_input: { CommandLine: "git commit -m 'feat: test (#9)'" }, cwd: repo }, repo);
      assert.equal(allowed.status, 0);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("uses payload cwd to judge worktree branch", () => {
    const repo = makeTempRepo();
    const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-wt-"));
    const wt = path.join(wtParent, "wt");
    try {
      git(["worktree", "add", "-q", "-b", "feat/3-z", wt], repo);
      const resAllowed = runGuard({ cwd: wt, tool_input: { command: "git commit -m x" } }, repo);
      assert.equal(resAllowed.status, 0);

      const resBlocked = runGuard({ cwd: repo, tool_input: { command: "git commit -m x" } }, wt);
      assert.equal(resBlocked.status, 2);

      const resGitCBlocked = runGuard({ cwd: wt, tool_input: { command: `git -C "${repo}" commit -m x` } }, wt);
      assert.equal(resGitCBlocked.status, 2);

      const resGitCPushBlocked = runGuard({ cwd: wt, tool_input: { command: `git -C ${repo} push` } }, wt);
      assert.equal(resGitCPushBlocked.status, 2);

      const resGitCAllowed = runGuard({ cwd: repo, tool_input: { command: `git -C "${wt}" commit -m x` } }, repo);
      assert.equal(resGitCAllowed.status, 0);

      git(["worktree", "remove", "-f", wt], repo);
    } finally {
      fs.rmSync(wtParent, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("allows first commit and first push in empty repo, then blocks subsequent main commits/pushes", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-empty-"));
    const bare = `${empty}.git`;
    try {
      git(["init", "-q", "-b", "main"], empty);
      assert.equal(runGuard({ tool_input: { command: 'git commit -m "chore: railcat 설정 추가"' } }, empty).status, 0);

      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "first"], empty);
      git(["init", "-q", "--bare", bare], empty);
      git(["remote", "add", "origin", bare], empty);

      assert.equal(runGuard({ tool_input: { command: "git push -u origin main" } }, empty).status, 0);
      assert.equal(runGuard({ tool_input: { command: 'git commit -m "feat: x"' } }, empty).status, 2);

      git(["push", "-q", "origin", "main"], empty);
      assert.equal(runGuard({ tool_input: { command: "git push -u origin main" } }, empty).status, 2);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("blocks main push when origin has only another branch (e.g. develop)", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-dev-"));
    const bare = `${repo}.git`;
    try {
      git(["init", "-q", "-b", "main"], repo);
      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "a"], repo);
      git(["init", "-q", "--bare", bare], repo);
      git(["remote", "add", "origin", bare], repo);
      git(["push", "-q", "origin", "main:develop"], repo);

      assert.equal(runGuard({ tool_input: { command: "git push origin main" } }, repo).status, 2);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("session-start.mjs", () => {
  it("prints .railcat/config.yaml when present and exits silently when absent", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-ss-"));
    try {
      const emptyRes = spawnSync(process.execPath, [SESSION_START_PATH], { cwd: dir, encoding: "utf8" });
      assert.equal(emptyRes.status, 0);
      assert.equal(emptyRes.stdout, "");

      fs.mkdirSync(path.join(dir, ".railcat"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".railcat", "config.yaml"), "version: 1\ndocs: { path: docs }\n");

      const cfgRes = spawnSync(process.execPath, [SESSION_START_PATH], { cwd: dir, encoding: "utf8" });
      assert.equal(cfgRes.status, 0);
      assert.match(cfgRes.stdout, /railcat config \(\.railcat\/config\.yaml\):/);
      assert.match(cfgRes.stdout, /version: 1/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
