// Offline checks of railcat-migrate: no cargo, rust-anything or database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const SKILL = path.join(REPO_ROOT, "skills/railcat-migrate");
const { assertTestDatabase } = await import(path.join(SKILL, "templates/db/connect.mjs"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-migrate-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("database reset guard", () => {
  it("accepts only a local *_test database", () => {
    const ok = "postgresql://postgres:postgres@127.0.0.1:55432/app_test";
    assert.equal(assertTestDatabase(ok), ok);
    for (const url of [
      undefined,
      "postgresql://u:p@127.0.0.1/app",
      "postgresql://u:p@db.example.com/app_test",
      "postgresql://u:p@localhost/app_test?host=db.example.com",
      "postgresql://u:p@localhost.example.com/app_test",
    ]) {
      assert.throws(() => assertTestDatabase(url), undefined, String(url));
    }
  });
});

describe("migrate-check.sh", () => {
  function run(name, { lifted = false, hasAppManifest = true, relocated = false, replayExit = 0, gateExit = 0 } = {}) {
    const dir = path.join(tmp, name);
    const write = (rel, content = "", mode = 0o644) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), content, { mode });
    };
    if (relocated) {
      write("Cargo.toml");
    } else {
      if (hasAppManifest) {
        write("api/rust/app/rust-anything.json", JSON.stringify({ lifted }, null, 2));
      }
      write("api/rust/app/Cargo.toml");
      write("api/rust/title-rs/Cargo.toml");
      write("api/rust/title-rs/src/port.rs");
    }
    write("api/rust/app-cases/rust-anything.json", "{}");
    write("bin/cargo", '#!/bin/sh\necho "cargo $*" >> log\n', 0o755);
    write(
      "bin/rust-anything",
      `#!/bin/sh\necho "$*" >> log\ncase $1 in gate) exit ${gateExit} ;; app) exit ${replayExit} ;; esac\n`,
      0o755,
    );
    const script = path.join(SKILL, "scripts/migrate-check.sh");
    const manifest = relocated ? "Cargo.toml" : "api/rust/app/Cargo.toml";
    const bin = relocated ? "backend" : "main";
    const res = spawnSync("bash", [script, "api", manifest, bin], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, DATABASE_URL: "x" },
    });
    const logPath = path.join(dir, "log");
    return { status: res.status, log: fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "" };
  }

  it("gates each unit, then replays the built binary", () => {
    const { status, log } = run("ok");
    assert.equal(status, 0);
    assert.match(log, /^gate api\/rust\/title-rs\/\ncargo build .*--bin main .*\napp replay api --build .*\/api\/rust\/app\/target\/debug\/main\n$/);
  });

  it("fails on a failing gate or replay", () => {
    assert.notEqual(run("gate", { gateExit: 1 }).status, 0);
    assert.notEqual(run("replay", { replayExit: 1 }).status, 0);
  });

  it("skips gate after lift", () => {
    assert.doesNotMatch(run("lifted", { lifted: true }).log, /^gate/m);
  });

  it("fails when rust/app exists without rust-anything.json", () => {
    const { status, log } = run("missing-metadata", { hasAppManifest: false });
    assert.notEqual(status, 0);
    assert.equal(log, "");
  });

  it("skips gate after relocation when rust/app and unit crates are removed", () => {
    const { status, log } = run("relocated", { relocated: true });
    assert.equal(status, 0);
    assert.doesNotMatch(log, /^gate/m);
    assert.match(log, /^cargo build .*--bin backend .*\napp replay api --build .*\/target\/debug\/backend\n$/);
  });
});
