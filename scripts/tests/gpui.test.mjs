import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(REPO_ROOT, "skills", "railcat-scaffold", "scripts", "scaffold-gpui.sh");
const RUST_SH = path.join(REPO_ROOT, "skills/railcat-scaffold/templates/rust/base/scripts/rust.sh");
const CI_YML = path.join(REPO_ROOT, "skills/railcat-github/templates/github/workflows/ci.yml");

// cargo and rustc are stubbed: the script is checked offline; the real build is a manual step (references/gpui.md).
function scaffold(prepare = () => {}, args = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-gpui-"));
  const bin = path.join(tmp, "bin");
  const target = path.join(tmp, "app");
  const log = path.join(tmp, "cargo.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(bin, "cargo"), `#!/bin/sh\necho "$*" >> "${log}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "rustc"), '#!/bin/sh\necho "rustc 1.100.1 (stub)"\n', { mode: 0o755 });
  prepare(target);
  const run = spawnSync("bash", [SCRIPT, target, ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  });
  const read = (file) => fs.readFileSync(path.join(target, file), "utf8");
  return { tmp, target, run, read, log: () => fs.readFileSync(log, "utf8") };
}

describe("scaffold-gpui.sh", { skip: process.platform === "win32" }, () => {
  it("adds the desktop app to the Cargo base with one pinned UI dependency", () => {
    const { tmp, target, run, read, log } = scaffold();
    try {
      assert.equal(run.status, 0, run.stderr);
      const cargo = read("Cargo.toml");
      assert.match(cargo, /^members = \["crates\/\*", "apps\/\*"\]$/m);
      const version = cargo.match(/^gpui-kit = "=(\d+\.\d+\.\d+)"$/m)?.[1];
      assert.ok(version, "gpui-kit must be pinned exactly");
      for (const crate of ["gpui-component", "gpui-kit-assets", "gpui-component-macros", "gpui-base"]) {
        assert.ok(log().includes(`update -p ${crate} --precise ${version}\n`), `${crate} is not held`);
      }

      const manifest = read("apps/desktop/Cargo.toml");
      assert.match(manifest, /^name = "desktop"$/m);
      assert.doesNotMatch(manifest, /^gpui(-component)?[ .=]/m);
      assert.match(read("apps/desktop/src/view.rs"), /#\[gpui_kit::test\]/);
      assert.match(read("AGENTS.md"), /## GPUI/);
      assert.ok(!fs.existsSync(path.join(target, "package.json")), "no Node files");

      // Colors live in theme.rs only.
      for (const file of ["main.rs", "view.rs"]) {
        assert.doesNotMatch(read(`apps/desktop/src/${file}`), /\b(oklch|rgba?|hsla)\(/);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("composes the axum server with one shared response type", () => {
    const { tmp, target, run, read } = scaffold(() => {}, ["axum"]);
    try {
      assert.equal(run.status, 0, run.stderr);
      const cargo = read("Cargo.toml");
      assert.match(cargo, /^members = \["crates\/\*", "apps\/\*"\]$/m);
      for (const dep of ["gpui-kit", "axum", "app-api", "ureq"]) assert.match(cargo, new RegExp(`^${dep} = `, "m"), dep);
      assert.match(read("apps/desktop/Cargo.toml"), /^app-api\.workspace = true\nureq\.workspace = true$/m);
      assert.match(read("apps/backend/Cargo.toml"), /^app-api\.workspace = true$/m);
      assert.match(read("crates/api/src/lib.rs"), /pub struct HealthResponse/);
      assert.equal(read("apps/backend/src/modules/health/response.rs"), "pub use app_api::{HealthResponse, Status};\n");
      assert.match(read("AGENTS.md"), /## GPUI[\s\S]*## Desktop app and server/);
      assert.match(read("AGENTS.md"), /# axum rules/);
      assert.match(read("apps/desktop/src/api.rs"), /http:\/\/localhost:3000/);
      assert.ok(!fs.existsSync(path.join(target, "package.json")), "no Node files");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("writes nothing for an unknown server", () => {
    const { tmp, target, run } = scaffold(() => {}, ["nestjs"]);
    try {
      assert.notEqual(run.status, 0);
      assert.deepEqual(fs.readdirSync(target), []);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps a CLAUDE.md link to an existing file", () => {
    const { tmp, run } = scaffold((dir) => {
      fs.writeFileSync(path.join(dir, "..", "shared.md"), "shared\n");
      fs.symlinkSync(path.join(dir, "..", "shared.md"), path.join(dir, "CLAUDE.md"));
    });
    try {
      assert.equal(run.status, 0, run.stderr);
      assert.equal(fs.readFileSync(path.join(tmp, "shared.md"), "utf8"), "shared\n");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("fails lint when crates/core pulls any gpui-kit family crate", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-gpui-tree-"));
    fs.mkdirSync(path.join(tmp, "scripts"));
    fs.copyFileSync(RUST_SH, path.join(tmp, "scripts", "rust.sh"));
    fs.writeFileSync(path.join(tmp, "cargo"), '#!/bin/sh\n[ "$1" != tree ] || echo "$TREE"\n', { mode: 0o755 });
    const lint = (crate) =>
      spawnSync("bash", [path.join(tmp, "scripts", "rust.sh"), "lint"], {
        env: { ...process.env, TREE: `${crate} v1.1.0`, PATH: `${tmp}${path.delimiter}${process.env.PATH}` },
      }).status;
    try {
      for (const crate of ["gpui", "gpui-kit", "gpui-base", "gpui-component", "gpui-kit-assets", "gpui-component-macros"]) {
        assert.equal(lint(crate), 1, crate);
      }
      assert.equal(lint("serde"), 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("installs the Linux packages in CI only for a gpui-kit app", () => {
    const step = fs.readFileSync(CI_YML, "utf8").match(/run: \|\n( +if grep -qs '\^gpui-kit[\s\S]*?\n +fi)\n/)?.[1];
    assert.ok(step, "no GPUI package step in ci.yml");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-gpui-ci-"));
    fs.writeFileSync(path.join(tmp, "sudo"), '#!/bin/sh\necho "$*"\n', { mode: 0o755 });
    const run = () =>
      spawnSync("bash", ["-e", "-c", step], {
        cwd: tmp,
        encoding: "utf8",
        env: { ...process.env, PATH: `${tmp}${path.delimiter}${process.env.PATH}` },
      });
    try {
      assert.equal(run().status, 0);
      assert.equal(run().stdout, "");
      fs.mkdirSync(path.join(tmp, "apps", "desktop"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "apps", "desktop", "Cargo.toml"), "gpui-kit.workspace = true\n");
      assert.match(run().stdout, /apt-get install .*libfontconfig-dev/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("leaves a non-empty directory alone", () => {
    const { tmp, target, run } = scaffold((dir) => fs.writeFileSync(path.join(dir, "main.py"), ""));
    try {
      assert.notEqual(run.status, 0);
      assert.ok(!fs.existsSync(path.join(target, "apps")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
