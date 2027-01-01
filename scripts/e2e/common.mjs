// Shared by the live E2E scripts and the offline one. Nothing here talks to GitHub or a server.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SCAFFOLD_DIR = path.join(REPO_ROOT, "skills", "railcat-scaffold", "scripts");
export const SCAFFOLD_MONO = path.join(SCAFFOLD_DIR, "scaffold-monorepo.sh");
export const CHECKS = ["lint", "typecheck", "test", "build"];

/** Value after `flag` in argv, or `fallback` when the flag is absent. */
export function argValue(flag, fallback = null) {
  const args = process.argv.slice(2);
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : fallback;
}

/** Runs a command, throws on a non-zero exit, returns trimmed stdout. */
export function run(cmd, cmdArgs, opts = {}) {
  const out = execFileSync(cmd, cmdArgs, {
    encoding: "utf8",
    stdio: opts.stdio ?? ["ignore", "pipe", "pipe"],
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  return (out ?? "").trim();
}

/** Runs a command and returns the spawn result without throwing. */
export function runRaw(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    cwd: opts.cwd,
    input: opts.input,
    env: opts.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Root package.json scripts of a scaffolded project. `exec` must throw on a non-zero exit. */
export function runJsChecks(workDir, exec = run) {
  for (const task of CHECKS) exec("bun", ["run", task], { cwd: workDir });
}

/** An import from shared into the page layer MUST fail oxlint. */
export function assertFrontendBoundary(workDir, fe) {
  const app = path.join(workDir, "apps", "frontend");
  const frontend = fs.existsSync(app) ? app : workDir; // a single-app repo has no apps/
  const file = path.join(frontend, "src", "shared", "lib", "__boundary-check.ts");
  fs.writeFileSync(file, `export { HomePage } from "@/${fe === "next" ? "views" : "pages"}/home";\n`);
  const res = runRaw("bun", ["run", "lint"], { cwd: frontend });
  fs.rmSync(file, { force: true });
  assert.notEqual(res.status, 0, "Frontend boundary check MUST fail oxlint");
  assert.match(res.stdout + res.stderr, /no-restricted-imports/);
}
