import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const GUIDE = "skills/railcat-github/references/permissions.md";

describe("permission guidance", () => {
  it("is linked from the preflight and the parallel run", () => {
    const skill = read("skills/railcat-github/SKILL.md");
    const section = (from, to) => skill.slice(skill.indexOf(from), skill.indexOf(to));
    assert.ok(section("## 0. Preflight", "## 0.5").includes("references/permissions.md"));
    assert.ok(skill.slice(skill.indexOf("## 6. ")).includes("references/permissions.md"));
  });

  // the guide inserts its words into this question, so it must still end this way
  it("matches the wording of the parallel run question", () => {
    assert.match(read(GUIDE), /"사람 리뷰 없이" right before "자동 머지할까요\?"/);
    assert.match(read("skills/railcat-github/SKILL.md"), /ask once: "[^"]*자동 머지할까요\?/);
  });

  it("lets the worker report a refused merge with a status it knows", () => {
    const worker = read("agents/railcat-worker.md");
    assert.match(read(GUIDE), /report `pending` with `사유: 권한 차단/);
    assert.match(worker, /^status: .*\bpending\b/m);
    assert.match(worker, /A refused merge is `pending`/);
  });

  it("runs the guard through the hook file that Claude Code and Codex load", () => {
    const { hooks } = JSON.parse(read("hooks/hooks.json"));
    const [{ matcher, hooks: [{ command }] }] = hooks.PreToolUse;
    assert.equal(matcher, "Bash");
    const run = (input, mode) =>
      spawnSync("bash", ["-c", command], {
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          permission_mode: mode,
          cwd: REPO_ROOT,
          tool_input: { command: input },
        }),
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: REPO_ROOT },
        encoding: "utf8",
      });
    // A force push is blocked in any repository; a push to main is allowed as the first push of a
    // repository with one commit, which is what a shallow CI checkout looks like
    for (const mode of ["default", "auto"]) {
      assert.equal(run("git push --force origin feat/1-a", mode).status, 2, mode);
      assert.equal(run("git status", mode).status, 0, mode);
    }
  });
});
