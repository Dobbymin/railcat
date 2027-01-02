#!/usr/bin/env node
/**
 * Local E2E: scaffolds real projects into a temp dir and runs their own checks.
 * No GitHub repository, ssh, Docker or deploy. It still downloads packages (npm, crates.io, ui.shadcn.com)
 * and the Playwright browser when it is missing.
 *
 * Each project: scaffold -> lint/typecheck/test/build (JS first, a Tauri release embeds the built UI) -> layer boundary checks
 * -> run what was built: a browser opens the frontend, the server answers /api/health from a real database.
 * A desktop window needs eyes, so those projects end with NOT RUN for the window and keep their binary.
 * A failed project does not stop the others, and its directory is kept for inspection.
 *
 * Servers need an empty throwaway PostgreSQL database: E2E_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/app
 *
 * Usage: node scripts/e2e-local.mjs [--list] [--only <key>[,<key>...]]
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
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
  { key: "vite", scaffold: ["scaffold-frontend.sh", "vite", "four-layer", "."], fe: "vite", tools: JS },
  { key: "next", scaffold: ["scaffold-frontend.sh", "next", "fsd", "."], fe: "next", tools: JS },
  { key: "vite-sqlite", scaffold: ["scaffold-frontend.sh", "vite", "four-layer", ".", "sqlite"], fe: "vite", tools: JS },
  { key: "next-sqlite", scaffold: ["scaffold-frontend.sh", "next", "fsd", ".", "sqlite"], fe: "next", tools: JS },
  { key: "nest", scaffold: ["scaffold-backend.sh", "."], server: "nest", tools: [...JS, "rsync"] },
  { key: "vite-fsd-nest", scaffold: ["scaffold-monorepo.sh", "vite", "fsd", "nestjs", "."], fe: "vite", server: "nest", tools: [...JS, "rsync"] },
  { key: "vite-4l-nest", scaffold: ["scaffold-monorepo.sh", "vite", "four-layer", "nestjs", "."], fe: "vite", server: "nest", tools: [...JS, "rsync"] },
  { key: "next-fsd-nest", scaffold: ["scaffold-monorepo.sh", "next", "fsd", "nestjs", "."], fe: "next", server: "nest", tools: [...JS, "rsync"] },
  { key: "next-4l-nest", scaffold: ["scaffold-monorepo.sh", "next", "four-layer", "nestjs", "."], fe: "next", server: "nest", tools: [...JS, "rsync"] },
  { key: "rust", scaffold: ["scaffold-rust.sh", "."], tools: RUST },
  { key: "axum", scaffold: ["scaffold-axum.sh", "none", "four-layer", "."], server: "axum", tools: RUST },
  { key: "vite-axum", scaffold: ["scaffold-axum.sh", "vite", "four-layer", "."], fe: "vite", server: "axum", tools: [...JS, ...RUST] },
  { key: "next-axum", scaffold: ["scaffold-axum.sh", "next", "fsd", "."], fe: "next", server: "axum", tools: [...JS, ...RUST] },
  { key: "tauri", scaffold: ["scaffold-tauri.sh", "four-layer", "none", "."], fe: "vite", window: true, tools: [...JS, ...RUST], libs: TAURI_LIBS },
  { key: "tauri-axum", scaffold: ["scaffold-tauri.sh", "fsd", "axum", "."], fe: "vite", server: "axum", window: true, tools: [...JS, ...RUST], libs: TAURI_LIBS },
  { key: "gpui", scaffold: ["scaffold-gpui.sh", "."], window: true, tools: RUST, libs: GPUI_LIBS },
  { key: "gpui-axum", scaffold: ["scaffold-gpui.sh", ".", "axum"], server: "axum", window: true, tools: RUST, libs: GPUI_LIBS },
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
  if (projects.some((p) => p.server) && !process.env.E2E_DATABASE_URL) missing.add("E2E_DATABASE_URL (empty PostgreSQL database)");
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

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer().once("error", reject);
    // every interface, as the servers listen: a port can be free on 127.0.0.1 only
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Starts the built server and expects /api/health to answer UP, which needs its database. */
async function runServer(server, workDir, env) {
  const app = path.join(workDir, "apps", "backend");
  const [cmd, args] = server === "nest" ? ["node", ["dist/main"]] : [path.join(env.CARGO_TARGET_DIR, "release", "backend"), []];
  const port = await freePort();
  const child = spawn(cmd, args, {
    cwd: fs.existsSync(app) ? app : workDir,
    env: { ...env, PORT: String(port), DATABASE_URL: process.env.E2E_DATABASE_URL },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let ended = false;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.once("error", (err) => ((output += err.message), (ended = true)));
  child.once("exit", () => (ended = true));
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  let last = "no answer";
  try {
    for (const end = Date.now() + 30_000; Date.now() < end && !ended; await new Promise((r) => setTimeout(r, 300))) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) });
        last = `${res.status} ${await res.text()}`;
        if (res.status === 200 && JSON.parse(last.slice(4)).status === "UP") return;
      } catch (err) {
        last = err.message;
      }
    }
    throw new Error(`GET /api/health did not answer UP (${last})\n${output.slice(-4000)}`);
  } finally {
    if (child.pid && !ended) {
      child.kill();
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await closed;
      clearTimeout(timer);
    }
  }
}

