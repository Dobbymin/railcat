import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCAFFOLD = path.join(REPO_ROOT, "skills/railcat-scaffold/scripts/scaffold-tauri.sh");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

describe("Tauri scaffold", () => {
  it("rejects bad arguments and non-empty targets without writing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-tauri-"));
    try {
      const target = path.join(tmp, "app");
      const run = (...args) => spawnSync("bash", [SCAFFOLD, ...args], { encoding: "utf8" });
      for (const [args, message] of [
        [["four-layer", "axum", target], /axum' is not supported yet/],
        [["four-layer", "express", target], /server must be none/],
        [["mvc", "none", target], /structure must be/],
        [["four-layer", target], /usage:/],
      ]) {
        const res = run(...args);
        assert.notEqual(res.status, 0);
        assert.match(res.stderr, message);
        assert.equal(fs.existsSync(target), false);
      }
      fs.writeFileSync(path.join(tmp, "index.ts"), "");
      const res = run("fsd", "none", tmp);
      assert.match(res.stderr, /target is not empty/);
      assert.deepEqual(fs.readdirSync(tmp), ["index.ts"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("runs macOS and Windows only for desktop apps and never on pull requests", () => {
    const yml = read("skills/railcat-github/templates/github/workflows/ci.yml");
    const jobs = yml.slice(yml.indexOf("\n  desktop-detect:"));
    assert.match(jobs, /desktop-detect:\n    if: github\.event_name != 'pull_request'/);
    assert.match(jobs, /needs: desktop-detect\n    if: needs\.desktop-detect\.outputs\.found == 'true'/);
    assert.match(jobs, /\[ -d apps\/desktop \]/);
    assert.match(yml, /if: matrix\.task != 'e2e' && hashFiles\('apps\/desktop\/tauri\.conf\.json'\) != ''/);
  });
});
