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
        assert.match(job(yml, "build"), /uses: Swatinem\/rust-cache@v2/);
        for (const os of ["macos-latest", "windows-latest", "ubuntu-24.04"]) assert.ok(yml.includes(`- os: ${os}`), os);
        for (const pattern of has) assert.match(yml, pattern);
        // each platform uploads its own file type only
        for (const [bundles, file] of [["dmg", "*.dmg"], ["nsis", "*-setup.exe"], ["deb", "*.deb"]]) {
          assert.ok(yml.includes(`bundles: ${bundles}\n            files: '${file}'`), bundles);
        }
        assert.match(job(yml, "build"), /\n          path: target\/release\/(bundle\/\$\{\{ matrix\.bundles \}\}\/)?\$\{\{ matrix\.files \}\}\n/);
        assert.equal(yml.match(/if-no-files-found: error/g).length, 1);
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

  it("requires and passes the server address only for an app with a server", () => {
    for (const [files, name] of [
      [TAURI, "VITE_API_URL"],
      [GPUI, "API_BASE_URL"],
    ]) {
      const { dir, run, read, remove } = repo(files);
      try {
        assert.equal(run().status, 0);
        const yml = read(WF);
        const check = job(yml, "version").split("run: |\n")[1];
        const pass = job(yml, "build").split("- name: server address for the build\n")[1].split("run: |\n")[1].split("\n      - ")[0];
        assert.ok(job(yml, "build").indexOf("server address") < job(yml, "build").indexOf("build and bundle"));
        fs.writeFileSync(path.join(dir, "cargo"), '#!/bin/sh\necho "path+file:///x/apps/desktop#1.0.0"\n', { mode: 0o755 });
        const envFile = path.join(dir, "github.env");
        const sh = (step, url) => {
          fs.writeFileSync(envFile, "");
          return spawnSync("bash", ["-e", "-c", step], {
            cwd: dir,
            env: {
              ...process.env,
              GITHUB_REF_NAME: "v1.0.0",
              GITHUB_ENV: envFile,
              SERVER_URL: url,
              PATH: `${dir}${path.delimiter}${process.env.PATH}`,
            },
          }).status;
        };
        assert.equal(sh(check, ""), 0);
        assert.equal(sh(pass, ""), 0);
        assert.equal(fs.readFileSync(envFile, "utf8"), "");

        fs.mkdirSync(path.join(dir, "apps/backend"), { recursive: true });
        fs.writeFileSync(path.join(dir, "apps/backend/Cargo.toml"), "");
        for (const bad of [
          "",
          "api.example.com",
          "localhost:3000",
          "ftp://api.example.com",
          "https://api.example.com/v1",
          "https://api.example.com/",
          "https://api.example.com\nEXTRA=1",
        ]) {
          assert.equal(sh(check, bad), 1, JSON.stringify(bad));
        }
        assert.equal(sh(check, "http://192.168.0.2:3000"), 0);
        assert.equal(sh(check, "https://api.example.com"), 0);
        assert.equal(sh(pass, "https://api.example.com"), 0);
        assert.equal(fs.readFileSync(envFile, "utf8"), `${name}=https://api.example.com\n`);
      } finally {
        remove();
      }
    }
  });

  it("refuses symlinks and leaves their targets alone", () => {
    for (const [files, link] of [
      [TAURI, ".github"],
      [TAURI, ".github/workflows"],
      [TAURI, WF],
      [GPUI, "apps/desktop"],
      [GPUI, "apps/desktop/Cargo.toml"],
      [GPUI, "apps/desktop/src/main.rs"],
      [GPUI, "apps/desktop/icons"],
    ]) {
      const { dir, run, remove } = repo(files);
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-outside-"));
      try {
        const from = path.join(dir, link);
        const to = path.join(outside, "target");
        // move what exists to the outside and link to it; otherwise the link dangles
        if (fs.existsSync(from)) fs.renameSync(from, to);
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.symlinkSync(to, from);
        const snapshot = () => spawnSync("find", [outside, "-type", "f", "-exec", "cat", "{}", "+"], { encoding: "utf8" }).stdout;
        const listing = () => fs.readdirSync(outside, { recursive: true }).sort();
        const before = [snapshot(), listing()];
        const res = run();
        assert.notEqual(res.status, 0, link);
        assert.match(res.stderr, /is a symlink/, link);
        assert.deepEqual([snapshot(), listing()], before, link);
      } finally {
        remove();
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }
  });

  it("keeps an existing main.rs.tmp", () => {
    const { run, read, remove } = repo({ ...GPUI, "apps/desktop/src/main.rs.tmp": "mine\n" });
    try {
      assert.equal(run().status, 0);
      assert.equal(read("apps/desktop/src/main.rs.tmp"), "mine\n");
      assert.match(read("apps/desktop/src/main.rs"), /windows_subsystem/);
    } finally {
      remove();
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

      // the installed program is named after the project: `desktop` would clash between two apps
      const name = (repo) => path.basename(repo.dir).toLowerCase();
      assert.ok(manifest.includes(`[[bin]]\nname = "${name(gpui)}"`));
      assert.equal(manifest.match(/^\[\[bin\]\]/gm).length, 1);
      assert.ok(tauri.read(WF).includes(`"mainBinaryName":"${name(tauri)}"`));
      assert.doesNotMatch(gpui.read(WF) + tauri.read(WF), /@PROJECT/);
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
