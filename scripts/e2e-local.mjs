#!/usr/bin/env node
/**
 * Local E2E: scaffolds real projects into a temp dir and runs their own checks.
 * No GitHub repository, ssh, Docker or deploy. It still downloads packages (npm, crates.io, ui.shadcn.com).
 *
 * Each project: scaffold -> lint/typecheck/test/build (JS first, a Tauri release embeds the built UI) -> layer boundary checks.
 * A failed project does not stop the others, and its directory is kept for inspection.
 *
 * Usage: node scripts/e2e-local.mjs [--list] [--only <key>[,<key>...]]
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { CHECKS, SCAFFOLD_DIR, assertFrontendBoundary, runJsChecks, runRaw } from "./e2e/common.mjs";

const JS = ["bun", "node", "npm"];
const RUST = ["cargo", "rustc", "rustup"];
// Linux only, as in ci.yml: pkg-config names of the system libraries the desktop apps link against
const TAURI_LIBS = ["webkit2gtk-4.1", "librsvg-2.0"];
const GPUI_LIBS = ["fontconfig", "wayland-client", "xkbcommon-x11", "x11-xcb"];

// scaffold: script and its arguments, run inside the empty project. fe: which frontend, for the boundary check.
const PROJECTS = [
  { key: "vite-fsd-nest", scaffold: ["scaffold-monorepo.sh", "vite", "fsd", "nestjs", "."], fe: "vite", tools: [...JS, "rsync"] },
  { key: "vite-4l-nest", scaffold: ["scaffold-monorepo.sh", "vite", "four-layer", "nestjs", "."], fe: "vite", tools: [...JS, "rsync"] },
  { key: "next-fsd-nest", scaffold: ["scaffold-monorepo.sh", "next", "fsd", "nestjs", "."], fe: "next", tools: [...JS, "rsync"] },
  { key: "next-4l-nest", scaffold: ["scaffold-monorepo.sh", "next", "four-layer", "nestjs", "."], fe: "next", tools: [...JS, "rsync"] },
  { key: "rust", scaffold: ["scaffold-rust.sh", "."], tools: RUST },
  { key: "axum", scaffold: ["scaffold-axum.sh", "none", "four-layer", "."], tools: RUST },
  { key: "vite-axum", scaffold: ["scaffold-axum.sh", "vite", "four-layer", "."], fe: "vite", tools: [...JS, ...RUST] },
  { key: "next-axum", scaffold: ["scaffold-axum.sh", "next", "fsd", "."], fe: "next", tools: [...JS, ...RUST] },
  { key: "tauri", scaffold: ["scaffold-tauri.sh", "four-layer", "none", "."], fe: "vite", tools: [...JS, ...RUST], libs: TAURI_LIBS },
  { key: "tauri-axum", scaffold: ["scaffold-tauri.sh", "fsd", "axum", "."], fe: "vite", tools: [...JS, ...RUST], libs: TAURI_LIBS },
  { key: "gpui", scaffold: ["scaffold-gpui.sh", "."], tools: RUST, libs: GPUI_LIBS },
  { key: "gpui-axum", scaffold: ["scaffold-gpui.sh", ".", "axum"], tools: RUST, libs: GPUI_LIBS },
];

/** Strict: a typo must stop here, not fall back to running every project. */
function parseOptions() {
  try {
    const { values } = parseArgs({ options: { list: { type: "boolean" }, only: { type: "string", multiple: true } } });
    if (!values.only) return { list: values.list, projects: PROJECTS };
    if (values.only.length > 1) throw new Error("--only given more than once: separate keys with commas");
    const keys = values.only[0].split(",");
    const unknown = keys.filter((key) => !PROJECTS.some((p) => p.key === key));
    if (unknown.length > 0) {
      throw new Error(`Unknown --only value "${unknown.join(",")}". Expected: ${PROJECTS.map((p) => p.key).join(", ")}`);
    }
    return { list: values.list, projects: PROJECTS.filter((p) => keys.includes(p.key)) };
  } catch (err) {
    console.error(`${err.message}\nUsage: node scripts/e2e-local.mjs [--list] [--only <key>[,<key>...]]`);
    process.exit(1);
  }
}

