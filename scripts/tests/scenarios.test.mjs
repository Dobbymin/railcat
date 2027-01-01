import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MANIFEST_FILE, MARKER_FILE, resolveDestDir, runInstaller } from "../install.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");
const SCAFFOLD_DIR = path.join(REPO_ROOT, "skills", "railcat-scaffold");
const DEPLOY_DIR = path.join(REPO_ROOT, "skills", "railcat-deploy");
const GITHUB_DIR = path.join(REPO_ROOT, "skills", "railcat-github");

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function runGuard(payload, cwd) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [GUARD_PATH], { input, cwd, encoding: "utf8" });
}

function makeFakeMonorepo(feType = "vite", name = "demo-app", packageManager = "bun@1.4.5") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-mono-"));
  fs.mkdirSync(path.join(dir, "apps", "frontend"), { recursive: true });
  fs.mkdirSync(path.join(dir, "apps", "backend"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, private: true, packageManager }, null, 2));
  fs.writeFileSync(path.join(dir, "turbo.json"), "{}");
  if (feType === "next") {
    fs.writeFileSync(path.join(dir, "apps", "frontend", "next.config.ts"), "export default {};\n");
  }
  return dir;
}

describe("S1/S2: Scaffold preconditions & Brownfield guard", () => {
  it("rejects non-empty brownfield directories in all scaffold scripts", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-brown-"));
    try {
      fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "src", "index.ts"), "console.log('existing');\n");

      const feRes = spawnSync("bash", [path.join(SCAFFOLD_DIR, "scripts", "scaffold-frontend.sh"), "vite", "four-layer", tmp], {
        encoding: "utf8",
      });
      assert.notEqual(feRes.status, 0);
      assert.match(feRes.stderr, /target is not empty/);

      const beRes = spawnSync("bash", [path.join(SCAFFOLD_DIR, "scripts", "scaffold-backend.sh"), tmp], {
        encoding: "utf8",
      });
      assert.notEqual(beRes.status, 0);
      assert.match(beRes.stderr, /target is not empty/);

      const monoRes = spawnSync(
        "bash",
        [path.join(SCAFFOLD_DIR, "scripts", "scaffold-monorepo.sh"), "vite", "four-layer", "nestjs", tmp],
        { encoding: "utf8" }
      );
      assert.notEqual(monoRes.status, 0);
      assert.match(monoRes.stderr, /target is not empty/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("scaffolds a Cargo workspace whose lint rejects a framework in crates/core", (t) => {
    if (spawnSync("cargo", ["clippy", "--version"]).status !== 0) return t.skip("cargo clippy not installed");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-rust-"));
    // the pinned toolchain equals the active one; reuse it instead of downloading a copy
    const active = spawnSync("rustup", ["show", "active-toolchain"], { encoding: "utf8" }).stdout?.split(" ")[0];
    const env = { ...process.env, ...(active ? { RUSTUP_TOOLCHAIN: active } : {}) };
    const bash = (...args) => spawnSync("bash", args, { cwd: tmp, encoding: "utf8", env });
    const script = path.join(SCAFFOLD_DIR, "scripts", "scaffold-rust.sh");
    try {
      const res = bash(script, tmp);
      assert.equal(res.status, 0, res.stderr);
      const lint = bash("scripts/rust.sh", "lint");
      assert.equal(lint.status, 0, lint.stderr);

      // local stub crates: no network needed
      const crate = (name, extra = "") => {
        fs.mkdirSync(path.join(tmp, "crates", name, "src"), { recursive: true });
        fs.writeFileSync(path.join(tmp, "crates", name, "Cargo.toml"), `[package]\nname = "${name}"\nedition = "2024"\n${extra}`);
        fs.writeFileSync(path.join(tmp, "crates", name, "src", "lib.rs"), "//! stub\n");
      };
      const coreToml = path.join(tmp, "crates", "core", "Cargo.toml");
      const coreOriginal = fs.readFileSync(coreToml, "utf8");
      const lintWithCoreDeps = (deps) => {
        fs.writeFileSync(coreToml, coreOriginal + deps);
        assert.equal(spawnSync("cargo", ["generate-lockfile", "--offline"], { cwd: tmp, env }).status, 0);
        return bash("scripts/rust.sh", "lint");
      };
      crate("axum");
      crate("axum-example");
      crate("middle", '\n[dependencies]\naxum = { path = "../axum" }\n');

      const samePrefix = lintWithCoreDeps('\n[dependencies]\naxum-example = { path = "../axum-example" }\n');
      assert.equal(samePrefix.status, 0, samePrefix.stderr);
      const direct = lintWithCoreDeps('\n[dependencies]\naxum = { path = "../axum" }\n');
      assert.notEqual(direct.status, 0);
      assert.match(direct.stderr, /crates\/core must not depend on/);
      const optional = lintWithCoreDeps(
        '\n[features]\nweb = ["dep:middle"]\n\n[dependencies]\nmiddle = { path = "../middle", optional = true }\n'
      );
      assert.notEqual(optional.status, 0, "optional transitive dependency must fail");
      assert.match(optional.stderr, /crates\/core must not depend on/);
      assert.notEqual(bash(script, tmp).status, 0, "must reject a non-empty directory");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps an existing docs/conventions/rust.md and writes nothing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-rustdoc-"));
    try {
      const doc = path.join(tmp, "docs", "conventions", "rust.md");
      fs.mkdirSync(path.dirname(doc), { recursive: true });
      fs.writeFileSync(doc, "mine\n");
      const res = spawnSync("bash", [path.join(SCAFFOLD_DIR, "scripts", "scaffold-rust.sh"), tmp], { encoding: "utf8" });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /already exists/);
      assert.equal(fs.readFileSync(doc, "utf8"), "mine\n");
      assert.deepEqual(fs.readdirSync(tmp), ["docs"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses to write docs/conventions/rust.md through a symlink", () => {
    for (const link of ["docs", "docs/conventions", "docs/conventions/rust.md"]) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-rustlink-"));
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-outside-"));
      try {
        fs.mkdirSync(path.dirname(path.join(tmp, link)), { recursive: true });
        // the last case dangles: its target does not exist
        fs.symlinkSync(link.endsWith(".md") ? path.join(outside, "rust.md") : outside, path.join(tmp, link));
        const res = spawnSync("bash", [path.join(SCAFFOLD_DIR, "scripts", "scaffold-rust.sh"), tmp], { encoding: "utf8" });
        assert.notEqual(res.status, 0, link);
        assert.match(res.stderr, /symlink/);
        assert.deepEqual(fs.readdirSync(outside), [], link);
        assert.equal(fs.existsSync(path.join(tmp, "Cargo.toml")), false, link);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }
  });

  it("refuses to write AGENTS.md, .gitignore or CLAUDE.md through a symlink", () => {
    for (const [name, content] of [["AGENTS.md", "mine\n"], [".gitignore", "mine\n"], ["CLAUDE.md", null]]) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-agentlink-"));
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-outside-"));
      try {
        const file = path.join(outside, name);
        // CLAUDE.md is only written when the link dangles
        if (content) fs.writeFileSync(file, content);
        fs.symlinkSync(file, path.join(tmp, name));
        const res = spawnSync("bash", [path.join(SCAFFOLD_DIR, "scripts", "scaffold-rust.sh"), tmp], { encoding: "utf8" });
        assert.notEqual(res.status, 0, name);
        assert.match(res.stderr, /symlink/);
        assert.equal(content ? fs.readFileSync(file, "utf8") : fs.existsSync(file), content ?? false, name);
        assert.equal(fs.existsSync(path.join(tmp, "crates")), false, name);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }
  });

  it("runs the Rust checks in CI whenever Cargo.toml exists", () => {
    const yml = fs.readFileSync(path.join(REPO_ROOT, "skills/railcat-github/templates/github/workflows/ci.yml"), "utf8");
    const cond = yml.match(/- if: (.+)\n\s+run: bash scripts\/rust\.sh \$\{\{ matrix\.task \}\}/)[1];
    const runs = (rust, js, task) =>
      new Function("steps", "matrix", `return ${cond}`)({ app: { outputs: { rust, js } } }, { task });
    for (const task of ["lint", "typecheck", "test", "build"]) {
      assert.equal(runs("true", "true", task), true, `mixed repo must run Rust ${task}`);
      assert.equal(runs("true", undefined, task), true);
      assert.equal(runs(undefined, "true", task), false);
    }
    assert.equal(runs("true", "true", "e2e"), false);
    assert.equal(runs("true", undefined, "e2e"), true, "Rust-only e2e must fail in rust.sh, not pass empty");
  });

  it("provides valid brownfield AGENTS.railcat.md and conventions templates", () => {
    const feAgents = path.join(SCAFFOLD_DIR, "templates/frontend/agents/AGENTS.railcat.md");
    const beAgents = path.join(SCAFFOLD_DIR, "templates/backend/nest/agents/AGENTS.railcat.md");
    const feConvArch = path.join(SCAFFOLD_DIR, "templates/frontend/agents/docs/conventions/architecture.md");
    const feConvNaming = path.join(SCAFFOLD_DIR, "templates/frontend/agents/docs/conventions/naming.md");
    const beConvNest = path.join(SCAFFOLD_DIR, "templates/backend/nest/agents/docs/conventions/nestjs.md");

    for (const p of [feAgents, beAgents, feConvArch, feConvNaming, beConvNest]) {
      assert.equal(fs.existsSync(p), true, `Missing brownfield template: ${p}`);
      assert.ok(fs.readFileSync(p, "utf8").trim().length > 0, `Empty template: ${p}`);
    }
  });
});

describe("S1/S2: Deploy scaffold combinations", () => {
  for (const feType of ["vite", "next"]) {
    for (const trigger of ["on-merge", "manual"]) {
      it(`scaffolds ${feType} + ${trigger} with zero leftover placeholders and valid bash`, () => {
        const dir = makeFakeMonorepo(feType, "my-sample-app");
        try {
          const script = path.join(DEPLOY_DIR, "scripts", "scaffold-deploy.sh");
          const res = spawnSync("bash", [script, trigger, dir], { encoding: "utf8" });
          assert.equal(res.status, 0, `scaffold-deploy failed: ${res.stderr}`);
          assert.match(res.stdout, new RegExp(`frontend=${feType}, trigger=${trigger}`));

          const expectedFiles = [
            "apps/backend/Dockerfile",
            "apps/frontend/Dockerfile",
            "docker-compose.prod.yml",
            "nginx/templates/default.conf.template",
            "deploy/deploy.sh",
            ".github/workflows/deploy.yml",
            ".dockerignore",
            ".env.prod.example",
          ];
          if (feType === "vite") {
            expectedFiles.push("apps/frontend/nginx.spa.conf");
          } else {
            assert.equal(fs.existsSync(path.join(dir, "apps/frontend/nginx.spa.conf")), false);
          }

          for (const rel of expectedFiles) {
            const full = path.join(dir, rel);
            assert.equal(fs.existsSync(full), true, `Missing generated deploy file: ${rel}`);
          }

          const deploySh = fs.readFileSync(path.join(dir, "deploy/deploy.sh"), "utf8");
          assert.match(deploySh, /project=my-sample-app/);
          assert.doesNotMatch(deploySh, /\bPROJECT\b/);

          const compose = fs.readFileSync(path.join(dir, "docker-compose.prod.yml"), "utf8");
          assert.doesNotMatch(compose, /FRONTEND_PORT_VALUE/);
          assert.match(compose, feType === "vite" ? /80/ : /3000/);

          const workflow = fs.readFileSync(path.join(dir, ".github/workflows/deploy.yml"), "utf8");
          assert.match(workflow, /workflow_dispatch:/);
          if (trigger === "manual") {
            assert.doesNotMatch(workflow, /^\s*push:/m);
          } else {
            assert.match(workflow, /^\s*push:/m);
          }

          const bashCheck = spawnSync("bash", ["-n", path.join(dir, "deploy/deploy.sh")], { encoding: "utf8" });
          assert.equal(bashCheck.status, 0, `bash -n failed: ${bashCheck.stderr}`);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  }

  it("rejects a monorepo that does not use bun without writing files", () => {
    const dir = makeFakeMonorepo("vite", "pnpm-app", "pnpm@11.0.0");
    try {
      const script = path.join(DEPLOY_DIR, "scripts", "scaffold-deploy.sh");
      const res = spawnSync("bash", [script, "on-merge", dir], { encoding: "utf8" });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /packageManager/);
      assert.equal(fs.existsSync(path.join(dir, "docker-compose.prod.yml")), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects non-monorepo or invalid trigger", () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-nomono-"));
    try {
      const script = path.join(DEPLOY_DIR, "scripts", "scaffold-deploy.sh");
      const badTrigger = spawnSync("bash", [script, "invalid", emptyDir], { encoding: "utf8" });
      assert.notEqual(badTrigger.status, 0);

      const nonMono = spawnSync("bash", [script, "on-merge", emptyDir], { encoding: "utf8" });
      assert.notEqual(nonMono.status, 0);
      assert.match(nonMono.stderr, /Tier 1 deploy needs a railcat monorepo/);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});

describe("S3: Parallel worktrees, master branch guard & recovery", () => {
  it("isolates parallel worktrees while guarding main/master and cleaning up only merged worktrees", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-wt-"));
    const wtRoot = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-wt-dir-"));
    const wt1 = path.join(wtRoot, "wt-1");
    const wt2 = path.join(wtRoot, "wt-2");
    try {
      git(["init", "-q", "-b", "master"], repo);
      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], repo);
      git(["update-ref", "refs/remotes/origin/master", "HEAD"], repo);

      // master branch is guarded
      assert.equal(runGuard({ tool_input: { command: "git commit -m 'bad'" }, cwd: repo }, repo).status, 2);
      assert.equal(runGuard({ tool_input: { command: "git push origin master" }, cwd: repo }, repo).status, 2);

      // Parallel worktrees
      git(["worktree", "add", "-q", "-b", "feat/1-alpha", wt1], repo);
      git(["worktree", "add", "-q", "-b", "feat/2-beta", wt2], repo);

      assert.equal(runGuard({ tool_input: { command: "git commit -m 'feat: alpha (#1)'" }, cwd: wt1 }, repo).status, 0);
      assert.equal(runGuard({ tool_input: { command: "git commit -m 'feat: beta (#2)'" }, cwd: wt2 }, repo).status, 0);
      assert.equal(runGuard({ tool_input: { command: `git -C "${repo}" commit -m x` }, cwd: wt1 }, wt1).status, 2);

      // Recovery: wt1 merged & cleaned, wt2 failed & preserved
      git(["worktree", "remove", wt1], repo);
      git(["branch", "-D", "feat/1-alpha"], repo);
      assert.equal(fs.existsSync(wt1), false);
      assert.equal(fs.existsSync(wt2), true);

      // Cleanup remaining worktree
      git(["worktree", "remove", "-f", wt2], repo);
    } finally {
      fs.rmSync(wtRoot, { recursive: true, force: true });
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("S4: Multi-runtime installer & command/template consistency", () => {
  it("installs and uninstalls across all supported target runtimes", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-scen-inst-"));
    const home = path.join(tmp, "home");
    const proj = path.join(tmp, "proj");
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(proj, { recursive: true });
    try {
      for (const target of ["agents", "hermes", "claude", "codex", "cursor"]) {
        const dest = resolveDestDir({ target, cwd: proj, home });
        runInstaller({ dest, copy: target === "codex" });
        if (target === "codex") {
          assert.equal(fs.existsSync(path.join(dest, "railcat", MARKER_FILE)), true);
        } else {
          assert.equal(fs.existsSync(path.join(dest, MANIFEST_FILE)), true);
        }
        runInstaller({ dest, uninstall: true });
        assert.equal(fs.existsSync(path.join(dest, "railcat")), false);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("maps every command file cleanly and provides complete GitHub templates", () => {
    const commandsDir = path.join(REPO_ROOT, "commands");
    const cmdFiles = fs.readdirSync(commandsDir).filter((f) => f.endsWith(".md"));
    assert.deepEqual(cmdFiles.sort(), [
      "deploy.md",
      "feature.md",
      "fix.md",
      "idea.md",
      "init.md",
      "interrogate.md",
      "investigate.md",
      "issues.md",
      "migrate.md",
      "mvp.md",
      "optimize.md",
      "pr.md",
      "prd.md",
      "refactor.md",
      "retro.md",
      "review.md",
      "scaffold.md",
      "test.md",
      "verify.md",
      "work.md",
    ]);

    const templates = [
      "ISSUE_TEMPLATE/feature.md",
      "ISSUE_TEMPLATE/bug.md",
      "ISSUE_TEMPLATE/chore.md",
      "pull_request_template.md",
      "workflows/ci.yml",
    ];
    for (const rel of templates) {
      const full = path.join(GITHUB_DIR, "templates", "github", rel);
      assert.equal(fs.existsSync(full), true, `Missing GitHub template: ${rel}`);
    }

    const prTpl = fs.readFileSync(path.join(GITHUB_DIR, "templates/github/pull_request_template.md"), "utf8");
    assert.match(prTpl, /Closes #/);
    assert.match(prTpl, /## 검증/);
  });
});
