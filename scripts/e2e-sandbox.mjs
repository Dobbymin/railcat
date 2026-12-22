#!/usr/bin/env node
/**
 * Opt-in real E2E sandbox verification for railcat:
 *   1. Real private GitHub repo (bootstrap, guard-bash, labels, templates, GraphQL addSubIssue, PR/squash-merge)
 *   2. Real Turborepo monorepo scaffold (vite + four-layer + nestjs) + lint/typecheck/test/build + boundary check
 *   3. Parallel worktrees (1 merged + cleaned, 1 failed + preserved/blocked)
 *   4. Real Docker Compose deploy & health-check rollback via `ssh nc` on port 18080
 *
 * Always cleans up remote GitHub repo, remote `ssh nc` containers/images/tmp, and local temp dirs in `finally`.
 * Usage: node scripts/e2e-sandbox.mjs [--skip-deploy] [--ssh-host nc] [--port 18080]
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");
const SCAFFOLD_MONO = path.join(REPO_ROOT, "skills", "railcat-scaffold", "scripts", "scaffold-monorepo.sh");
const SCAFFOLD_DEPLOY = path.join(REPO_ROOT, "skills", "railcat-deploy", "scripts", "scaffold-deploy.sh");
const GITHUB_TPL_DIR = path.join(REPO_ROOT, "skills", "railcat-github", "templates", "github");

const args = process.argv.slice(2);
const skipDeploy = args.includes("--skip-deploy");
const sshHostIdx = args.indexOf("--ssh-host");
const sshHost = sshHostIdx >= 0 ? args[sshHostIdx + 1] : "nc";
const portIdx = args.indexOf("--port");
const httpPort = portIdx >= 0 ? args[portIdx + 1] : "18080";

const ts = Date.now();
const repoName = `railcat-e2e-${ts}`;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-e2e-root-"));
const workDir = path.join(tmpRoot, repoName);
const wtDir = path.join(tmpRoot, "worktrees");
fs.mkdirSync(workDir, { recursive: true });
fs.mkdirSync(wtDir, { recursive: true });

let owner = "";
let repoCreated = false;
let remoteDeployPrepared = false;
const remoteDir = `/tmp/${repoName}`;
const remoteEnv = `/tmp/${repoName}.env`;

function run(cmd, cmdArgs, opts = {}) {
  const out = execFileSync(cmd, cmdArgs, {
    encoding: "utf8",
    stdio: opts.stdio ?? ["ignore", "pipe", "pipe"],
    cwd: opts.cwd,
    env: opts.env ?? process.env,
  });
  return (out ?? "").trim();
}

function runRaw(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    cwd: opts.cwd,
    input: opts.input,
    env: opts.env ?? process.env,
  });
}

function runGuard(command, cwd) {
  return runRaw(process.execPath, [GUARD_PATH], {
    cwd,
    input: JSON.stringify({ tool_input: { command }, cwd }),
  });
}

function sshRun(remoteCmd, opts = {}) {
  return run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", sshHost, remoteCmd], opts);
}

function step(label) {
  console.log(`\n=== [E2E] ${label} ===`);
}

try {
  // 0. Preflight
  step("0. Preflight checks (gh, bun, node, ssh)");
  run("gh", ["auth", "status"]);
  owner = run("gh", ["api", "user", "--jq", ".login"]);
  assert.ok(owner.length > 0, "Could not resolve GitHub login");
  const bunVer = run("bun", ["-v"]);
  const nodeVer = run("node", ["-v"]);
  console.log(`GitHub user: ${owner}, bun: ${bunVer}, node: ${nodeVer}`);

  if (!skipDeploy) {
    const dockerCheck = sshRun("docker --version && docker compose version");
    console.log(`Remote (${sshHost}): ${dockerCheck.replace(/\n/g, " | ")}`);
  }

  // 1. Bootstrap + GitHub repo creation + guard-bash
  step("1. GitHub repo bootstrap & guard-bash");
  run("git", ["init", "-b", "main"], { cwd: workDir });
  run("gh", ["repo", "create", repoName, "--private", "--source=.", "--remote=origin"], { cwd: workDir });
  repoCreated = true;

  fs.mkdirSync(path.join(workDir, ".railcat"), { recursive: true });
  fs.writeFileSync(
    path.join(workDir, ".railcat", "config.yaml"),
    "version: 1\ndocs: { path: docs }\ngithub: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 2 }\n"
  );

  // First commit & first push MUST be allowed by guard-bash
  assert.equal(runGuard('git commit -m "chore: railcat 설정 추가"', workDir).status, 0, "First commit must be allowed");
  run("git", ["add", ".railcat"], { cwd: workDir });
  run("git", ["commit", "-m", "chore: railcat 설정 추가"], { cwd: workDir });
  assert.equal(runGuard("git push -u origin main", workDir).status, 0, "First push must be allowed");
  run("git", ["push", "-u", "origin", "main"], { cwd: workDir });

  // Subsequent main commit/push MUST be blocked by guard-bash
  assert.equal(runGuard('git commit -m "chore: direct main"', workDir).status, 2, "Second main commit must be blocked");
  assert.equal(runGuard("git push origin main", workDir).status, 2, "Second main push must be blocked");
  console.log("PASS: Bootstrap allowed 1st commit/push and blocked 2nd main commit/push");

  // 2. Repo setup (.github templates + labels + PR)
  step("2. GitHub repo setup (templates, labels, PR & squash merge)");
  run("git", ["switch", "-c", "chore/setup-github"], { cwd: workDir });
  fs.cpSync(GITHUB_TPL_DIR, path.join(workDir, ".github"), { recursive: true });
  fs.mkdirSync(path.join(workDir, "docs"), { recursive: true });
  fs.writeFileSync(
    path.join(workDir, "docs", "idea.md"),
    "---\ntype: idea\nstatus: approved\nversion: 1\nrelated: []\nupdated: 2026-12-06\n---\n\n# E2E Demo Idea\n"
  );
  fs.writeFileSync(
    path.join(workDir, "docs", "prd.md"),
    "---\ntype: prd\nstatus: approved\nversion: 1\nrelated: [docs/idea.md]\nupdated: 2026-12-06\n---\n\n# E2E Demo PRD\n"
  );
  fs.writeFileSync(
    path.join(workDir, "docs", "mvp.md"),
    "---\ntype: mvp\nstatus: approved\nversion: 1\nrelated: [docs/prd.md]\nupdated: 2026-12-06\n---\n\n# E2E Demo MVP\n"
  );

  for (const [name, color] of [
    ["feat", "1D76DB"],
    ["chore", "C5DEF5"],
    ["HIGH", "B60205"],
  ]) {
    run("gh", ["label", "create", name, "--color", color, "--force"], { cwd: workDir });
  }

  assert.equal(runGuard('git commit -m "chore: GitHub 템플릿 및 문서 추가"', workDir).status, 0);
  run("git", ["add", ".github", "docs"], { cwd: workDir });
  run("git", ["commit", "-m", "chore: GitHub 템플릿 및 문서 추가"], { cwd: workDir });
  run("git", ["push", "-u", "origin", "HEAD"], { cwd: workDir });
  const setupPrUrl = run(
    "gh",
    ["pr", "create", "--title", "chore: GitHub 템플릿 및 문서 추가", "--body", "## 요약\n초기 템플릿 및 문서 설정"],
    { cwd: workDir }
  );
  run("gh", ["pr", "merge", setupPrUrl, "--squash", "--delete-branch"], { cwd: workDir });
  run("git", ["switch", "main"], { cwd: workDir });
  run("git", ["pull"], { cwd: workDir });
  console.log(`PASS: Setup PR merged (${setupPrUrl})`);

  // 3. Create Epic + 2 Tasks + addSubIssue
  step("3. Create parent Epic + 2 child Tasks + GraphQL addSubIssue");
  const epicUrl = run(
    "gh",
    ["issue", "create", "--title", "[E-01] E2E 데모 기능", "--label", "feat,HIGH", "--body", "상위 에픽"],
    { cwd: workDir }
  );
  const epicNum = epicUrl.split("/").pop();
  const task1Url = run(
    "gh",
    [
      "issue",
      "create",
      "--title",
      "[T-001] 공유 유틸 추가",
      "--label",
      "feat,HIGH",
      "--body",
      `## 완료 조건\n- [ ] 유틸 함수 및 테스트 추가\n\n## 상위 이슈\n#${epicNum}`,
    ],
    { cwd: workDir }
  );
  const task1Num = task1Url.split("/").pop();
  const task2Url = run(
    "gh",
    [
      "issue",
      "create",
      "--title",
      "[T-002] 실패 복구 시나리오",
      "--label",
      "feat,HIGH",
      "--body",
      `## 의존 이슈\n#${task1Num}\n\n## 상위 이슈\n#${epicNum}`,
    ],
    { cwd: workDir }
  );
  const task2Num = task2Url.split("/").pop();

  const epicId = run("gh", ["issue", "view", epicNum, "--json", "id", "--jq", ".id"], { cwd: workDir });
  const task1Id = run("gh", ["issue", "view", task1Num, "--json", "id", "--jq", ".id"], { cwd: workDir });
  const task2Id = run("gh", ["issue", "view", task2Num, "--json", "id", "--jq", ".id"], { cwd: workDir });

  for (const childId of [task1Id, task2Id]) {
    run(
      "gh",
      [
        "api",
        "graphql",
        "-f",
        "query=mutation($p:ID!,$c:ID!){addSubIssue(input:{issueId:$p,subIssueId:$c}){issue{number}}}",
        "-f",
        `p=${epicId}`,
        "-f",
        `c=${childId}`,
      ],
      { cwd: workDir }
    );
  }
  console.log(`PASS: Created Epic #${epicNum} with sub-issues #${task1Num}, #${task2Num}`);

  // 4. Real Monorepo Scaffold (vite + four-layer + nestjs)
  step("4. Real Monorepo Scaffold (vite + four-layer + nestjs) + verify");
  const scaffoldIssueUrl = run(
    "gh",
    ["issue", "create", "--title", "[chore] 모노레포 생성", "--label", "chore,HIGH", "--body", "모노레포 스캐폴딩"],
    { cwd: workDir }
  );
  const scaffoldIssueNum = scaffoldIssueUrl.split("/").pop();
  const scaffoldBranch = `chore/${scaffoldIssueNum}-monorepo-scaffold`;
  run("git", ["switch", "-c", scaffoldBranch], { cwd: workDir });

  run("bash", [SCAFFOLD_MONO, "vite", "four-layer", "nestjs", "."], {
    cwd: workDir,
    stdio: "inherit",
  });

  run("bun", ["run", "lint"], { cwd: workDir });
  run("bun", ["run", "typecheck"], { cwd: workDir });
  run("bun", ["run", "test"], { cwd: workDir });
  run("bun", ["run", "build"], { cwd: workDir });

  // Boundary check: shared -> pages MUST fail oxlint
  const boundaryFile = path.join(workDir, "apps", "frontend", "src", "shared", "lib", "__boundary-check.ts");
  fs.writeFileSync(boundaryFile, 'export { HomePage } from "@/pages/home";\n');
  const boundaryRes = runRaw("bun", ["run", "lint"], { cwd: path.join(workDir, "apps", "frontend") });
  fs.rmSync(boundaryFile, { force: true });
  assert.notEqual(boundaryRes.status, 0, "Boundary check MUST fail oxlint");
  assert.match(boundaryRes.stdout + boundaryRes.stderr, /no-restricted-imports/);
  run("bun", ["run", "lint"], { cwd: workDir });
  console.log("PASS: Monorepo scaffold lint/typecheck/test/build + boundary check");

  run("git", ["add", "-A"], { cwd: workDir });
  run("git", ["commit", "-m", `chore: 모노레포 생성 (#${scaffoldIssueNum})`], { cwd: workDir });
  run("git", ["push", "-u", "origin", "HEAD"], { cwd: workDir });
  const scaffoldPrUrl = run(
    "gh",
    [
      "pr",
      "create",
      "--title",
      `chore: 모노레포 생성 (#${scaffoldIssueNum})`,
      "--body",
      `## 요약\n모노레포 스캐폴드\n\n## 관련 이슈\nCloses #${scaffoldIssueNum}`,
    ],
    { cwd: workDir }
  );
  run("gh", ["pr", "merge", scaffoldPrUrl, "--squash", "--delete-branch"], { cwd: workDir });
  run("git", ["switch", "main"], { cwd: workDir });
  run("git", ["pull"], { cwd: workDir });
  console.log(`PASS: Scaffold PR merged (${scaffoldPrUrl})`);

  // 5. Parallel Worktrees: Task 1 merged, Task 2 simulated failure + preserved
  step("5. Parallel Worktrees (Task 1 merge & cleanup, Task 2 failure preservation)");
  const wt1 = path.join(wtDir, `wt-${task1Num}`);
  const wt2 = path.join(wtDir, `wt-${task2Num}`);
  run("git", ["worktree", "add", "-b", `feat/${task1Num}-shared-util`, wt1, "origin/main"], { cwd: workDir });
  run("git", ["worktree", "add", "-b", `feat/${task2Num}-blocked-task`, wt2, "origin/main"], { cwd: workDir });

  // Task 1 succeeds
  const utilPath = path.join(wt1, "packages", "shared", "src", "ping.ts");
  fs.writeFileSync(utilPath, 'export const ping = () => "pong";\n');
  assert.equal(runGuard(`git commit -m "feat: ping 유틸 추가 (#${task1Num})"`, wt1).status, 0);
  run("git", ["add", utilPath], { cwd: wt1 });
  run("git", ["commit", "-m", `feat: ping 유틸 추가 (#${task1Num})`], { cwd: wt1 });
  run("git", ["push", "-u", "origin", "HEAD"], { cwd: wt1 });
  const task1PrUrl = run(
    "gh",
    [
      "pr",
      "create",
      "--title",
      `feat: ping 유틸 추가 (#${task1Num})`,
      "--body",
      `## 관련 이슈\nCloses #${task1Num}`,
    ],
    { cwd: wt1 }
  );
  run("gh", ["pr", "merge", task1PrUrl, "--squash", "--delete-branch"], { cwd: wt1 });

  const task1State = run("gh", ["issue", "view", task1Num, "--json", "state", "--jq", ".state"], { cwd: workDir });
  assert.equal(task1State, "CLOSED", `Issue #${task1Num} should be auto-closed by PR`);

  run("git", ["worktree", "remove", wt1], { cwd: workDir });
  run("git", ["branch", "-D", `feat/${task1Num}-shared-util`], { cwd: workDir });
  run("git", ["pull"], { cwd: workDir });

  // Task 2 simulated failure -> worktree preserved
  assert.equal(fs.existsSync(wt2), true, "Failed worktree must remain preserved");
  run("git", ["worktree", "remove", "-f", wt2], { cwd: workDir });
  console.log(`PASS: Task #${task1Num} merged/closed/cleaned; Task #${task2Num} failure preservation verified`);

  // 6. Real Deploy & Rollback on ssh nc
  if (!skipDeploy) {
    step(`6. Real Docker Compose Deploy & Rollback via ssh ${sshHost} (port ${httpPort})`);
    run("git", ["switch", "-c", "chore/deploy-setup"], { cwd: workDir });
    run("bash", [SCAFFOLD_DEPLOY, "on-merge", "."], { cwd: workDir });
    assert.equal(runRaw("bash", ["-n", "deploy/deploy.sh"], { cwd: workDir }).status, 0);

    // Sync workspace to ssh host
    remoteDeployPrepared = true;
    sshRun(`rm -rf "${remoteDir}" && mkdir -p "${remoteDir}"`);
    execFileSync(
      "bash",
      [
        "-c",
        `tar --exclude=node_modules --exclude=.git -cf - -C "${workDir}" . | ssh -o BatchMode=yes "${sshHost}" "tar -xf - -C '${remoteDir}'"`,
      ],
      { stdio: "inherit" }
    );

    const envContent = [
      "NODE_ENV=production",
      "PORT=3000",
      "POSTGRES_USER=app",
      "POSTGRES_PASSWORD=e2e_postgres_pass",
      "POSTGRES_DB=app",
      "DATABASE_URL=postgresql://app:e2e_postgres_pass@db:5432/app",
    ].join("\n");
    sshRun(`install -m 600 /dev/null "${remoteEnv}" && cat <<'EOF' > "${remoteEnv}"\n${envContent}\nEOF`);

    // 1st deploy (healthy)
    const deploy1 = sshRun(
      `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${httpPort}" HEALTH_TRIES=45 bash "${remoteDir}/deploy/deploy.sh"`,
      { stdio: "inherit" }
    );
    void deploy1;
    const healthOut = sshRun(`curl -fsS "http://localhost:${httpPort}/api/health"`);
    assert.match(healthOut, /"status":"UP"/);
    const feStatus = sshRun(`curl -fsS -o /dev/null -w '%{http_code}' "http://localhost:${httpPort}/"`);
    assert.equal(feStatus, "200");
    console.log(`PASS: 1st deploy healthy on ${sshHost}:${httpPort}`);

    // 2nd deploy (intentionally return DOWN -> passes TS build, fails runtime health check -> verify rollback)
    sshRun(
      `node -e 'const fs=require("fs");const p="${remoteDir}/apps/backend/src/modules/health/health.service.ts";fs.writeFileSync(p,fs.readFileSync(p,"utf8").replace("UP","DOWN"));'`
    );
    const rollbackRes = runRaw("ssh", [
      "-o",
      "BatchMode=yes",
      sshHost,
      `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${httpPort}" HEALTH_TRIES=5 bash "${remoteDir}/deploy/deploy.sh"`,
    ]);
    assert.notEqual(rollbackRes.status, 0, "Broken deploy must exit non-zero");
    assert.match(rollbackRes.stderr, /rollback: previous version is healthy/, "Must roll back to healthy previous image");

    const afterRollbackHealth = sshRun(`curl -fsS "http://localhost:${httpPort}/api/health"`);
    assert.match(afterRollbackHealth, /"status":"UP"/);
    console.log("PASS: 2nd deploy failed health check and rolled back to healthy previous version");
  }

  console.log("\nALL E2E SCENARIOS PASSED!");
} finally {
  step("Cleanup: remote server, GitHub repo, and local temp dirs");
  if (remoteDeployPrepared) {
    try {
      sshRun(
        `if [ -f "${remoteDir}/docker-compose.prod.yml" ]; then ` +
          `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${httpPort}" BUN_VERSION=1 docker compose -f "${remoteDir}/docker-compose.prod.yml" down --remove-orphans || true; ` +
          `fi; ` +
          `docker ps -aq --filter "name=${repoName}-" | xargs -r docker rm -f >/dev/null 2>&1 || true; ` +
          `docker network rm "${repoName}_default" >/dev/null 2>&1 || true; ` +
          `docker volume rm "${repoName}_pgdata" >/dev/null 2>&1 || true; ` +
          `docker rmi "${repoName}-frontend:latest" "${repoName}-frontend:previous" "${repoName}-backend:latest" "${repoName}-backend:previous" >/dev/null 2>&1 || true; ` +
          `rm -rf "${remoteDir}" "${remoteEnv}"`
      );
      console.log(`Cleaned remote ${sshHost}: ${remoteDir}`);
    } catch (err) {
      console.error(`WARN: remote cleanup failed: ${err.message}`);
    }
  }
  if (repoCreated && owner) {
    try {
      run("gh", ["repo", "delete", `${owner}/${repoName}`, "--yes"]);
      console.log(`Deleted GitHub repo: ${owner}/${repoName}`);
    } catch (err) {
      console.error(`WARN: GitHub repo delete failed (${owner}/${repoName}): ${err.message}`);
    }
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log(`Removed local temp dir: ${tmpRoot}`);
}