/** Fails before the first scaffold instead of skipping a project silently. */
function preflight(projects) {
  const missing = new Set();
  for (const { tools, libs = [] } of projects) {
    for (const tool of ["git", "bash", ...tools]) if (runRaw(tool, ["--version"]).status !== 0) missing.add(tool);
    if (process.platform !== "linux") continue;
    for (const lib of libs) if (runRaw("pkg-config", ["--exists", lib]).status !== 0) missing.add(`${lib} (pkg-config)`);
  }
  if (missing.size === 0) return;
  console.error(`Missing: ${[...missing].join(", ")}. Install them or pick projects with --only (see --list).`);
  process.exit(1);
}

/** Runs a command and throws an error that ends with its output. */
function exec(cmd, args, opts) {
  const res = runRaw(cmd, args, opts);
  if (res.status === 0) return;
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim().split("\n").slice(-60).join("\n");
  throw new Error(`${cmd} ${args.join(" ")} failed (${res.error?.message ?? `exit ${res.status ?? res.signal}`})\n${output}`);
}

/** A framework dependency in crates/core MUST fail lint. */
function assertCoreBoundary(workDir, env) {
  const files = ["crates/core/Cargo.toml", "Cargo.lock"].map((rel) => path.join(workDir, rel));
  const saved = files.map((file) => fs.readFileSync(file));
  exec("cargo", ["add", "axum", "-p", "app-core"], { cwd: workDir, env });
  const res = runRaw("bash", ["scripts/rust.sh", "lint"], { cwd: workDir, env });
  files.forEach((file, i) => fs.writeFileSync(file, saved[i]));
  assert.notEqual(res.status, 0, "crates/core boundary check MUST fail lint");
  assert.match(res.stderr, /crates\/core must not depend on/);
}

function verifyProject({ key, scaffold: [script, ...scaffoldArgs], fe }, workDir, env) {
  const step = (label, fn) => {
    const start = Date.now();
    fn();
    console.log(`[${key}] PASS ${label} (${Math.round((Date.now() - start) / 1000)}s)`);
  };
  fs.mkdirSync(workDir);
  exec("git", ["init", "-q", "-b", "main"], { cwd: workDir });
  step("scaffold", () => exec("bash", [path.join(SCAFFOLD_DIR, script), ...scaffoldArgs], { cwd: workDir, env }));
  if (fe) {
    step("JS checks", () => runJsChecks(workDir, exec));
    step("frontend boundary", () => assertFrontendBoundary(workDir, fe));
  }
  if (fs.existsSync(path.join(workDir, "Cargo.toml"))) {
    for (const task of CHECKS) step(`Rust ${task}`, () => exec("bash", ["scripts/rust.sh", task], { cwd: workDir, env }));
    step("crates/core boundary", () => assertCoreBoundary(workDir, env));
  }
}

const { list, projects } = parseOptions();
if (list) {
  for (const { key, scaffold } of projects) console.log(`${key}\t${scaffold.join(" ")}`);
  process.exit(0);
}

preflight(projects);

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-e2e-local-"));
// one target dir: the Rust projects share most dependencies
const targetDir = path.join(tmpRoot, "target");
const env = { ...process.env, CARGO_TARGET_DIR: targetDir };
const failed = [];
try {
  for (const project of projects) {
    const workDir = path.join(tmpRoot, `rc-${project.key}`);
    console.log(`\n=== [${project.key}] ${project.scaffold.join(" ")} ===`);
    try {
      verifyProject(project, workDir, env);
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch (err) {
      failed.push(project.key);
      console.error(`[${project.key}] FAIL ${err.message}\nKept: ${workDir}`);
    }
  }
} finally {
  fs.rmSync(failed.length > 0 ? targetDir : tmpRoot, { recursive: true, force: true });
}

console.log("\n=== SUMMARY ===");
for (const { key } of projects) console.log(`- ${key}: ${failed.includes(key) ? "FAIL" : "PASS"}`);
process.exitCode = failed.length > 0 ? 1 : 0;
