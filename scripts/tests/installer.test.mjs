import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { listSkills, MANIFEST_FILE, MARKER_FILE, REPO_ROOT, resolveDestDir, runInstaller, VERSION } from "../install.mjs";

describe("install.mjs", () => {
  it("lists all 8 railcat skills", () => {
    const skills = listSkills();
    assert.deepEqual(skills, ["railcat", "railcat-accounts", "railcat-deploy", "railcat-docs", "railcat-github", "railcat-migrate", "railcat-observability", "railcat-scaffold"]);
  });

  it("resolves target paths including hermes global default", () => {
    const home = "/tmp/fake-home";
    const cwd = "/tmp/fake-proj";
    assert.equal(resolveDestDir({ target: "hermes", cwd, home }), path.join(home, ".hermes/skills"));
    assert.equal(resolveDestDir({ target: "hermes", scope: "project", cwd, home }), path.join(cwd, ".hermes/skills"));
    assert.equal(resolveDestDir({ target: "agents", cwd, home }), path.join(cwd, ".agents/skills"));
    assert.equal(resolveDestDir({ target: "codex", scope: "global", cwd, home }), path.join(home, ".codex/skills"));
  });

  it("supports dry-run without writing files", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-inst-dry-"));
    const dest = path.join(tmp, "skills");
    try {
      const res = runInstaller({ dest, dryRun: true });
      assert.equal(res.actions.length, 8);
      assert.equal(fs.existsSync(dest), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("installs and uninstalls symlinks cleanly", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-inst-sym-"));
    try {
      runInstaller({ dest: tmp });
      assert.equal(fs.existsSync(path.join(tmp, MANIFEST_FILE)), true);
      assert.equal(fs.lstatSync(path.join(tmp, "railcat")).isSymbolicLink(), true);

      runInstaller({ dest: tmp, uninstall: true });
      assert.equal(fs.existsSync(path.join(tmp, "railcat")), false);
      assert.equal(fs.existsSync(path.join(tmp, MANIFEST_FILE)), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("copies self-contained templates and uninstalls cleanly with --copy", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-inst-copy-"));
    try {
      runInstaller({ dest: tmp, copy: true });
      assert.equal(fs.existsSync(path.join(tmp, "railcat-scaffold", MARKER_FILE)), true);
      assert.equal(fs.existsSync(path.join(tmp, "railcat-scaffold", "templates", "frontend", "vite", "vite.config.ts")), true);
      assert.equal(fs.existsSync(path.join(tmp, "railcat-deploy", "templates", "deploy", "docker-compose.prod.yml")), true);

      runInstaller({ dest: tmp, uninstall: true });
      assert.equal(fs.existsSync(path.join(tmp, "railcat-scaffold")), false);
      assert.equal(fs.existsSync(path.join(tmp, "railcat-deploy")), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("matches package.json version", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    assert.equal(VERSION, pkg.version);
  });

  it("removes stale symlink manifest when switching to --copy", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-inst-switch-"));
    try {
      runInstaller({ dest: tmp });
      assert.equal(fs.existsSync(path.join(tmp, MANIFEST_FILE)), true);

      runInstaller({ dest: tmp, copy: true });
      assert.equal(fs.existsSync(path.join(tmp, MANIFEST_FILE)), false);
      assert.equal(fs.lstatSync(path.join(tmp, "railcat")).isSymbolicLink(), false);
      assert.equal(fs.existsSync(path.join(tmp, "railcat", MARKER_FILE)), true);

      runInstaller({ dest: tmp, uninstall: true });
      assert.equal(fs.existsSync(path.join(tmp, "railcat")), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite or delete unmanaged existing directories", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-inst-own-"));
    const unmanaged = path.join(tmp, "railcat-docs");
    try {
      fs.mkdirSync(unmanaged, { recursive: true });
      fs.writeFileSync(path.join(unmanaged, "custom.txt"), "keep me");

      assert.throws(() => runInstaller({ dest: tmp, copy: true }), /Ownership check failed/);
      assert.throws(() => runInstaller({ dest: tmp, uninstall: true }), /Ownership check failed/);
      assert.equal(fs.readFileSync(path.join(unmanaged, "custom.txt"), "utf8"), "keep me");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
