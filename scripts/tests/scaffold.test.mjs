// Files the user brings into a new repo survive the scaffold. Offline.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const DIR = path.join(REPO_ROOT, "skills/railcat-scaffold/scripts");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scaffold-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const sh = (script, ...args) => spawnSync("bash", ["-c", script, "test", ...args], { encoding: "utf8" });
const tree = (name, files) => {
  const dir = path.join(tmp, name);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

describe("scaffold scripts and existing files", () => {
  it("rejects invalid database options before creating the target", () => {
    for (const [db, mono, error] of [["bad", "", /sqlite/], ["sqlite", "1", /RAILCAT_MONOREPO/]]) {
      const dir = path.join(tmp, db)
      const res = spawnSync("bash", [path.join(DIR, "scaffold-frontend.sh"), "vite", "four-layer", dir, db], {
        encoding: "utf8", env: { ...process.env, RAILCAT_MONOREPO: mono },
      })
      assert.notEqual(res.status, 0)
      assert.match(res.stderr, error)
      assert.equal(fs.existsSync(dir), false)
    }
  });

  it("rejects invalid login options before creating the target", () => {
    for (const [db, login] of [["sqlite", "bad"], ["", "login"]]) {
      const dir = path.join(tmp, `auth-${db}-${login}`)
      const res = spawnSync("bash", [path.join(DIR, "scaffold-frontend.sh"), "vite", "four-layer", dir, db, login], {
        encoding: "utf8", env: { ...process.env, RAILCAT_MONOREPO: "" },
      })
      assert.notEqual(res.status, 0)
      assert.match(res.stderr, /login|sqlite/i)
      assert.equal(fs.existsSync(dir), false)
    }
  });

  it("protects database.md in SQLite mode", () => {
    for (const symlink of [false, true]) {
      const dir = tree("sqlite-" + symlink, { "docs/conventions/database.md": "mine" })
      const file = path.join(dir, "docs/conventions/database.md")
      if (symlink) {
        fs.renameSync(file, path.join(tmp, "outside.md"))
        fs.symlinkSync(path.join(tmp, "outside.md"), file)
      }
      const res = spawnSync("bash", [path.join(DIR, "scaffold-frontend.sh"), "next", "fsd", dir, "sqlite"], {
        encoding: "utf8", env: { ...process.env, RAILCAT_MONOREPO: "" },
      })
      assert.notEqual(res.status, 0)
      assert.match(res.stderr, /database.md already exists/)
      assert.deepEqual(fs.readdirSync(dir), ["docs"])
      assert.equal(fs.readFileSync(file, "utf8"), "mine")
    }
  });

  it("keeps the user's root files and appends generated rules", () => {
    const names = ["AGENTS.md", "CLAUDE.md", "README.md", "LICENSE", ".gitignore"];
    const files = (who) => Object.fromEntries(names.map((name) => [name, `${who} ${name}`]));
    const user = tree("user", files("user"));
    const made = tree("made", { ...files("made"), "package.json": "{}" });
    const res = sh(`set -euo pipefail; . "$1/lib.sh"; copy_generated "$2" "$3"`, DIR, made, user);
    assert.equal(res.status, 0, res.stderr);
    const read = (name) => fs.readFileSync(path.join(user, name), "utf8");
    for (const name of ["CLAUDE.md", "README.md", "LICENSE"]) assert.equal(read(name), `user ${name}`);
    for (const name of ["AGENTS.md", ".gitignore"]) assert.equal(read(name), `user ${name}\nmade ${name}`);
    assert.equal(read("package.json"), "{}");
  });

  it("copies everything into an empty target", () => {
    const made = tree("made2", { "AGENTS.md": "made", "CLAUDE.md": "made", ".gitignore": "made" });
    const res = sh(`set -euo pipefail; . "$1/lib.sh"; copy_generated "$2" "$3"`, DIR, made, tree("empty", {}));
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(fs.readdirSync(path.join(tmp, "empty")).sort(), [".gitignore", "AGENTS.md", "CLAUDE.md"]);
  });

  it("stops before writing through a symlink, but keeps a CLAUDE.md link to an existing file", () => {
    const shared = tree("shared", { "rules.md": "shared" });
    const check = (dir) => sh(`set -euo pipefail; . "$1/lib.sh"; require_own_files "$2" x.md`, DIR, dir);
    for (const name of ["AGENTS.md", ".gitignore", "docs"]) {
      const dir = tree(`link-${name}`, {});
      fs.symlinkSync(name === "docs" ? shared : path.join(shared, "rules.md"), path.join(dir, name));
      const res = check(dir);
      assert.notEqual(res.status, 0, name);
      assert.match(res.stderr, /is a symlink/);
    }
    const dir = tree("link-claude", {});
    fs.symlinkSync(path.join(shared, "rules.md"), path.join(dir, "CLAUDE.md"));
    assert.equal(check(dir).status, 0);
    fs.symlinkSync(path.join(shared, "gone.md"), path.join(tree("link-dangling", {}), "CLAUDE.md"));
    assert.notEqual(check(path.join(tmp, "link-dangling")).status, 0);
  });

  for (const [script, args] of [
    ["scaffold-frontend.sh", ["vite", "four-layer"]],
    ["scaffold-backend.sh", []],
    ["scaffold-monorepo.sh", ["vite", "fsd", "nestjs"]],
    ["scaffold-axum.sh", ["none", "four-layer"]],
  ]) {
    it(`${script} leaves a file outside the project alone`, () => {
      for (const name of ["AGENTS.md", ".gitignore", "CLAUDE.md"]) {
        const outside = tree(`outside-${script}-${name}`, { "rules.md": "shared" });
        const dir = tree(`inside-${script}-${name}`, {});
        // a CLAUDE.md link is only written through when its target is missing
        const file = path.join(outside, name === "CLAUDE.md" ? "missing.md" : "rules.md");
        fs.symlinkSync(file, path.join(dir, name));
        // stubs: a missing guard must not reach the network
        const bin = tree("bin", { bun: "#!/bin/sh\nexit 1\n", bunx: "#!/bin/sh\nexit 1\n", npm: "#!/bin/sh\nexit 1\n" });
        for (const tool of fs.readdirSync(bin)) fs.chmodSync(path.join(bin, tool), 0o755);
        const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
        const res = spawnSync("bash", [path.join(DIR, script), ...args, dir], { encoding: "utf8", env });
        assert.notEqual(res.status, 0, name);
        assert.match(res.stderr, /is a symlink/, name);
        assert.deepEqual(fs.readdirSync(outside), ["rules.md"], name);
        assert.equal(fs.readFileSync(path.join(outside, "rules.md"), "utf8"), "shared", name);
      }
    });
  }

  for (const [script, args, doc] of [
    ["scaffold-frontend.sh", ["vite", "four-layer"], "naming.md"],
    ["scaffold-frontend.sh", ["next", "fsd"], "architecture.md"],
    ["scaffold-backend.sh", [], "nestjs.md"],
  ]) {
    it(`${script} ${args[0] ?? ""} stops before writing when docs/conventions/${doc} exists`, () => {
      const dir = tree(`docs-${doc}`, { [`docs/conventions/${doc}`]: "mine" });
      const res = spawnSync("bash", [path.join(DIR, script), ...args, dir], { encoding: "utf8" });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, new RegExp(`docs/conventions/${doc} already exists`));
      assert.deepEqual(fs.readdirSync(dir), ["docs"]);
      assert.equal(fs.readFileSync(path.join(dir, "docs/conventions", doc), "utf8"), "mine");
    });
  }
});