async function checkPersistence(cwd, env) {
  let saved;
  for (const method of ["POST", "GET"]) {
    const port = await freePort();
    const child = spawn("bun", ["run", "start"], {
      cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, PORT: String(port), DATABASE_URL: "file:./data/restart.db" },
    });
    const closed = new Promise((resolve) => child.once("close", resolve));
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
    try {
      let response;
      for (const end = Date.now() + 30_000; Date.now() < end && child.exitCode === null; ) {
        try {
          response = await fetch(`http://127.0.0.1:${port}/api/memos`, {
            method, body: method === "POST" ? JSON.stringify({ content: "restart" }) : undefined,
            headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(5000),
          });
          break;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
      assert.equal(response?.status, method === "POST" ? 201 : 200, output.slice(-4000));
      const data = await response.json();
      if (method === "POST") {
        assert.ok(data.id);
        saved = data;
      } else {
        assert.deepEqual(data, [saved]);
      }
    } finally {
      // bun runs the migration and server in child processes.
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (err) {
        if (err.code !== "ESRCH") throw err;
      }
      await closed;
    }
  }
}

function checkPublicFiles(cwd, fe, canaries) {
  const root = path.join(cwd, fe === "vite" ? ".output/public" : ".next/static");
  const needles = [...canaries, "better-sqlite3"];
  function scan(dir) {
    const files = fs.readdirSync(dir, { recursive: true }).filter((file) => fs.statSync(path.join(dir, file)).isFile());
    const hits = [];
    for (const file of files) {
      const contents = fs.readFileSync(path.join(dir, file));
      for (const needle of needles) if (contents.includes(needle)) hits.push(file);
    }
    return { files, hits };
  }
  const { files, hits } = scan(root);
  assert.ok(files.some((file) => file.endsWith(".js")), "missing client JS");
  assert.deepEqual(hits, []);
  const probe = fs.mkdtempSync(path.join(cwd, "canary-"));
  try {
    fs.writeFileSync(path.join(probe, "probe.js"), canaries[0]);
    assert.deepEqual(scan(probe).hits, ["probe.js"]);
  } finally {
    fs.rmSync(probe, { recursive: true });
  }
}

async function verifyProject({ key, scaffold: [script, ...scaffoldArgs], fe, server, window }, workDir, env) {
  const step = async (label, fn) => {
    const start = Date.now();
    await fn();
    console.log(`[${key}] PASS ${label} (${Math.round((Date.now() - start) / 1000)}s)`);
  };
  fs.mkdirSync(workDir);
  exec("git", ["init", "-q", "-b", "main"], { cwd: workDir });
  await step("scaffold", () => exec("bash", [path.join(SCAFFOLD_DIR, script), ...scaffoldArgs], { cwd: workDir, env }));
  const sqlite = scaffoldArgs.includes("sqlite");
  if (key === "vite" || key === "next") {
    const pkg = JSON.parse(fs.readFileSync(path.join(workDir, "package.json")));
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      assert.doesNotMatch(name, /prisma|sqlite|nitro/i);
    }
  }
  if (sqlite) {
    const canaries = ["railcat_db_canary", "railcat_server_canary"];
    const buildEnv = { ...env, DATABASE_URL: `file:./data/${canaries[0]}.db`, SERVER_SECRET: canaries[1] };
    await step("server typecheck", () => {
      const file = path.join(workDir, "server/type-error.ts");
      fs.writeFileSync(file, 'export const value: number = "invalid";');
      try {
        const result = runRaw("bun", ["run", "typecheck"], { cwd: workDir, env });
        assert.notEqual(result.status, 0);
        assert.match(result.stdout + result.stderr, /type-error\.ts/);
      } finally {
        fs.unlinkSync(file);
      }
    });
    await step("JS checks", () => runJsChecks(workDir, (cmd, args, options) => {
      const opts = { ...options, env: args[1] === "build" ? buildEnv : env };
      if (args[1] === "lint") {
        const result = runRaw(cmd, args, opts);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        exec("bunx", ["--no-install", "oxlint", "--max-warnings=0"], opts);
      } else exec(cmd, args, opts);
    }));
    await step("public files", () => checkPublicFiles(workDir, fe, canaries));
    await step("restart", () => checkPersistence(workDir, env));
  } else if (fs.existsSync(path.join(workDir, "package.json"))) {
    await step("JS checks", () => runJsChecks(workDir, exec));
  }
  if (fe) await step("frontend boundary", () => assertFrontendBoundary(workDir, fe));
  if (fs.existsSync(path.join(workDir, "Cargo.toml"))) {
    for (const task of CHECKS) await step(`Rust ${task}`, () => exec("bash", ["scripts/rust.sh", task], { cwd: workDir, env }));
    await step("crates/core boundary", () => assertCoreBoundary(workDir, env));
  }
  if (fe) {
    const frontend = fs.existsSync(path.join(workDir, "apps", "frontend")) ? path.join(workDir, "apps", "frontend") : workDir;
    // CI=1: never test a server that already listens on the port
    await step("run frontend", () => {
      exec("bunx", ["--no-install", "playwright", "install", "chromium"], { cwd: frontend, env });
      exec("bun", ["run", "e2e"], { cwd: frontend, env: { ...env, CI: "1" } });
    });
  }
  if (server) await step("run server", () => runServer(server, workDir, env));
  // the next project overwrites the shared target dir
  if (window) {
    const binary = path.join(path.dirname(workDir), `desktop-${key}`);
    fs.copyFileSync(path.join(env.CARGO_TARGET_DIR, "release", "desktop"), binary);
    if (server) fs.copyFileSync(path.join(env.CARGO_TARGET_DIR, "release", "backend"), path.join(path.dirname(workDir), `backend-${key}`));
    return `NOT RUN window: open ${binary} and look at it`;
  }
  return fe || server ? "run PASS" : "nothing to run";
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
const ran = new Map();
try {
  for (const project of projects) {
    const workDir = path.join(tmpRoot, `rc-${project.key}`);
    console.log(`\n=== [${project.key}] ${project.scaffold.join(" ")} ===`);
    try {
      ran.set(project.key, await verifyProject(project, workDir, env));
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch (err) {
      failed.push(project.key);
      console.error(`[${project.key}] FAIL ${err.message}\nKept: ${workDir}`);
    }
  }
} finally {
  const keep = failed.length > 0 || projects.some((p) => p.window);
  fs.rmSync(keep ? targetDir : tmpRoot, { recursive: true, force: true });
}

console.log("\n=== SUMMARY ===");
for (const { key } of projects) console.log(`- ${key}: ${failed.includes(key) ? "FAIL" : `build PASS, ${ran.get(key)}`}`);
process.exitCode = failed.length > 0 ? 1 : 0;
