import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");
const SESSION_START_PATH = path.join(REPO_ROOT, "hooks", "session-start.mjs");

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function runGuard(payload, cwd) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [GUARD_PATH], {
    input,
    cwd,
    encoding: "utf8",
    timeout: 10_000,
  });
}

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-guard-"));
  git(["init", "-q", "-b", "main"], dir);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], dir);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"], dir);
  return dir;
}

describe("guard-bash.mjs", () => {
  it("judges the same when the plugin folder is reached through a link", () => {
    const repo = makeTempRepo();
    try {
      const link = path.join(repo, "plugin");
      fs.symlinkSync(REPO_ROOT, link);
      for (const [command, expected] of [["git push --force", 2], ["git status", 0]]) {
        const res = spawnSync(process.execPath, [path.join(link, "hooks/guard-bash.mjs")], {
          input: JSON.stringify({ cwd: repo, tool_input: { command } }),
          cwd: repo,
          encoding: "utf8",
        });
        assert.equal(res.status, expected, `${command} (stderr: ${res.stderr})`);
      }
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("blocks dangerous git and docker commands and allows safe ones", () => {
    const repo = makeTempRepo();
    try {
      const check = (expectedCode, branch, cmd) => {
        try {
          git(["switch", "-q", branch], repo);
        } catch {
          git(["switch", "-q", "-c", branch], repo);
        }
        const res = runGuard({ tool_input: { command: cmd } }, repo);
        assert.equal(res.status, expectedCode, `[${branch}] ${cmd} -> ${res.status} (stderr: ${res.stderr})`);
      };

      check(2, "main", "git commit -m x");
      check(2, "main", "git push");
      check(2, "feat/1-x", "git push origin main");
      check(2, "feat/1-x", "git push origin HEAD:main");
      check(2, "feat/1-x", "git push origin +main");
      check(2, "feat/1-x", "git push origin HEAD:refs/heads/main");
      check(2, "feat/1-x", "git commit -n -m x");
      check(2, "feat/1-x", "git push --force");
      check(2, "feat/1-x", "git push -f origin feat/1-x");
      check(2, "feat/1-x", "git commit --no-verify -m x");
      check(2, "feat/1-x", "docker volume prune -f");
      check(2, "feat/1-x", "docker system prune -af --volumes");
      check(2, "feat/1-x", "docker compose -f prod.yml down -v");

      check(0, "feat/1-x", 'git commit -m "feat: main 화면 (#1)"');
      check(0, "feat/1-x", "git push -u origin HEAD");
      check(0, "feat/1-x", "git push origin fix/main-page");
      check(0, "feat/1-x", "git log -n 5");
      check(0, "feat/1-x", "git push --force-with-lease");
      check(0, "feat/1-x", "docker image prune -af");
      check(0, "feat/1-x", "docker compose down");
      check(0, "main", "git status && git pull");
      check(0, "main", "git switch -c feat/2-y");
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("judges each command of a compound command separately", () => {
    const repo = makeTempRepo();
    try {
      git(["branch", "feat/1-x"], repo);
      git(["branch", "docs/guide"], repo);
      const check = (expectedCode, branch, cmd) => {
        git(["switch", "-q", branch], repo);
        const res = runGuard({ tool_input: { command: cmd } }, repo);
        assert.equal(res.status, expectedCode, `[${branch}] ${cmd} -> ${res.status} (stderr: ${res.stderr})`);
      };
      const heredocCommit = (body) => `git commit -m "$(cat <<'EOF'\n${body}\nEOF\n)"`;

      // Operators need no surrounding spaces
      check(2, "feat/1-x", "git push origin main && echo ok");
      check(2, "feat/1-x", "git push origin main&& echo ok");
      check(2, "feat/1-x", "git push origin main &&echo ok");
      check(2, "feat/1-x", "git push origin main&&echo ok");
      check(2, "feat/1-x", "git push origin main; echo ok");
      check(2, "feat/1-x", "echo ok\ngit push origin main\necho ok");
      check(2, "feat/1-x", "git push origin main 2>&1 | tail -1");
      check(2, "feat/1-x", 'git push origin "main"');

      // Bundled short options
      check(2, "feat/1-x", "git push -uf");
      check(2, "feat/1-x", "git push -uf origin feat/1-x");
      check(2, "feat/1-x", "git push origin +feat/1-x");
      check(2, "feat/1-x", "git commit -anm x");
      check(0, "feat/1-x", "git commit -am -n");
      check(0, "feat/1-x", "git commit -mn");
      check(0, "feat/1-x", "git push -u origin feat/1-x && git log -n 1");

      // Branch changes inside the command
      check(2, "feat/1-x", "git switch main && git commit -m x");
      check(2, "feat/1-x", "git checkout main && git commit -m x");
      check(2, "feat/1-x", "git checkout -q main && git push");
      check(2, "feat/1-x", "git switch main; git commit -m x");
      check(2, "feat/1-x", "(git switch main) && git commit -m x");
      check(2, "feat/1-x", "git switch main || git switch -c feat/2-y && git commit -m x");
      check(2, "feat/1-x", "git checkout main -- a.txt; git switch - ; git switch main && git push");
      check(0, "feat/1-x", "git checkout main -- a.txt && git commit -m x");
      check(0, "feat/1-x", "git switch main && git pull && git switch -c feat/2-y && git commit -m x");
      check(0, "main", "git switch -c feat/2-y && git commit -m x");
      check(0, "main", "git switch feat/1-x || git switch -c feat/1-x && git commit -m x");
      check(2, "main", "git switch -c feat/2-y; git commit -m x");
      check(2, "main", "git checkout docs && git commit -m x");
      check(2, "main", 'git switch "$BRANCH" && git commit -m x');

      // checkout forms that only edit files
      check(2, "main", "git checkout -p feat/1-x && git commit -m x");
      check(2, "main", "git checkout --patch feat/1-x && git commit -m x");
      check(2, "main", "git checkout --patc feat/1-x && git commit -m x");
      check(2, "main", "git checkout --pathspec-from-file=list feat/1-x && git commit -m x");
      check(0, "main", "git checkout feat/1-x && git commit -m x");

      // Unusual whitespace is part of a word and must not stall the parser
      for (const space of ["\u00a0", "\v", "\f", "\u3000"]) {
        check(0, "main", `echo${space}ok ${space} done`);
        check(2, "main", `echo a${space}b; git commit -m x`);
      }

      // Quoted text and other commands' arguments are not commands
      check(0, "main", 'grep "git commit" docs');
      check(0, "main", "echo git push origin main");
      check(0, "main", "git log --grep='git commit' # git commit");
      check(0, "main", "git stash push");
      check(0, "feat/1-x", 'git commit -m "docs: git push --force; git commit -n && git push origin main"');
      check(0, "feat/1-x", heredocCommit("don't run git push origin main\ngit push -f"));
      check(2, "main", heredocCommit("fix: x"));
      check(0, "main", "cat > notes.md <<EOF\ngit commit -m x\ndocker volume prune\nEOF");

      // Commands run through another command
      check(2, "main", "FOO=1 sudo env A=b git commit -m x");
      check(2, "main", 'bash -c "git commit -m x"');
      check(2, "main", "bash <<'EOF'\ngit commit -m x\nEOF");
      check(2, "main", "if true; then git commit -m x; fi");
      check(2, "main", 'echo "$(git commit -m x)"');
      check(2, "main", "echo `git commit -m x`");
      check(2, "main", "echo $((1 << 2)); git commit -m x");
      check(2, "feat/1-x", "ssh -p 22 host 'docker compose down -v'");
      check(2, "feat/1-x", "docker compose down -v&&echo ok");
      check(0, "feat/1-x", 'echo "docker volume prune"');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("follows cd into another worktree", () => {
    const repo = makeTempRepo();
    const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-wt-"));
    const wt = path.join(wtParent, "wt");
    try {
      git(["worktree", "add", "-q", "-b", "feat/3-z", wt], repo);
      const status = (command, cwd) => runGuard({ cwd, tool_input: { command } }, cwd).status;
      assert.equal(status(`cd "${wt}" && git commit -m x`, repo), 0);
      assert.equal(status(`cd ${repo} && git commit -m x`, wt), 2);
      assert.equal(status(`(cd ${wt}); git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} | cat; git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} | cat && git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} & git commit -m x`, repo), 2);
      assert.equal(status(`if false; then cd ${wt}; fi\ngit commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt}; git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} || git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} && cd - && git commit -m x`, repo), 2);
      assert.equal(status(`cd ${wt} && git add . && git commit -m x`, repo), 0);
      assert.equal(status(`git -C ${wt} switch -c feat/4-w && git commit -m x`, repo), 2);
    } finally {
      fs.rmSync(wtParent, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("stays strict when the payload or the command cannot be parsed", () => {
    const repo = makeTempRepo();
    try {
      assert.equal(runGuard('{"tool_input":{"command":"git commit -m x"}', repo).status, 2);
      assert.equal(runGuard("git commit -m x", repo).status, 2);
      assert.equal(runGuard({ tool_input: { command: "echo 'oops; \ngit commit -m x" } }, repo).status, 2);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("supports Antigravity CommandLine payload", () => {
    const repo = makeTempRepo();
    try {
      const blocked = runGuard({ tool_input: { CommandLine: "git push origin main" }, cwd: repo }, repo);
      assert.equal(blocked.status, 2);

      git(["switch", "-q", "-c", "feat/9-agy"], repo);
      const allowed = runGuard({ tool_input: { CommandLine: "git commit -m 'feat: test (#9)'" }, cwd: repo }, repo);
      assert.equal(allowed.status, 0);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  // https://antigravity.google/docs/hooks: a hook that exits non-zero is ignored, only a decision on stdout blocks
  it("answers Antigravity in its own format", () => {
    const repo = makeTempRepo();
    try {
      const decide = (args, cwd = repo) => {
        const res = runGuard({ hookEventName: "PreToolUse", toolCall: { id: "t", name: "run_command", args }, cwd, workspacePaths: [cwd] }, REPO_ROOT);
        assert.equal(res.status, 0, res.stderr);
        return JSON.parse(res.stdout);
      };
      const denied = decide({ CommandLine: "git push --force origin main" });
      assert.equal(denied.decision, "deny");
      assert.match(denied.reason, /railcat guard: force push/);
      assert.equal(decide({ CommandLine: "git commit -m x", Cwd: repo }, os.tmpdir()).decision, "deny", "the command's own folder wins");
      assert.equal(decide({ CommandLine: "git commit -m x" }).decision, "deny");
      assert.deepEqual(decide({ CommandLine: "npm test" }), {});
      git(["switch", "-q", "-c", "feat/9-agy"], repo);
      assert.deepEqual(decide({ CommandLine: "git commit -m x" }), {});

      const start = (payload) => spawnSync(process.execPath, [SESSION_START_PATH], { input: JSON.stringify(payload), cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: "" } }).stdout;
      const payload = { hookEventName: "SessionStart", cwd: repo, workspacePaths: [repo] };
      assert.equal(start(payload), "");
      fs.mkdirSync(path.join(repo, ".railcat"));
      fs.writeFileSync(path.join(repo, ".railcat/config.yaml"), "schema_version: 2");
      assert.match(JSON.parse(start(payload)).injectSteps[0].systemMessage.systemMessage, /schema_version: 2\nrailcat routing:/);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("looks behind the rtk prefix", () => {
    const repo = makeTempRepo();
    try {
      git(["switch", "-q", "-c", "feat/1-x"], repo);
      const status = (command) => runGuard({ cwd: repo, tool_input: { command } }, repo).status;
      for (const command of ["rtk git push --force origin x", "/opt/bin/rtk proxy git push -f origin x", "rtk docker volume prune -f", "rtk bash -c 'git push --force'", "rtk git checkout main && rtk git commit -m x"])
        assert.equal(status(command), 2, command);
      for (const command of ["rtk git status", "rtk git commit -m x", "rtk grep -n force file", "rtk npm test"]) assert.equal(status(command), 0, command);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("uses payload cwd to judge worktree branch", () => {
    const repo = makeTempRepo();
    const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-wt-"));
    const wt = path.join(wtParent, "wt");
    try {
      git(["worktree", "add", "-q", "-b", "feat/3-z", wt], repo);
      const resAllowed = runGuard({ cwd: wt, tool_input: { command: "git commit -m x" } }, repo);
      assert.equal(resAllowed.status, 0);

      const resBlocked = runGuard({ cwd: repo, tool_input: { command: "git commit -m x" } }, wt);
      assert.equal(resBlocked.status, 2);

      const resGitCBlocked = runGuard({ cwd: wt, tool_input: { command: `git -C "${repo}" commit -m x` } }, wt);
      assert.equal(resGitCBlocked.status, 2);

      const resGitCPushBlocked = runGuard({ cwd: wt, tool_input: { command: `git -C ${repo} push` } }, wt);
      assert.equal(resGitCPushBlocked.status, 2);

      const resGitCAllowed = runGuard({ cwd: repo, tool_input: { command: `git -C "${wt}" commit -m x` } }, repo);
      assert.equal(resGitCAllowed.status, 0);

      git(["worktree", "remove", "-f", wt], repo);
    } finally {
      fs.rmSync(wtParent, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("allows first commit and first push in empty repo, then blocks subsequent main commits/pushes", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-empty-"));
    const bare = `${empty}.git`;
    try {
      git(["init", "-q", "-b", "main"], empty);
      assert.equal(runGuard({ tool_input: { command: 'git commit -m "chore: railcat 설정 추가"' } }, empty).status, 0);

      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "first"], empty);
      git(["init", "-q", "--bare", bare], empty);
      git(["remote", "add", "origin", bare], empty);

      assert.equal(runGuard({ tool_input: { command: "git push -u origin main" } }, empty).status, 0);
      assert.equal(runGuard({ tool_input: { command: 'git commit -m "feat: x"' } }, empty).status, 2);

      git(["push", "-q", "origin", "main"], empty);
      assert.equal(runGuard({ tool_input: { command: "git push -u origin main" } }, empty).status, 2);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("blocks main push when origin has only another branch (e.g. develop)", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-dev-"));
    const bare = `${repo}.git`;
    try {
      git(["init", "-q", "-b", "main"], repo);
      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "a"], repo);
      git(["init", "-q", "--bare", bare], repo);
      git(["remote", "add", "origin", bare], repo);
      git(["push", "-q", "origin", "main:develop"], repo);

      assert.equal(runGuard({ tool_input: { command: "git push origin main" } }, repo).status, 2);
    } finally {
      fs.rmSync(bare, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("session-start.mjs", () => {
  it("prints .railcat/config.yaml when present and exits silently when absent", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-ss-"));
    try {
      const emptyRes = spawnSync(process.execPath, [SESSION_START_PATH], { cwd: dir, encoding: "utf8" });
      assert.equal(emptyRes.status, 0);
      assert.equal(emptyRes.stdout, "");

      fs.mkdirSync(path.join(dir, ".railcat"), { recursive: true });
      fs.writeFileSync(path.join(dir, ".railcat", "config.yaml"), "version: 1\ndocs: { path: docs }\n");

      const cfgRes = spawnSync(process.execPath, [SESSION_START_PATH], { cwd: dir, encoding: "utf8" });
      assert.equal(cfgRes.status, 0);
      assert.match(cfgRes.stdout, /railcat config \(\.railcat\/config\.yaml\):/);
      assert.match(cfgRes.stdout, /version: 1/);
      assert.match(cfgRes.stdout, /load the `railcat` skill before any other tool/);

      const link = path.join(dir, "plugin");
      fs.symlinkSync(REPO_ROOT, link);
      const linked = spawnSync(process.execPath, [path.join(link, "hooks/session-start.mjs")], { cwd: dir, encoding: "utf8" });
      assert.equal(linked.stdout, cfgRes.stdout, "plugin reached through a link");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("guard through `railcat verify run`", () => {
  it("inspects the command the engine executes", async (t) => {
    const { evaluateGuard } = await import("../../hooks/guard-bash.mjs");
    const repo = makeTempRepo();
    t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
    git(["switch", "-q", "-c", "feat/y"], repo);
    const blocked = (command) => evaluateGuard({ command, cwd: repo }).blocked;
    const run = "railcat verify run --check a --";
    for (const command of [
      `${run} git push --force`,
      `~/.railcat/engine/railcat verify run --run r --task t --check git -- git push -f origin x`,
      `"$engine" verify --json run --check a -- git push --force`,
      `env A=1 railcat verify run --check git -- git push --force`,
      `env A=1 "$engine" verify run --check git -- git push --force`,
      `timeout 5 ${run} bash -c 'git push --force'`,
      `env -- "$engine" verify run --check git -- git push --force`,
      `${run} "$engine" verify run --check b -- git push --force`,
      "env git push --force origin verify run -- x",
    "railcat automation add --run g1 -- git push --force",
    `"$engine" automation add --run g1 --timeout 1h -- sh -c 'git push --force'`,
      `env -- "$engine" verify run --check git -- git checkout main && git commit -m x`,
      `${run} git commit --no-verify -m x`,
      `${run} docker compose down -v`,
      `${run} docker volume --json prune && ${run} docker volume prune`,
    ]) {
      assert.equal(blocked(command), true, command);
    }
    for (const command of ["env git switch -c feat/x && git commit -m x", `${run} npm test`, `${run} git status`, `${run} docker compose down`, `railcat verify status --require a`]) {
      assert.equal(blocked(command), false, command);
    }
  });
});
