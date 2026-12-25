// Steps of the live E2E scripts: real GitHub repositories (gh) and a real deploy server (ssh).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, run, runRaw } from "./common.mjs";

export const SCAFFOLD_DEPLOY = path.join(REPO_ROOT, "skills", "railcat-deploy", "scripts", "scaffold-deploy.sh");
export const GITHUB_TPL_DIR = path.join(REPO_ROOT, "skills", "railcat-github", "templates", "github");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");

export function runGuard(command, cwd) {
  return runRaw(process.execPath, [GUARD_PATH], {
    cwd,
    input: JSON.stringify({ tool_input: { command }, cwd }),
  });
}

/** Returns a function that runs a command on `host`. */
export function createSsh(host, connectTimeout) {
  return (remoteCmd, opts = {}) =>
    run("ssh", ["-o", "BatchMode=yes", "-o", `ConnectTimeout=${connectTimeout}`, host, remoteCmd], opts);
}

export function writeRailcatConfig(workDir) {
  fs.mkdirSync(path.join(workDir, ".railcat"), { recursive: true });
  fs.writeFileSync(
    path.join(workDir, ".railcat", "config.yaml"),
    "version: 1\ndocs: { path: docs }\ngithub: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 2 }\n"
  );
}

/** `bodies`: Markdown body of each approved document. */
export function writeDocs(workDir, bodies) {
  fs.mkdirSync(path.join(workDir, "docs"), { recursive: true });
  for (const [type, related] of [
    ["idea", ""],
    ["prd", "docs/idea.md"],
    ["mvp", "docs/prd.md"],
  ]) {
    fs.writeFileSync(
      path.join(workDir, "docs", `${type}.md`),
      `---\ntype: ${type}\nstatus: approved\nversion: 1\nrelated: [${related}]\nupdated: 2026-12-06\n---\n\n${bodies[type]}\n`
    );
  }
}

export function createLabels(cwd) {
  for (const [name, color] of [
    ["feat", "1D76DB"],
    ["chore", "C5DEF5"],
    ["HIGH", "B60205"],
  ]) {
    run("gh", ["label", "create", name, "--color", color, "--force"], { cwd });
  }
}

/** Returns the issue number. */
export function createIssue(cwd, title, label, body) {
  return run("gh", ["issue", "create", "--title", title, "--label", label, "--body", body], { cwd }).split("/").pop();
}

export function issueState(cwd, number) {
  return run("gh", ["issue", "view", number, "--json", "state", "--jq", ".state"], { cwd });
}

export function linkSubIssues(cwd, parent, children) {
  const [parentId, ...childIds] = [parent, ...children].map((number) =>
    run("gh", ["issue", "view", number, "--json", "id", "--jq", ".id"], { cwd })
  );
  const query = "query=mutation($p:ID!,$c:ID!){addSubIssue(input:{issueId:$p,subIssueId:$c}){issue{number}}}";
  for (const childId of childIds) {
    run("gh", ["api", "graphql", "-f", query, "-f", `p=${parentId}`, "-f", `c=${childId}`], { cwd });
  }
}

/** Commits what is staged, pushes the branch, opens a PR and squash-merges it. Returns the PR URL. */
export function commitAndMergePr(cwd, title, body) {
  run("git", ["commit", "-m", title], { cwd });
  run("git", ["push", "-u", "origin", "HEAD"], { cwd });
  const url = run("gh", ["pr", "create", "--title", title, "--body", body], { cwd });
  run("gh", ["pr", "merge", url, "--squash", "--delete-branch"], { cwd });
  return url;
}

export function updateMain(cwd) {
  run("git", ["switch", "main"], { cwd });
  run("git", ["pull"], { cwd });
}

export function deleteRepo(fullName) {
  run("gh", ["repo", "delete", fullName, "--yes"]);
}

/** Copies the project and its production env file to the server. */
export function uploadProject(ssh, host, { workDir, remoteDir, remoteEnv, dbPassword }) {
  ssh(`rm -rf "${remoteDir}" && mkdir -p "${remoteDir}"`);
  execFileSync(
    "bash",
    [
      "-c",
      `tar --exclude=node_modules --exclude=.git -cf - -C "${workDir}" . | ssh -o BatchMode=yes "${host}" "tar -xf - -C '${remoteDir}'"`,
    ],
    { stdio: "inherit" }
  );
  const envContent = [
    "NODE_ENV=production",
    "PORT=3000",
    "POSTGRES_USER=app",
    `POSTGRES_PASSWORD=${dbPassword}`,
    "POSTGRES_DB=app",
    `DATABASE_URL=postgresql://app:${dbPassword}@db:5432/app`,
  ].join("\n");
  ssh(`install -m 600 /dev/null "${remoteEnv}" && cat <<'EOF' > "${remoteEnv}"\n${envContent}\nEOF`);
}

/** Removes the containers, network, volume, images and files of `project` from the server. */
export function removeDeployment(ssh, { project, remoteDir, remoteEnv, port }) {
  ssh(
    `if [ -f "${remoteDir}/docker-compose.prod.yml" ]; then ` +
      `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${port}" BUN_VERSION=1 docker compose -f "${remoteDir}/docker-compose.prod.yml" down --remove-orphans || true; ` +
      `fi; ` +
      `docker ps -aq --filter "name=${project}-" | xargs -r docker rm -f >/dev/null 2>&1 || true; ` +
      `docker network rm "${project}_default" >/dev/null 2>&1 || true; ` +
      `docker volume rm "${project}_pgdata" >/dev/null 2>&1 || true; ` +
      `docker rmi "${project}-frontend:latest" "${project}-frontend:previous" "${project}-backend:latest" "${project}-backend:previous" >/dev/null 2>&1 || true; ` +
      `rm -rf "${remoteDir}" "${remoteEnv}"`
  );
}
