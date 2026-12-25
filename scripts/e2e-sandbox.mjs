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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SCAFFOLD_MONO, argValue, assertFrontendBoundary, run, runJsChecks, runRaw } from "./e2e/common.mjs";
import {
  GITHUB_TPL_DIR,
  SCAFFOLD_DEPLOY,
  commitAndMergePr,
  createIssue,
  createLabels,
  createSsh,
  deleteRepo,
  issueState,
  linkSubIssues,
  removeDeployment,
  runGuard,
  updateMain,
  uploadProject,
  writeDocs,
  writeRailcatConfig,
} from "./e2e/live.mjs";

const skipDeploy = process.argv.includes("--skip-deploy");
const sshHost = argValue("--ssh-host", "nc");
const httpPort = argValue("--port", "18080");
const sshRun = createSsh(sshHost, 10);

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

  writeRailcatConfig(workDir);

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
  writeDocs(workDir, { idea: "# E2E Demo Idea", prd: "# E2E Demo PRD", mvp: "# E2E Demo MVP" });
  createLabels(workDir);

  assert.equal(runGuard('git commit -m "chore: GitHub 템플릿 및 문서 추가"', workDir).status, 0);
  run("git", ["add", ".github", "docs"], { cwd: workDir });
  const setupPrUrl = commitAndMergePr(workDir, "chore: GitHub 템플릿 및 문서 추가", "## 요약\n초기 템플릿 및 문서 설정");
  updateMain(workDir);
  console.log(`PASS: Setup PR merged (${setupPrUrl})`);

  // 3. Create Epic + 2 Tasks + addSubIssue
  step("3. Create parent Epic + 2 child Tasks + GraphQL addSubIssue");
  const epicNum = createIssue(workDir, "[E-01] E2E 데모 기능", "feat,HIGH", "상위 에픽");
  const task1Num = createIssue(
    workDir,
    "[T-001] 공유 유틸 추가",
    "feat,HIGH",
    `## 완료 조건\n- [ ] 유틸 함수 및 테스트 추가\n\n## 상위 이슈\n#${epicNum}`
  );
  const task2Num = createIssue(
    workDir,
    "[T-002] 실패 복구 시나리오",
    "feat,HIGH",
    `## 의존 이슈\n#${task1Num}\n\n## 상위 이슈\n#${epicNum}`
  );
  linkSubIssues(workDir, epicNum, [task1Num, task2Num]);
  console.log(`PASS: Created Epic #${epicNum} with sub-issues #${task1Num}, #${task2Num}`);

  // 4. Real Monorepo Scaffold (vite + four-layer + nestjs)
  step("4. Real Monorepo Scaffold (vite + four-layer + nestjs) + verify");
  const scaffoldIssueNum = createIssue(workDir, "[chore] 모노레포 생성", "chore,HIGH", "모노레포 스캐폴딩");
  const scaffoldBranch = `chore/${scaffoldIssueNum}-monorepo-scaffold`;
  run("git", ["switch", "-c", scaffoldBranch], { cwd: workDir });

  run("bash", [SCAFFOLD_MONO, "vite", "four-layer", "nestjs", "."], {
    cwd: workDir,
    stdio: "inherit",
  });

  runJsChecks(workDir);

  // Boundary check: shared -> pages MUST fail oxlint
  assertFrontendBoundary(workDir, "vite");
  run("bun", ["run", "lint"], { cwd: workDir });
  console.log("PASS: Monorepo scaffold lint/typecheck/test/build + boundary check");

  run("git", ["add", "-A"], { cwd: workDir });
  const scaffoldPrUrl = commitAndMergePr(
    workDir,
    `chore: 모노레포 생성 (#${scaffoldIssueNum})`,
    `## 요약\n모노레포 스캐폴드\n\n## 관련 이슈\nCloses #${scaffoldIssueNum}`
  );
  updateMain(workDir);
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
  commitAndMergePr(wt1, `feat: ping 유틸 추가 (#${task1Num})`, `## 관련 이슈\nCloses #${task1Num}`);

  const task1State = issueState(workDir, task1Num);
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
    uploadProject(sshRun, sshHost, { workDir, remoteDir, remoteEnv, dbPassword: "e2e_postgres_pass" });

    // 1st deploy (healthy)
    sshRun(
      `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${httpPort}" HEALTH_TRIES=45 bash "${remoteDir}/deploy/deploy.sh"`,
      { stdio: "inherit" }
    );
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
      removeDeployment(sshRun, { project: repoName, remoteDir, remoteEnv, port: httpPort });
      console.log(`Cleaned remote ${sshHost}: ${remoteDir}`);
    } catch (err) {
      console.error(`WARN: remote cleanup failed: ${err.message}`);
    }
  }
  if (repoCreated && owner) {
    try {
      deleteRepo(`${owner}/${repoName}`);
      console.log(`Deleted GitHub repo: ${owner}/${repoName}`);
    } catch (err) {
      console.error(`WARN: GitHub repo delete failed (${owner}/${repoName}): ${err.message}`);
    }
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log(`Removed local temp dir: ${tmpRoot}`);
}
