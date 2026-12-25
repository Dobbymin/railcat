import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInstaller } from "../install.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const VERIFY = "skills/railcat-scaffold/templates/project/.claude/skills/verify/SKILL.md";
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

  it("uses the same four results in the skill, the worker report and the PR template", () => {
    assert.match(read(VERIFY), /^---\nname: verify\ndescription: \S/);
    for (const rel of [VERIFY, "agents/railcat-worker.md", "skills/railcat-github/templates/github/pull_request_template.md"]) {
      for (const result of RESULTS) assert.ok(read(rel).includes(result), `${rel}: ${result}`);
    }
  });

  it("lets one worktree of a clone verify at a time", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "railcat-verify-lock-")));
    try {
      const repo = path.join(root, "repo");
      const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
      git("init", "-q", repo);
      git("-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
      git("-C", repo, "worktree", "add", "-q", "-b", "x", path.join(root, "wt"));
      const lock = read(VERIFY).match(/```bash\n(lock=[\s\S]+?)```/)[1];
      const run = (dir) => execFileSync("bash", ["-c", lock], { cwd: path.join(root, dir), stdio: "pipe" });
      run("repo");
      assert.throws(() => run("wt"));
      assert.equal(fs.readFileSync(path.join(repo, ".git/railcat-verify.lock/owner"), "utf8").trim(), repo);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("points every design reference to docs/DESIGN.md", () => {
    const files = execFileSync("git", ["ls-files", "skills", "commands", "README.md"], { cwd: REPO_ROOT, encoding: "utf8" })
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
