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

  const IMAGES = ["my-app-frontend", "my-app-backend"];

  // Runs the generated deploy.sh against a stubbed docker. An image is a file with its id and its migrations label,
  // `running/<service>` holds the image id a container runs. An id that starts with "good" answers the health check.
  function server(name) {
    const { dir, result } = repo(name, { backend: "nest", frontend: "vite" });
    assert.equal(result.status, 0, result.stderr);
    fs.writeFileSync(path.join(dir, ".nvmrc"), "24\n");
    const at = (...p) => path.join(dir, ...p);
    for (const d of ["bin", "tags", "running"]) fs.mkdirSync(at(d));
    const docker = `#!/usr/bin/env bash
echo "$*" >> calls
last=\${!#}
file() { case $1 in *:*) echo "tags/$1" ;; *) grep -lx "$1" tags/* | head -n 1 ;; esac; }
case "$1 $2" in
  "image inspect")
    [ -f "tags/$last" ] || exit 1
    case "$*" in *railcat.migrations*) sed -n 2p "tags/$last" ;; *--format*) sed -n 1p "tags/$last" ;; esac ;;
  "inspect --format") echo "$last" ;;
  "tag "*) cp "$(file "$2")" "tags/$3" ;;
  "compose -f")
    case $4 in
      ps) if [ -n "\${6:-}" ]; then cat "running/$6" 2>/dev/null || true; else cat running/* 2>/dev/null || true; fi ;;
      build)
        for i in ${IMAGES.join(" ")}; do printf '%s\\n%s\\n' "$RELEASE-$i" "$MIGRATIONS" > "tags/$i:latest"; done
        [ "\${BUILD:-ok}" != fail ] || exit 1
        [ "\${BUILD:-ok}" != kill ] || kill -9 $PPID ;;
      up)
        [ "\${UP:-ok}" = ok ] || exit 1
        for i in ${IMAGES.join(" ")}; do [ -f "tags/$i:latest" ] || exit 1; done
        for i in ${IMAGES.join(" ")}; do sed -n 1p "tags/$i:latest" > "running/\${i#my-app-}"; done ;;
    esac ;;
esac
`;
    fs.writeFileSync(at("bin", "docker"), docker, { mode: 0o755 });
    fs.writeFileSync(at("bin", "curl"), `#!/bin/sh\ngrep -q '^good' running/backend 2>/dev/null && echo '{"status":"UP"}'\n`, { mode: 0o755 });
    fs.writeFileSync(at("bin", "sleep"), "#!/bin/sh\n", { mode: 0o755 });
    const first = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n")[0] : null);
    return {
      at,
      migration: (id) => fs.mkdirSync(at("apps/backend/prisma/migrations", id), { recursive: true }),
      deploy: (release, env = {}, ...args) =>
        spawnSync("bash", [at("deploy/deploy.sh"), ...args], {
          cwd: dir,
          encoding: "utf8",
          env: { PATH: `${at("bin")}:/usr/bin:/bin`, APP_ENV_FILE: at("package.json"), HEALTH_TRIES: "2", RELEASE: release, ...env },
        }),
      previous: () => IMAGES.map((i) => first(at("tags", `${i}:previous`))),
      running: () => first(at("running/backend")),
    };
  }
  const ids = (release) => IMAGES.map((i) => `${release}-${i}`);

  it("goes back to the last healthy release, twice in a row", () => {
    const s = server("rolls-back");
    assert.equal(s.deploy("good1").status, 0);
    assert.deepEqual(s.previous(), ids("good1"));
    for (const release of ["bad2", "bad3"]) {
      const r = s.deploy(release);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /rollback: previous version is healthy/);
      assert.equal(s.running(), "good1-my-app-backend");
      assert.deepEqual(s.previous(), ids("good1"));
    }
    assert.match(s.deploy("good4", { UP: "fail" }).stderr, /rollback: still unhealthy/);
    assert.deepEqual(s.previous(), ids("good1"));
  });

  it("does not go back to an image that an interrupted deploy left", () => {
    const s = server("interrupted");
    s.deploy("good1");
    assert.equal(s.deploy("bad2", { BUILD: "kill" }).signal, "SIGKILL");
    assert.match(s.deploy("bad3").stderr, /rollback: previous version is healthy/);
    assert.equal(s.running(), "good1-my-app-backend");
  });

  it("reports the running version after a failed build", () => {
    const s = server("build-fails");
    assert.match(s.deploy("good1", { BUILD: "fail" }).stderr, /build failed, nothing is running/);
    s.deploy("good1");
    const r = s.deploy("bad2", { BUILD: "fail" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /build failed, running version is healthy/);
    assert.equal(s.running(), "good1-my-app-backend");
  });

  it("never treats a failed first deploy as a previous version", () => {
    const s = server("first-deploy");
    for (const release of ["bad1", "bad2"]) {
      assert.match(s.deploy(release).stderr, /rollback: no previous images: my-app-frontend my-app-backend/);
      assert.deepEqual(s.previous(), [null, null]);
    }
  });

  it("takes the running images as the way back on a server of an older deploy.sh, and not with one missing", () => {
    const s = server("older");
    s.deploy("good1");
    for (const i of IMAGES) fs.rmSync(s.at("tags", `${i}:previous`));
    assert.match(s.deploy("bad2").stderr, /rollback: previous version is healthy/);
    fs.rmSync(s.at("tags/my-app-frontend:previous"));
    fs.rmSync(s.at("running/frontend"));
    assert.match(s.deploy("bad3").stderr, /rollback: no previous images: my-app-frontend\n/);
    assert.equal(s.running(), "bad3-my-app-backend");
  });

  it("stops before old code meets a migration nobody declared safe, and goes back when a person asks", () => {
    const s = server("migrations");
    s.migration("1_init");
    s.deploy("good1");
    assert.match(s.deploy("bad2").stderr, /rollback: previous version is healthy/); // no new migration
    s.migration("2_drop");
    s.migration("3_add");
    fs.writeFileSync(s.at("deploy/rollback-safe"), "# 2_drop\n3_add only adds a nullable column\n");
    const stopped = s.deploy("bad3");
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /rollback: stopped, .* after: 2_drop\n/);
    assert.equal(s.running(), "bad3-my-app-backend");
    const back = s.deploy("", {}, "rollback");
    assert.equal(back.status, 0, back.stderr);
    assert.equal(s.running(), "good1-my-app-backend");
    fs.appendFileSync(s.at("deploy/rollback-safe"), "2_drop the column was unused since 1.0\n");
    assert.match(s.deploy("bad4").stderr, /rollback: previous version is healthy/);
    fs.rmSync(s.at("apps/backend/prisma/migrations"), { recursive: true });
    assert.match(s.deploy("bad5").stderr, /rollback: stopped, .* nothing found in/);
  });

  it("runs the project's own check after the health check", () => {
    const s = server("smoke");
    fs.writeFileSync(s.at("deploy/smoke.sh"), '[ "$1" = http://localhost:80 ] && ! grep -q broken running/backend || { echo "list is empty"; exit 1; }\n');
    assert.equal(s.deploy("good1").status, 0);
    const r = s.deploy("good-broken");
    assert.match(r.stderr, /deploy\/smoke\.sh: list is empty/);
    assert.match(r.stderr, /rollback: previous version is healthy/);
  });

  it("writes nothing over an existing deployment", () => {
    const { dir } = repo("existing");
    fs.writeFileSync(path.join(dir, "deploy/deploy.sh"), "mine\n");
    fs.rmSync(path.join(dir, "docker-compose.prod.yml"));
    const again = spawnSync("bash", [SCAFFOLD, "manual", dir], { encoding: "utf8" });
    assert.equal(again.status, 1);
    assert.match(again.stderr, /Already there, nothing written:.* deploy\/deploy\.sh/);
    assert.equal(fs.readFileSync(path.join(dir, "deploy/deploy.sh"), "utf8"), "mine\n");
    assert.equal(fs.existsSync(path.join(dir, "docker-compose.prod.yml")), false);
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
