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

describe("migrate-gate.mjs", () => {
  const GATE = path.join(SKILL, "scripts/migrate-gate.mjs");
  const plan = (over = {}) => ({
    kind: "data",
    from: "old",
    to: "new",
    recovery: "load the backup",
    stop_when: "verify fails",
    point_of_no_return: "after the first new order",
    ...over,
    rehearsal: {
      state: "cat live",
      backup: "cp live backup",
      migrate: "sh plan/move.sh",
      verify: "grep -q new live",
      restore: "cp backup live",
      ...over.rehearsal,
    },
  });
  function setup(name, content) {
    const dir = path.join(tmp, `gate-${name}`);
    fs.mkdirSync(path.join(dir, "plan"), { recursive: true });
    fs.writeFileSync(path.join(dir, "live"), "old rows\n");
    fs.writeFileSync(path.join(dir, "plan/move.sh"), "echo new rows > live\n");
    if (content) fs.writeFileSync(path.join(dir, "plan/plan.json"), JSON.stringify(content));
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const sh = (command, extra = {}) =>
      spawnSync("sh", ["-c", command], { cwd: dir, encoding: "utf8", env: { ...env, GATE, ...extra } });
    return {
      dir,
      rehearse: (extra) => sh('node "$GATE" rehearse plan', extra),
      /** Joined the way the skill says: the move runs only after a pass. */
      move: () => {
        const res = sh('node "$GATE" check plan --backup backup && touch moved');
        return { ...res, moved: fs.existsSync(path.join(dir, "moved")) };
      },
    };
  }
  const blocked = (res, reason) => {
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, reason);
  };

  it("lets the move run after a rehearsed recovery and a backup", () => {
    const s = setup("ok", plan());
    const res = s.rehearse();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.readFileSync(path.join(s.dir, "live"), "utf8"), "old rows\n");
    assert.doesNotMatch(fs.readFileSync(path.join(s.dir, "plan/rehearsal.json"), "utf8"), /rows/);
    fs.copyFileSync(path.join(s.dir, "live"), path.join(s.dir, "backup"));
    assert.equal(s.move().moved, true);
  });

  it("accepts a table or an app called todo", () => {
    const s = setup("todo", plan({ from: "MySQL todo DB", rehearsal: { state: "cat live # select * from TODO" } }));
    const res = s.rehearse();
    assert.equal(res.status, 0, res.stderr);
  });

  it("blocks the move without a plan, a complete plan, a rehearsal or a backup", () => {
    const expectBlocked = (s, reason) => {
      const res = s.move();
      blocked(res, reason);
      assert.equal(res.moved, false);
    };
    expectBlocked(setup("no-plan"), /no recovery plan/);
    for (const key of ["from", "to", "recovery", "stop_when", "point_of_no_return"]) {
      for (const value of [undefined, " ", "TODO", "todo: write it", "미정", "<later>"]) {
        expectBlocked(setup(`text-${key}-${String(value).trim().length}-${value === undefined}`, plan({ [key]: value })), new RegExp(`incomplete: ${key}`));
      }
    }
    for (const key of ["state", "backup", "migrate", "verify", "restore"]) {
      expectBlocked(setup(`cmd-${key}`, plan({ rehearsal: { [key]: "" } })), new RegExp(`rehearsal\\.${key}`));
    }
    expectBlocked(setup("kind", plan({ kind: "code" })), /kind/);
    expectBlocked(setup("unrehearsed", plan()), /not rehearsed/);

    const noBackup = setup("no-backup", plan());
    assert.equal(noBackup.rehearse().status, 0);
    fs.writeFileSync(path.join(noBackup.dir, "backup"), "");
    expectBlocked(noBackup, /no backup/);

    const oldBackup = setup("old-backup", plan());
    assert.equal(oldBackup.rehearse().status, 0);
    fs.utimesSync(path.join(oldBackup.dir, "backup"), 1, 1);
    expectBlocked(oldBackup, /older than the rehearsal/);
  });

  it("blocks when a script changed after the rehearsal", () => {
    const s = setup("stale", plan());
    assert.equal(s.rehearse().status, 0);
    fs.appendFileSync(path.join(s.dir, "plan/move.sh"), "echo more >> live\n");
    const res = s.move();
    blocked(res, /changed after the rehearsal/);
    assert.equal(res.moved, false);
  });

  it("refuses a rehearsal that proves nothing", () => {
    const cases = {
      "verify passes before": [{ verify: "true" }, /verify passes before/],
      "verify fails after": [{ verify: "false" }, /verify failed/],
      "backup fails": [{ backup: "exit 3" }, /backup failed \(exit 3\)/],
      "move fails": [{ migrate: "false" }, /migrate failed/],
      "restore does nothing": [{ restore: "true" }, /did not bring back/],
      "state is blind": [{ state: "echo same" }, /did not change state/],
      "state is empty": [{ state: "true" }, /printed nothing/],
      "backup in the plan folder": [{ backup: "cp live plan/dump", restore: "cp plan/dump live" }, /changed the plan folder/],
    };
    for (const [name, [rehearsal, reason]] of Object.entries(cases)) {
      const s = setup(name.replaceAll(" ", "-"), plan({ rehearsal }));
      blocked(s.rehearse(), reason);
      assert.equal(s.move().moved, false, name);
    }
  });

  it("drops an older pass when a new rehearsal fails", () => {
    const s = setup("again", plan());
    assert.equal(s.rehearse().status, 0);
    fs.writeFileSync(path.join(s.dir, "live"), "new rows\n");
    blocked(s.rehearse(), /verify passes before/);
    blocked(s.move(), /not rehearsed/);
  });

  it("does not rehearse against a database that is not a local test copy", () => {
    const s = setup("prod", plan());
    blocked(s.rehearse({ DATABASE_URL: "postgresql://u:p@db.example.com/app" }), /refusing: DATABASE_URL/);
    assert.equal(fs.readFileSync(path.join(s.dir, "live"), "utf8"), "old rows\n");
    assert.equal(fs.existsSync(path.join(s.dir, "backup")), false);
  });
});

describe("guide split", () => {
  const read = (rel) => fs.readFileSync(path.join(SKILL, rel), "utf8");

  it("keeps the Axum section numbers that existing issues cite", () => {
    const numbers = [...read("references/axum.md").matchAll(/^## (\d)\. /gm)].map((m) => m[1]);
    assert.deepEqual(numbers, ["0", "1", "2", "3", "4", "5", "6", "7", "8"]);
    assert.doesNotMatch(read("SKILL.md"), /^## \d/m);
  });

  it("links only to files that exist", () => {
    for (const file of ["SKILL.md", "references/axum.md", "references/ci.md"]) {
      for (const [, target] of read(file).matchAll(/\]\((?!https?:)([^)#]+)\)/g)) {
        assert.ok(fs.existsSync(path.resolve(SKILL, path.dirname(file), target)), `${file}: ${target}`);
      }
    }
  });
});
