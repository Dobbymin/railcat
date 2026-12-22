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
        [["four-layer", "express", target], /server must be none\|axum/],
        [["mvc", "none", target], /structure must be/],
        [["four-layer", target], /usage:/],
      ]) {
        const res = run(...args);
        assert.notEqual(res.status, 0);
        assert.match(res.stderr, message);
        assert.equal(fs.existsSync(target), false);
      }
      fs.writeFileSync(path.join(tmp, "index.ts"), "");
      for (const server of ["none", "axum"]) {
        assert.match(run("fsd", server, tmp).stderr, /target is not empty/);
      }
      assert.deepEqual(fs.readdirSync(tmp), ["index.ts"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps connect-src last in the CSP and takes the API origin from one file", () => {
    const dir = "skills/railcat-scaffold/templates/rust/tauri";
    // api.rs appends the origin to the end of the policy
    const { csp } = JSON.parse(read(`${dir}/desktop/tauri.conf.json`)).app.security;
    assert.match(csp.split(";").at(-1).trim(), /^connect-src /);
    assert.match(read(`${dir}/axum/frontend/.env.production`), /^VITE_API_URL=http:\/\/localhost:3000$/m);
    assert.match(read(`${dir}/axum/desktop/build.rs`), /frontend\/\.env\.production/);
    // Vite prefers .env.production.local, which the CSP would not follow
    assert.match(read(`${dir}/axum/desktop/build.rs`), /rerun-if-changed=\{LOCAL_ENV_FILE\}/);
    // dev must stay on the Vite proxy even with VITE_API_URL exported
    assert.match(read("skills/railcat-scaffold/scripts/scaffold-tauri.sh"), /import\.meta\.env\.PROD \?/);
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
