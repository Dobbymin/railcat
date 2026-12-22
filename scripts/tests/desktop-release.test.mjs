import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(REPO_ROOT, "skills/railcat-deploy/scripts/scaffold-desktop-release.sh");
const WF = ".github/workflows/desktop-release.yml";

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-release-"));
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  const run = () => spawnSync("bash", [SCRIPT, dir], { encoding: "utf8" });
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
  return { dir, run, read, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const TAURI = { "apps/desktop/tauri.conf.json": "{}" };
const GPUI = {
  "apps/desktop/Cargo.toml": '[package]\nname = "desktop"\n\n[dependencies]\ngpui-kit.workspace = true\n',
  "apps/desktop/src/main.rs": "mod view;\n",
};

// the text of one job, up to the next job
const job = (yml, name) => yml.split(new RegExp(`^  ${name}:\n`, "m"))[1].split(/^  \w+:\n/m)[0];

describe("scaffold-desktop-release.sh", { skip: process.platform === "win32" }, () => {
  for (const [kind, files, has, hasNot] of [
    ["Tauri", TAURI, [/bunx --no-install tauri build/, /signingIdentity":"-"/, /libwebkit2gtk-4\.1-dev/], [/cargo packager/]],
    ["GPUI", GPUI, [/cargo-packager --version \d+\.\d+\.\d+ --locked/, /cargo packager --release/, /libfontconfig-dev/], [/tauri|setup-bun|setup-node/]],
  ]) {
    it(`writes a ${kind} workflow that drafts a release only for a tag after every build`, () => {
      const { run, read, remove } = repo(files);
      try {
        const res = run();
        assert.equal(res.status, 0, res.stderr);
        const yml = read(WF);
        assert.match(yml, /^on:\n  push:\n    tags: \['v\*'\]\n\npermissions:\n  contents: read\n/m);
        assert.equal(yml.match(/contents: write/g).length, 1);
        assert.match(job(yml, "release"), /contents: write/);
        assert.match(job(yml, "release"), /needs: build\n/);
        assert.match(job(yml, "release"), /gh release create "\$GITHUB_REF_NAME" --draft --verify-tag/);
        assert.doesNotMatch(yml, /always\(\)|continue-on-error|secrets\.|curl|# >>>|# <<</);
        assert.match(job(yml, "build"), /needs: version\n/);
        for (const os of ["macos-latest", "windows-latest", "ubuntu-24.04"]) assert.ok(yml.includes(`- os: ${os}`), os);
        for (const pattern of has) assert.match(yml, pattern);
        for (const pattern of hasNot) assert.doesNotMatch(yml, pattern);
      } finally {
        remove();
      }
    });
  }

  it("fails the version job when the tag differs from the app version", () => {
    for (const [files, conf, version] of [
      [TAURI, "{}", "1.2.3"],
      [TAURI, '{"version":"2.0.0"}', "2.0.0"],
      [GPUI, null, "1.2.3"],
    ]) {
      const { dir, run, read, remove } = repo(files);
      try {
        assert.equal(run().status, 0);
        if (conf) fs.writeFileSync(path.join(dir, "apps/desktop/tauri.conf.json"), conf);
        const step = job(read(WF), "version").split("run: |\n")[1];
        fs.writeFileSync(path.join(dir, "cargo"), '#!/bin/sh\necho "path+file:///x/apps/desktop#1.2.3"\n', { mode: 0o755 });
        const check = (tag) =>
          spawnSync("bash", ["-e", "-c", step], {
            cwd: dir,
            env: { ...process.env, GITHUB_REF_NAME: tag, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
          }).status;
        assert.equal(check(`v${version}`), 0);
        assert.equal(check("v9.9.9"), 1);
        assert.equal(check(version), 1);
      } finally {
        remove();
      }
    }
  });

  it("adds the GPUI packaging settings once and keeps the Tauri app unchanged", () => {
    const gpui = repo(GPUI);
    const tauri = repo(TAURI);
    try {
      assert.equal(gpui.run().status, 0);
      const manifest = gpui.read("apps/desktop/Cargo.toml");
      assert.match(manifest, /^\[package\.metadata\.packager\]$/m);
      assert.match(manifest, /^signing-identity = "-"/m);
      assert.match(gpui.read("apps/desktop/src/main.rs"), /^#!\[cfg_attr.*windows_subsystem.*\nmod view;\n$/);
      assert.ok(fs.existsSync(path.join(gpui.dir, "apps/desktop/icons/icon.png")));
      // a second run neither overwrites the workflow nor adds the settings again
      assert.notEqual(gpui.run().status, 0);
      fs.rmSync(path.join(gpui.dir, WF));
      assert.equal(gpui.run().status, 0);
      assert.equal(gpui.read("apps/desktop/Cargo.toml"), manifest);
      assert.equal(gpui.read("apps/desktop/src/main.rs").match(/windows_subsystem/g).length, 1);

      assert.equal(tauri.run().status, 0);
      assert.equal(tauri.read("apps/desktop/tauri.conf.json"), "{}");
    } finally {
      gpui.remove();
      tauri.remove();
    }
  });

  it("writes nothing in a repo without a desktop app", () => {
    const { dir, run, remove } = repo({ "apps/desktop/Cargo.toml": "[package]\n" });
    try {
      assert.notEqual(run().status, 0);
      assert.ok(!fs.existsSync(path.join(dir, ".github")));
    } finally {
      remove();
    }
  });
});
