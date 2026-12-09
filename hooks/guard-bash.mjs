import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function runGit(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function extractPayload(rawInput) {
  if (!rawInput) return { command: "", cwd: process.cwd() };
  try {
    const data = JSON.parse(rawInput);
    const toolInput = data?.tool_input && typeof data.tool_input === "object" ? data.tool_input : {};
    const command =
      toolInput.command ??
      toolInput.CommandLine ??
      data?.command ??
      data?.CommandLine ??
      "";
    const candidateCwd = data?.cwd ?? toolInput.Cwd ?? toolInput.cwd ?? "";
    const cwd =
      typeof candidateCwd === "string" && candidateCwd && fs.existsSync(candidateCwd) && fs.statSync(candidateCwd).isDirectory()
        ? candidateCwd
        : process.cwd();
    return { command: String(command), cwd };
  } catch {
    // Fall back to the raw payload (stricter) when JSON parsing fails
    return { command: String(rawInput), cwd: process.cwd() };
  }
}

function resolveGitCwd(cmd, cwd) {
  const match = cmd.match(/\bgit\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const target = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!target) return cwd;
  const resolved = path.resolve(cwd, target);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    return resolved;
  }
  return cwd;
}

export function evaluateGuard({ command, cwd = process.cwd() }) {
  const cmd = String(command ?? "");
  const has = (pattern) => pattern.test(cmd);
  const gitCwd = resolveGitCwd(cmd, cwd);

  if (has(/--no-verify|git[^;&|]* commit[^;&|]* -n( |$)/)) {
    return { blocked: true, reason: "--no-verify 금지. git hook 실패 원인을 고친 뒤 다시 커밋하세요." };
  }
  if (has(/git[^;&|]* push[^;&|]*(--force([^-]|$)| -f( |$))/)) {
    return { blocked: true, reason: "force push 금지." };
  }

  const branch = runGit(["branch", "--show-current"], gitCwd) ?? "";
  let onMain = branch === "main" || branch === "master";

  // First push (exactly 1 commit, no origin remote refs yet) is the only allowed default-branch push
  let firstPush = false;
  if (has(/git[^;&|]* push/)) {
    const revCount = runGit(["rev-list", "--count", "HEAD"], gitCwd);
    const originRefs = runGit(["for-each-ref", "refs/remotes/origin"], gitCwd);
    if (revCount === "1" && originRefs === "") {
      firstPush = true;
    }
  }

  if (!firstPush && has(/git[^;&|]* push[^;&|]*[ :+](refs\/heads\/)?(main|master)( |$)/)) {
    return { blocked: true, reason: "main 직접 push 금지. 이슈 브랜치와 PR을 사용하세요." };
  }
  if (!firstPush && onMain && has(/git[^;&|]* push/)) {
    return { blocked: true, reason: "main 브랜치에서 push 금지. /railcat:work 로 이슈 브랜치를 만드세요." };
  }

  // First commit in an empty repo is the only allowed default-branch commit
  if (runGit(["rev-parse", "--verify", "-q", "HEAD"], gitCwd) === null) {
    onMain = false;
  }
  if (onMain && has(/git[^;&|]* commit/)) {
    return { blocked: true, reason: "main 브랜치에서 commit 금지. /railcat:work 로 이슈 브랜치를 만드세요." };
  }

  if (has(/docker[^;&|]* volume prune/)) {
    return { blocked: true, reason: "docker volume prune 금지 (DB 볼륨 손실)." };
  }
  if (has(/docker[^;&|]* system prune[^;&|]*--volumes/)) {
    return { blocked: true, reason: "docker system prune --volumes 금지 (DB 볼륨 손실)." };
  }
  if (has(/docker(-| )compose[^;&|]* down[^;&|]*( -v( |$)|--volumes)/)) {
    return { blocked: true, reason: "docker compose down -v 금지 (DB 볼륨 손실)." };
  }

  return { blocked: false, reason: null };
}

function main() {
  const raw = fs.readFileSync(0, "utf8");
  const { command, cwd } = extractPayload(raw);
  const result = evaluateGuard({ command, cwd });
  if (result.blocked) {
    process.stderr.write(`railcat guard: ${result.reason}\n`);
    process.exit(2);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
