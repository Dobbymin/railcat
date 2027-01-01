// Offline checks of the log access scaffold: docker and ssh are stubs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "skills/railcat-observability/scripts/scaffold-logs.sh");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-logs-"));
after(() => fs.rmSync(work, { recursive: true, force: true }));

function repo(name, { frontend = false, compose = true } = {}) {
  const dir = path.join(work, name);
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
  if (compose) {
    const fe = frontend ? "  frontend:\n    image: x\n" : "";
    fs.writeFileSync(path.join(dir, "docker-compose.prod.yml"), `name: my-app\n\nservices:\n  backend:\n    image: x\n${fe}`);
  }
  const scaffold = () => spawnSync("bash", [SCRIPT, dir], { encoding: "utf8" });
  const stub = (cmd, body) => fs.writeFileSync(path.join(dir, "bin", cmd), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  const run = (file, args = [], env = {}) =>
    spawnSync("bash", [path.join(dir, "deploy", file), ...args], {
      encoding: "utf8",
      env: { PATH: `${path.join(dir, "bin")}:/usr/bin:/bin`, ...env },
    });
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
  // the config as it is on the default branch of origin
  const publish = (config) => {
    if (!fs.existsSync(path.join(dir, ".git"))) {
      git("init", "-q", "-b", "trunk");
      git("init", "-q", "--bare", "-b", "trunk", `${dir}.git`);
      git("remote", "add", "origin", `${dir}.git`);
    }
    fs.mkdirSync(path.join(dir, ".railcat"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".railcat/config.yaml"), config);
    git("add", "-f", ".railcat/config.yaml");
    git("commit", "-q", "--allow-empty", "-m", "config");
    git("push", "-q", "-f", "origin", "HEAD:trunk");
  };
  return { dir, scaffold, stub, run, git, publish, read: (p) => fs.readFileSync(path.join(dir, p), "utf8") };
}

describe("production log access", () => {
  it("writes both scripts and the AGENTS.md block", () => {
    const { scaffold, read, dir } = repo("files", { frontend: true });
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "# mine\n");
    const result = scaffold();
    assert.equal(result.status, 0, result.stderr);
    for (const file of ["deploy/logs.sh", "deploy/logs-server.sh", "AGENTS.md"]) {
      assert.doesNotMatch(read(file), /PROJECT|SERVICES/, file);
      assert.match(read(file), /backend\|frontend\|nginx/, file);
    }
    assert.match(read("AGENTS.md"), /^# mine\n[\s\S]*BEGIN:railcat-ops/);
    // references/logs.md tells an older script, which leaks on macOS, by this text
    assert.ok(!read("deploy/logs-server.sh").includes("\\b"));
  });

  it("leaves out the frontend when there is none, and never overwrites", () => {
    const { scaffold, read, dir } = repo("again");
    assert.equal(scaffold().status, 0);
    assert.doesNotMatch(read("deploy/logs-server.sh"), /frontend/);
    fs.writeFileSync(path.join(dir, "deploy/logs.sh"), "edited");
    const second = scaffold();
    assert.equal(second.status, 1);
    assert.match(second.stderr, /already exists/);
    assert.equal(read("deploy/logs.sh"), "edited");
    assert.equal(read("AGENTS.md").match(/BEGIN:railcat-ops/g).length, 1);
  });

  it("needs the deploy setup first", () => {
    const { scaffold } = repo("no-compose", { compose: false });
    assert.match(scaffold().stderr, /set up the deploy first/);
  });

  it("runs only the listed requests on the server", () => {
    const { scaffold, stub, run, read, dir } = repo("requests");
    scaffold();
    const calls = path.join(dir, "calls");
    stub("docker", `echo "$*" >> "${calls}"\ncase $1 in ps) echo abc ;; esac`);
    for (const bad of ["", "id", "db", "backend; id", "backend $(id)", "backend 5 1h; id", "status\nid", "backend -f", "backend 99999"]) {
      const result = run("logs-server.sh", [], { SSH_ORIGINAL_COMMAND: bad });
      assert.equal(result.status, 64, JSON.stringify(bad));
    }
    assert.equal(fs.existsSync(calls), false);
    assert.equal(run("logs-server.sh", [], { SSH_ORIGINAL_COMMAND: "backend 9999 2h" }).status, 0);
    assert.match(read("calls"), /^logs --timestamps --tail 2000 --since 2h abc$/m);
  });

  it("masks secrets and email addresses", () => {
    const { scaffold, stub, run, dir } = repo("mask");
    scaffold();
    const log = [
      "postgresql://app:hunter2@db:5432/app",
      "Authorization: Bearer hunter2.x",
      "Authorization: Token hunter2",
      "token: Bearer hunter2",
      "x-auth-token: Basic aHVudGVyMg==hunter2",
      "password=ab\\hunter2 password=ab[hunter2",
      "TokenExpiredError: jwt expired",
      'Authorization: Digest username="kim", response="hunter2"',
      '{"password":"hunter2 hunter2","id":7}',
      '{"password": "a\\"hunter2", "id":8}',
      '{\\"token\\":\\"hunter2\\",\\"ok\\":1}',
      '{\\"password\\":\\"hun\\\\\\"hunter2\\",\\"ok\\":2}',
      `${"x".repeat(3965)} "password":"${"hunter2 ".repeat(20)}"`,
      'password: Some("hunter2")',
      '"passwords":["hunter2","b"]',
      "Cookie: sid=hunter2; theme=hunter2",
      "Cookie: xsid=hunter2; 7=hunter2",
      "['Cookie', 'sid=hunter2']",
      "'set-cookie': [ 'auth=Bearer abc; Path=/', 'sid=hunter2; Path=/' ]",
      '"authorization":["Bearer 12|hunter2"]',
      '{"headers":{"cookie":"sid=hunter2"},"status":503,"err":"timeout"}',
      "GET /api/x?access_token=hunter2&page=2 500",
      "DATABASE_PASSWORD=hunter2 DB_PASS=hunter2 pwd=hunter2",
      "key AKIAHUNTER2HUNTER2AB ghp_hunter2hunter2hunter2",
      "login failed for kim@example.com",
      '{"url":"http://api:3000/users","status":500,"frame":"node_modules/@nestjs/core@11.0.1/x.js"}',
      "Error: boom at src/a.ts:12:3",
    ];
    fs.writeFileSync(path.join(dir, "log"), `${log.join("\n")}\n`);
    stub("docker", `case $1 in ps) echo abc ;; logs) cat "${path.join(dir, "log")}" >&2 ;; esac`);
    const { status, stdout } = run("logs-server.sh", [], { SSH_ORIGINAL_COMMAND: "backend" });
    assert.equal(status, 0);
    assert.doesNotMatch(stdout, /hunter2|kim@/i);
    assert.match(stdout, /"id":7/);
    assert.match(stdout, /^TokenExpiredError: jwt expired$/m);
    assert.match(stdout, /"id":8/);
    assert.match(stdout, /"status":503,"err":"timeout"/);
    assert.match(stdout, /page=2 500/);
    assert.ok(stdout.includes('"http://api:3000/users","status":500,"frame":"node_modules/@nestjs/core@11.0.1/x.js"'));
    assert.match(stdout, /Error: boom at src\/a\.ts:12:3/);
  });

  it("fails when the service has no container", () => {
    const { scaffold, stub, run } = repo("missing");
    scaffold();
    stub("docker", ":");
    const result = run("logs-server.sh", [], { SSH_ORIGINAL_COMMAND: "backend" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no container for backend/);
  });

  it("uses only the log key and its own config, and passes no other arguments to ssh", () => {
    const { scaffold, stub, run, dir, publish } = repo("client");
    scaffold();
    publish("observability: { production_logs: true }\n");
    stub("ssh", 'printf "%s\\n" "$@"');
    assert.equal(run("logs.sh", ["status"], { HOME: dir }).status, 78);
    fs.mkdirSync(path.join(dir, ".ssh"));
    fs.writeFileSync(path.join(dir, ".ssh/my-app-logs.conf"), "");
    assert.equal(run("logs.sh", ["status"], { HOME: dir }).status, 78);
    fs.writeFileSync(path.join(dir, ".ssh/my-app-logs"), "");
    for (const bad of [[], ["id"], ["-oProxyCommand=touch x"], ["backend", "5", "1h;id"]]) {
      const result = run("logs.sh", bad, { HOME: dir });
      assert.equal(result.status, 64, JSON.stringify(bad));
      assert.equal(result.stdout, "");
    }
    const args = run("logs.sh", ["backend", "50", "1h"], { HOME: dir }).stdout.trim().split("\n");
    assert.deepEqual(args.slice(0, 2), ["-F", path.join(dir, ".ssh/my-app-logs.conf")]);
    assert.ok(args.includes("-i") && args.includes(path.join(dir, ".ssh/my-app-logs")));
    assert.ok(args.includes("IdentitiesOnly=yes"));
    assert.ok(args.includes("ControlPath=none"));
    assert.deepEqual(args.slice(-3), ["--", "my-app-logs", "backend 50 1h"]);
  });

  it("does not reach the server unless the default branch allows it", () => {
    const { scaffold, stub, run, dir, publish, git } = repo("allowed");
    scaffold();
    stub("ssh", `echo called >> "${path.join(dir, "calls")}"`);
    fs.mkdirSync(path.join(dir, ".ssh"));
    for (const f of ["my-app-logs.conf", "my-app-logs"]) fs.writeFileSync(path.join(dir, ".ssh", f), "");
    const file = (name, text) => fs.writeFileSync(path.join(dir, ".railcat", name), text);
    const status = (cwd = dir) =>
      spawnSync("bash", [path.join(cwd, "deploy/logs.sh"), "status"], { encoding: "utf8", env: { PATH: `${path.join(dir, "bin")}:/usr/bin:/bin`, HOME: dir } }).status;

    assert.equal(run("logs.sh", ["status"], { HOME: dir }).status, 77, "no git repository");
    for (const config of [
      "github: { autoMerge: true }\n",
      "packs: { observability: true }\n",
      "automation: { enabled: true }\n",
      "automation: { enabled: true }\nobservability: { mode: recover, production_logs: false }\n",
      "deploy: { trigger: on-merge }\nobservability: { mode: recover }\n",
      "observability: { production_logs: false }\n",
      "observability: { production_logs: maybe }\n",
      "# observability: { production_logs: true }\n",
      "observability:\n  mode: diagnose # production_logs: true\n",
      "packs: { observability: false }\nobservability: { production_logs: true }\n",
      'packs: { "observability": false }\nobservability: { production_logs: true }\n',
      "packs:\n  observability: no\nobservability:\n  production_logs: true\n",
    ]) {
      publish(config);
      assert.equal(status(), 77, config);
    }
    // the working tree and a commit that is not on the default branch allow nothing
    file("config.yaml", "observability: { production_logs: true }\n");
    assert.equal(status(), 77);
    git("commit", "-qam", "allow myself");
    assert.equal(status(), 77);
    assert.equal(fs.existsSync(path.join(dir, "calls")), false);

    for (const config of [
      "observability: { mode: diagnose, production_logs: true, sentry: true }\n",
      "packs: { observability: true }\nobservability:\r\n  production_logs: true # asked on 2027-01-01\r\n",
    ]) {
      publish(config);
      assert.equal(status(), 0, config);
    }
    // taken away on origin: ends at once, also in a checkout that did not fetch; no answer from origin is a no
    const other = path.join(dir, "other");
    git("clone", "-q", `${dir}.git`, other);
    fs.cpSync(path.join(dir, "deploy"), path.join(other, "deploy"), { recursive: true });
    assert.equal(status(other), 0);
    publish("observability: { production_logs: false }\n");
    assert.equal(status(other), 77);
    publish("observability: { production_logs: true }\n");
    fs.renameSync(`${dir}.git`, `${dir}.gone`);
    assert.equal(status(other), 77);
    fs.renameSync(`${dir}.gone`, `${dir}.git`);

    // this computer can take it away, also for its linked worktrees
    git("add", "deploy");
    git("commit", "-qm", "scripts");
    const linked = path.join(dir, "linked");
    git("worktree", "add", "-q", linked);
    assert.equal(status(linked), 0);
    const calls = () => fs.readFileSync(path.join(dir, "calls"), "utf8").length;
    const before = calls();
    for (const local of ["packs: { observability: false }\n", 'observability: {"production_logs":false}\n', "observability:\n  production_logs: off\n"]) {
      file("local.yaml", local);
      assert.equal(status(), 77, local);
      assert.equal(status(linked), 77, local);
    }
    assert.equal(calls(), before);
  });

  it("shows a failed deploy run without the output of the containers", () => {
    const { dir, stub } = repo("failed-run");
    const line = (text) => `deploy\tdeploy\t2027-01-01T10:00:00.0000000Z ${text}`;
    const log = ["#8 build output", "deploy: health check failed", "backend-1  | login of kim@example.com", "split by a carriage return, hunter2", "nginx-1  | rollback: kim", "rollback: previous version is healthy", "##[error]Process completed with exit code 1."];
    fs.writeFileSync(path.join(dir, "log"), log.map(line).join("\n"));
    stub("gh", `[ "$*" = "run view 7 --log-failed" ] && cat "${path.join(dir, "log")}"`);
    const show = (...args) => spawnSync("bash", [path.join(ROOT, "skills/railcat-deploy/scripts/failed-run.sh"), ...args], { encoding: "utf8", env: { PATH: `${path.join(dir, "bin")}:/usr/bin:/bin` } });
    const { status, stdout } = show("7");
    assert.equal(status, 0);
    assert.doesNotMatch(stdout, /kim|hunter2/);
    for (const kept of [0, 1, 5, 6]) assert.ok(stdout.includes(log[kept]), log[kept]);
    assert.match(stdout, /^3 lines hidden/m);
    assert.equal(show("8").status, 1);
    assert.equal(show("7; id").status, 64);
  });

  it("reads a compose name with a comment, quotes or CRLF", () => {
    for (const [i, line] of ['name: my-app # prod\n', 'name: "my-app"\r\n', "name: my-app  \n"].entries()) {
      const { scaffold, dir, read } = repo(`name-${i}`);
      fs.writeFileSync(path.join(dir, "docker-compose.prod.yml"), `${line}services:\n  backend:\n    image: x\n`);
      const result = scaffold();
      assert.equal(result.status, 0, result.stderr);
      assert.match(read("deploy/logs.sh"), /-- my-app-logs "/);
    }
  });
});
