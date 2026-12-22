// Offline checks of the deploy scaffold: no cargo, bun or docker.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../install.mjs";

const SCAFFOLD = path.join(REPO_ROOT, "skills/railcat-deploy/scripts/scaffold-deploy.sh");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-deploy-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function repo(name, { backend = "axum", frontend, desktop, trigger = "on-merge" } = {}) {
  const dir = path.join(tmp, name);
  const write = (rel, content = "") => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  };
  fs.mkdirSync(path.join(dir, "apps/backend"), { recursive: true });
  if (backend === "axum") {
    write("apps/backend/Cargo.toml");
    write("rust-toolchain.toml", '[toolchain]\nchannel = "1.100.1"\n');
  }
  if (desktop) write("apps/desktop/Cargo.toml");
  if (frontend) {
    write("package.json", '{"name":"my-app","packageManager":"bun@1.4.5"}');
    write("turbo.json", "{}");
    write("apps/frontend/package.json", "{}");
    if (frontend === "next") write("apps/frontend/next.config.mjs");
  }
  const result = spawnSync("bash", [SCAFFOLD, trigger, dir], { encoding: "utf8" });
  const read = (rel) => fs.readFileSync(path.join(dir, rel), "utf8");
  return { dir, result, read };
}

const GENERATED = [
  "apps/backend/Dockerfile",
  "docker-compose.prod.yml",
  "nginx/templates/default.conf.template",
  "deploy/deploy.sh",
  ".dockerignore",
  ".env.prod.example",
  ".github/workflows/deploy.yml",
];

const assertRendered = (read) => {
  for (const file of GENERATED) {
    assert.doesNotMatch(read(file), /#@|@PROJECT|FRONTEND_PORT_VALUE|\bPROJECT\b/, file);
  }
};

describe("scaffold-deploy.sh with axum", () => {
  it("deploys a standalone server without any frontend part", () => {
    const { dir, result, read } = repo("Axum_Only", { trigger: "manual" });
    assert.equal(result.status, 0, result.stderr);
    assertRendered(read);
    assert.match(read("docker-compose.prod.yml"), /^name: axum-only$/m);
    assert.doesNotMatch(read("docker-compose.prod.yml"), /frontend|BUN_VERSION|NODE_VERSION/i);
    assert.doesNotMatch(read("deploy/deploy.sh"), /frontend|nvmrc|package\.json/);
    assert.match(read("nginx/templates/default.conf.template"), /return 404;/);
    assert.match(read("apps/backend/Dockerfile"), /cargo build --release --locked -p backend/);
    assert.match(read(".dockerignore"), /^\*\*\/target$/m);
    assert.doesNotMatch(read(".env.prod.example"), /NODE_ENV/);
    assert.doesNotMatch(read(".github/workflows/deploy.yml"), /^  push:/m);
    assert.equal(fs.existsSync(path.join(dir, "apps/frontend")), false);
    assert.equal(spawnSync("bash", ["-n", path.join(dir, "deploy/deploy.sh")]).status, 0);
  });

  for (const [frontend, port] of [["vite", "80"], ["next", "3000"]]) {
    it(`deploys ${frontend} + axum`, () => {
      const { dir, result, read } = repo(`axum-${frontend}`, { frontend });
      assert.equal(result.status, 0, result.stderr);
      assertRendered(read);
      const compose = read("docker-compose.prod.yml");
      assert.match(compose, /^ {2}frontend:$/m);
      assert.match(compose, /RUST_VERSION/);
      assert.match(compose, new RegExp(`FRONTEND_PORT: "${port}"`));
      assert.match(read("deploy/deploy.sh"), /RUST_VERSION=.*rust-toolchain\.toml/);
      assert.match(read("apps/frontend/Dockerfile"), /turbo@\^2 prune @my-app\/frontend/);
      assert.equal(spawnSync("bash", ["-n", path.join(dir, "deploy/deploy.sh")]).status, 0);
    });
  }

  it("deploys only the server when apps/frontend is a desktop UI", () => {
    const { dir, result, read } = repo("tauri-axum", { frontend: "vite", desktop: true });
    assert.equal(result.status, 0, result.stderr);
    assertRendered(read);
    assert.doesNotMatch(read("docker-compose.prod.yml"), /frontend/i);
    assert.equal(fs.existsSync(path.join(dir, "apps/frontend/Dockerfile")), false);
  });

  it("keeps the good images when `up` fails twice in a row", () => {
    const { dir, result } = repo("up-fails", { backend: "nest", frontend: "vite" });
    assert.equal(result.status, 0, result.stderr);
    fs.writeFileSync(path.join(dir, ".nvmrc"), "24\n");
    const bin = path.join(dir, "bin");
    const tags = path.join(dir, "tags");
    fs.mkdirSync(bin);
    fs.mkdirSync(tags);
    const images = ["my-app-frontend", "my-app-backend"];
    for (const image of images) fs.writeFileSync(path.join(tags, `${image}:latest`), "good");
    // tags are files holding an image id: `build` makes a broken image, `up` always fails
    const docker = `#!/usr/bin/env bash
case "$1 $2" in
  "image inspect") [ -f "$TAGS/$3" ] ;;
  "tag "*) cp "$TAGS/$2" "$TAGS/$3" ;;
  "rmi "*) rm "$TAGS/$2" ;;
  "compose -f")
    case $4 in
      build) for i in my-app-frontend my-app-backend; do echo broken > "$TAGS/$i:latest"; done ;;
      up) exit 1 ;;
    esac ;;
esac
`;
    fs.writeFileSync(path.join(bin, "docker"), docker, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "curl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const env = { PATH: `${bin}:/usr/bin:/bin`, TAGS: tags, APP_ENV_FILE: path.join(dir, "package.json") };
    for (const run of [1, 2]) {
      const deploy = spawnSync("bash", [path.join(dir, "deploy/deploy.sh")], { env, encoding: "utf8" });
      assert.equal(deploy.status, 1, `run ${run}`);
      assert.match(deploy.stderr, /rollback: still unhealthy/, `run ${run}`);
      for (const image of images) {
        for (const tag of ["latest", "previous"]) {
          assert.equal(fs.readFileSync(path.join(tags, `${image}:${tag}`), "utf8"), "good", `${image}:${tag} run ${run}`);
        }
      }
    }
  });

  it("keeps axum parts out of the NestJS output", () => {
    const { result, read } = repo("nest", { backend: "nest", frontend: "vite" });
    assert.equal(result.status, 0, result.stderr);
    assertRendered(read);
    for (const file of GENERATED) assert.doesNotMatch(read(file), /RUST_VERSION|cargo|\*\*\/target/, file);
  });

  it("rejects a NestJS repo without a frontend and a directory name Docker rejects", () => {
    assert.equal(repo("nest-alone", { backend: "nest" }).result.status, 1);
    const korean = repo("한글");
    assert.equal(korean.result.status, 1);
    assert.match(korean.result.stderr, /invalid Docker project name/);
  });
});
