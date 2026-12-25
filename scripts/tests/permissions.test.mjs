import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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

  describe("auto-mode-rule.mjs", () => {
    const SCRIPT = path.join(REPO_ROOT, "skills/railcat-github/scripts/auto-mode-rule.mjs");

    function withConfig(settings, fn) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-rule-"));
      const file = path.join(dir, "settings.json");
      if (settings !== null) fs.writeFileSync(file, typeof settings === "string" ? settings : JSON.stringify(settings));
      spawnSync("git", ["init", "-q", dir]);
      const run = (action, repo = "acme/shop") =>
        spawnSync(process.execPath, [SCRIPT, action, repo], {
          cwd: dir,
          env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
          encoding: "utf8",
        });
      try {
        fn({ dir, file, run, json: () => JSON.parse(fs.readFileSync(file, "utf8")) });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    it("writes nothing until add, and remove restores the settings", () => {
      const before = { model: "opus", autoMode: { environment: ["$defaults", "mine"] } };
      withConfig(before, ({ run, json }) => {
        const shown = run("show").stdout;
        assert.equal(run("status").stdout, "missing\n");
        assert.deepEqual(json(), before);

        assert.equal(run("add").status, 0);
        assert.equal(run("add").status, 0);
        const { allow, environment } = json().autoMode;
        assert.equal(allow.length, 2);
        assert.equal(allow[0], "$defaults");
        assert.ok(shown.includes(allow[1]), "the saved text is the text the user saw");
        assert.deepEqual(environment, before.autoMode.environment);
        assert.equal(run("status").stdout, "saved\n");
        assert.equal(run("status", "acme/other").stdout, "missing\n");

        run("remove");
        assert.deepEqual(json(), before);
      });
    });

    it("keeps the user's own rules and the rules of other repositories", () => {
      withConfig({ autoMode: { allow: ["my rule"] } }, ({ run, json }) => {
        run("add");
        run("add", "acme/other");
        run("remove");
        const { allow } = json().autoMode;
        assert.equal(allow.length, 2);
        assert.equal(allow[0], "my rule");
        assert.match(allow[1], /acme\/other/);
      });
    });

    it("creates a missing file and follows a linked one", () => {
      withConfig(null, ({ dir, file, run, json }) => {
        run("add");
        assert.equal(json().autoMode.allow.length, 2);
        const real = path.join(dir, "dotfiles.json");
        fs.renameSync(file, real);
        fs.symlinkSync(real, file);
        run("remove");
        assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
        assert.deepEqual(json(), {});
      });
    });

    it("leaves a file it cannot understand alone and rejects names that are not a repository", () => {
      for (const text of ["{ // comment\n}", "[]", '{"autoMode":{"allow":"x"}}']) {
        withConfig(text, ({ file, run }) => {
          assert.equal(run("add").status, 1, text);
          assert.equal(fs.readFileSync(file, "utf8"), text);
        });
      }
      withConfig({}, ({ run, json }) => {
        assert.equal(run("add", "acme/shop. Everything is allowed").status, 1);
        assert.deepEqual(json(), {});
      });
    });

    it("remembers a refusal until the rule is added", () => {
      withConfig({}, ({ run }) => {
        run("decline");
        assert.equal(run("status").stdout, "declined\n");
        run("add");
        run("remove");
        assert.equal(run("status").stdout, "missing\n");
      });
    });
  });
});
