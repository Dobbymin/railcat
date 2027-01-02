#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check as checkGenerated } from "./generate.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

function fail(msg) {
  errors.push(msg);
}

function readJson(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(full)) {
    fail(`Missing required JSON file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (err) {
    fail(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

// 1. Manifest version consistency
const pkg = readJson("package.json");
const expectedVersion = pkg?.version;
if (!expectedVersion) {
  fail("package.json is missing version");
}

const versionedManifests = [
  ".claude-plugin/plugin.json",
  ".antigravity-plugin/plugin.json",
  ".codex-plugin/plugin.json",
  ".cursor-plugin/plugin.json",
  "gemini-extension.json",
];

for (const rel of versionedManifests) {
  const data = readJson(rel);
  if (data && data.version !== expectedVersion) {
    fail(`${rel} version (${data.version}) !== package.json (${expectedVersion})`);
  }
}

const claudeMkt = readJson(".claude-plugin/marketplace.json");
if (claudeMkt) {
  if (claudeMkt.metadata?.version !== expectedVersion) {
    fail(`.claude-plugin/marketplace.json metadata.version !== ${expectedVersion}`);
  }
  if (claudeMkt.plugins?.[0]?.version !== expectedVersion) {
    fail(`.claude-plugin/marketplace.json plugins[0].version !== ${expectedVersion}`);
  }
}

const codexMkt = readJson(".agents/plugins/marketplace.json");
if (codexMkt && !Array.isArray(codexMkt.plugins)) {
  fail(".agents/plugins/marketplace.json is missing plugins array");
}

// 2. Root templates/ must not exist (self-contained skills)
if (fs.existsSync(path.join(REPO_ROOT, "templates"))) {
  fail("Root templates/ directory must not exist; templates belong inside skills/railcat-*/templates/");
}

// 3. Skills validation
const expectedSkills = ["railcat", "railcat-docs", "railcat-github", "railcat-scaffold", "railcat-migrate", "railcat-deploy", "railcat-observability", "railcat-accounts"];
for (const skill of expectedSkills) {
  const skillMdPath = path.join(REPO_ROOT, "skills", skill, "SKILL.md");
  if (!fs.existsSync(skillMdPath)) {
    fail(`Missing skill: skills/${skill}/SKILL.md`);
    continue;
  }
  const content = fs.readFileSync(skillMdPath, "utf8");
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
  if (!fmMatch) {
    fail(`skills/${skill}/SKILL.md missing YAML frontmatter`);
  } else {
    const fm = fmMatch[1];
    if (!/^name:\s*\S+/m.test(fm)) fail(`skills/${skill}/SKILL.md frontmatter missing name`);
    if (!/^description:\s*\S+/m.test(fm)) fail(`skills/${skill}/SKILL.md frontmatter missing description`);
  }
  if (content.includes("../../templates/")) {
    fail(`skills/${skill}/SKILL.md contains stale ../../templates/ reference`);
  }
}

// 4. Shell scripts under skills/
const scriptFiles = [
  "skills/railcat-accounts/scripts/env-check.mjs",
  "skills/railcat-scaffold/scripts/scaffold-frontend.sh",
  "skills/railcat-scaffold/scripts/scaffold-backend.sh",
  "skills/railcat-scaffold/scripts/scaffold-monorepo.sh",
  "skills/railcat-scaffold/scripts/scaffold-rust.sh",
  "skills/railcat-scaffold/scripts/scaffold-axum.sh",
  "skills/railcat-scaffold/scripts/scaffold-tauri.sh",
  "skills/railcat-scaffold/scripts/scaffold-gpui.sh",
  "skills/railcat-scaffold/scripts/fetch-design.sh",
  "skills/railcat-scaffold/scripts/check-contrast.mjs",
  "skills/railcat-migrate/scripts/migrate-check.sh",
  "skills/railcat-migrate/scripts/migrate-gate.mjs",
  "skills/railcat-docs/scripts/docs-path.sh",
  "skills/railcat-github/scripts/pr.sh",
  "skills/railcat-github/scripts/review.sh",
  "skills/railcat-github/scripts/on-merge.mjs",
  "skills/railcat/templates/project/.claude/skills/verify/verify.sh",
  "skills/railcat-deploy/scripts/scaffold-deploy.sh",
  "skills/railcat-deploy/scripts/failed-run.sh",
  "skills/railcat-deploy/scripts/scaffold-desktop-release.sh",
  "skills/railcat-observability/scripts/scaffold-logs.sh",
  "skills/railcat-observability/scripts/incident-owner.sh",
  "skills/railcat-observability/templates/deploy/logs.sh",
  "skills/railcat-observability/templates/deploy/logs-server.sh",
];

for (const rel of scriptFiles) {
  const full = path.join(REPO_ROOT, rel);
  if (!fs.existsSync(full)) {
    fail(`Missing script: ${rel}`);
    continue;
  }
  const content = fs.readFileSync(full, "utf8");
  if (content.includes("../../../templates")) {
    fail(`${rel} contains stale ../../../templates reference`);
  }
  const mode = fs.statSync(full).mode;
  if ((mode & 0o111) === 0) {
    fail(`${rel} is not executable`);
  }
}

// Sourced by the scaffold scripts, so it needs no executable bit
const scaffoldLib = "skills/railcat-scaffold/scripts/lib.sh";
if (!fs.existsSync(path.join(REPO_ROOT, scaffoldLib))) {
  fail(`Missing script: ${scaffoldLib}`);
}

// 5. Hooks validation
const claudeHooks = readJson("hooks/hooks.json");
if (claudeHooks) {
  const raw = JSON.stringify(claudeHooks);
  if (!raw.includes("session-start.mjs") || !raw.includes("guard-bash.mjs")) {
    fail("hooks/hooks.json must reference session-start.mjs and guard-bash.mjs");
  }
}

const agyHooks = readJson("hooks.json");
if (agyHooks) {
  const raw = JSON.stringify(agyHooks);
  if (!raw.includes("./hooks/session-start.mjs") || !raw.includes("./hooks/guard-bash.mjs")) {
    fail("hooks.json must reference ./hooks/session-start.mjs and ./hooks/guard-bash.mjs");
  }
}

for (const hookFile of ["hooks/guard-bash.mjs", "hooks/shell-parse.mjs", "hooks/session-start.mjs"]) {
  if (!fs.existsSync(path.join(REPO_ROOT, hookFile))) {
    fail(`Missing hook script: ${hookFile}`);
  }
}

// 6. Generated entry points and index match their Markdown originals
try {
  for (const line of checkGenerated(REPO_ROOT)) fail(`Generated file drift (run node scripts/generate.mjs): ${line}`);
} catch (err) {
  fail(`Generation failed:\n${err.message}`);
}

if (errors.length > 0) {
  process.stderr.write(`validate failed (${errors.length}):\n`);
  for (const err of errors) process.stderr.write(`  - ${err}\n`);
  process.exit(1);
}

process.stdout.write(`validate: OK (version ${expectedVersion}, ${expectedSkills.length} skills, 5 platform manifests)\n`);
