import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(REPO_ROOT, "skills", "railcat-scaffold", "scripts", "scaffold-gpui.sh");

// cargo and rustc are stubbed: the script is checked offline; the real build is a manual step (references/gpui.md).
function scaffold(prepare = () => {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-gpui-"));
  const bin = path.join(tmp, "bin");
  const target = path.join(tmp, "app");
  const log = path.join(tmp, "cargo.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(bin, "cargo"), `#!/bin/sh\necho "$*" >> "${log}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "rustc"), '#!/bin/sh\necho "rustc 1.100.1 (stub)"\n', { mode: 0o755 });
  prepare(target);
  const run = spawnSync("bash", [SCRIPT, target], {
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
