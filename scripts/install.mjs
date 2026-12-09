#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");
export const SKILLS_ROOT = path.join(REPO_ROOT, "skills");
export const PLUGIN_NAME = "railcat";
export const VERSION = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")).version;
export const MANIFEST_FILE = ".railcat-install-manifest";
export const MARKER_FILE = ".railcat-script-managed";

const TARGET_DIRS = {
  agents: ".agents/skills",
  hermes: ".hermes/skills",
  claude: ".claude/skills",
  codex: ".codex/skills",
  cursor: ".cursor/skills",
};

export function listSkills() {
  return fs
    .readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(SKILLS_ROOT, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort();
}

export function resolveDestDir({ target = "agents", scope = null, dest = null, cwd = process.cwd(), home = os.homedir() }) {
  if (dest) return path.resolve(cwd, dest);
  if (!Object.hasOwn(TARGET_DIRS, target)) {
    throw new Error(`Unknown --target "${target}". Expected one of: ${Object.keys(TARGET_DIRS).join(", ")}`);
  }
  const effectiveScope = scope ?? (target === "hermes" ? "global" : "project");
  if (effectiveScope !== "project" && effectiveScope !== "global") {
    throw new Error(`Unknown --scope "${effectiveScope}". Expected "project" or "global".`);
  }
  const base = effectiveScope === "global" ? home : cwd;
  return path.join(base, TARGET_DIRS[target]);
}

export function parseArgs(argv) {
  const opts = {
    target: "agents",
    scope: null,
    dest: null,
    copy: false,
    dryRun: false,
    uninstall: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--target" && argv[i + 1]) opts.target = argv[++i];
    else if (arg === "--scope" && argv[i + 1]) opts.scope = argv[++i];
    else if (arg === "--dest" && argv[i + 1]) opts.dest = argv[++i];
    else if (arg === "--copy") opts.copy = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--uninstall") opts.uninstall = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  return opts;
}

function isRailcatSymlink(destPath, skillName) {
  try {
    const stat = fs.lstatSync(destPath);
    if (!stat.isSymbolicLink()) return false;
    const rawTarget = fs.readlinkSync(destPath);
    const resolved = path.resolve(path.dirname(destPath), rawTarget);
    const expected = path.resolve(SKILLS_ROOT, skillName);
    return resolved === expected;
  } catch {
    return false;
  }
}

function isRailcatManagedCopy(destPath, skillName) {
  try {
    const stat = fs.lstatSync(destPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    const markerPath = path.join(destPath, MARKER_FILE);
    if (!fs.existsSync(markerPath)) return false;
    const content = fs.readFileSync(markerPath, "utf8");
    return content.includes(`plugin=${PLUGIN_NAME}`) && content.includes(`skill=${skillName}`);
  } catch {
    return false;
  }
}

function pathExistsOrSymlink(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function assertOwnedOrAbsent(destDir, skills) {
  const conflicts = [];
  for (const skill of skills) {
    const targetPath = path.join(destDir, skill);
    if (!pathExistsOrSymlink(targetPath)) continue;
    if (!isRailcatSymlink(targetPath, skill) && !isRailcatManagedCopy(targetPath, skill)) {
      conflicts.push(targetPath);
    }
  }
  if (conflicts.length > 0) {
    throw new Error(
      `Ownership check failed — refusing to overwrite or delete unmanaged path(s):\n  - ${conflicts.join("\n  - ")}`,
    );
  }
}

export function runInstaller(rawOpts) {
  const skills = listSkills();
  const destDir = resolveDestDir(rawOpts);
  const actions = [];

  if (rawOpts.uninstall) {
    assertOwnedOrAbsent(destDir, skills);
    for (const skill of skills) {
      const targetPath = path.join(destDir, skill);
      if (!pathExistsOrSymlink(targetPath)) continue;
      actions.push(`remove ${targetPath}`);
      if (!rawOpts.dryRun) {
        fs.rmSync(targetPath, { recursive: true, force: true });
      }
    }
    const manifestPath = path.join(destDir, MANIFEST_FILE);
    if (fs.existsSync(manifestPath)) {
      actions.push(`remove ${manifestPath}`);
      if (!rawOpts.dryRun) fs.rmSync(manifestPath, { force: true });
    }
    return { destDir, skills, actions };
  }

  assertOwnedOrAbsent(destDir, skills);
  if (!rawOpts.dryRun) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  for (const skill of skills) {
    const srcPath = path.join(SKILLS_ROOT, skill);
    const targetPath = path.join(destDir, skill);
    const modeLabel = rawOpts.copy ? "copy" : "symlink";
    actions.push(`${modeLabel} ${skill} -> ${targetPath}`);

    if (rawOpts.dryRun) continue;

    if (pathExistsOrSymlink(targetPath)) {
      fs.rmSync(targetPath, { recursive: true, force: true });
    }

    if (rawOpts.copy) {
      fs.cpSync(srcPath, targetPath, { recursive: true });
      const marker = `plugin=${PLUGIN_NAME}\nversion=${VERSION}\nskill=${skill}\n`;
      fs.writeFileSync(path.join(targetPath, MARKER_FILE), marker, "utf8");
    } else {
      fs.symlinkSync(srcPath, targetPath, "dir");
    }
  }

  if (!rawOpts.dryRun) {
    const manifestPath = path.join(destDir, MANIFEST_FILE);
    if (rawOpts.copy) {
      fs.rmSync(manifestPath, { force: true });
    } else {
      const manifest = {
        plugin: PLUGIN_NAME,
        version: VERSION,
        mode: "symlink",
        skills,
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    }
  }

  return { destDir, skills, actions };
}

function printHelp() {
  process.stdout.write(`Usage: node scripts/install.mjs [options]

Options:
  --target <agents|hermes|claude|codex|cursor>  Target runtime (default: agents)
  --scope <project|global>                      Install scope (default: project; global for hermes)
  --dest <path>                                 Custom destination skills directory
  --copy                                        Copy skills instead of symlinking
  --dry-run                                     Print planned actions without writing
  --uninstall                                   Remove railcat-managed skills
  -h, --help                                    Show this help
`);
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      return;
    }
    const result = runInstaller(opts);
    const prefix = opts.dryRun ? "[dry-run] " : "";
    process.stdout.write(`${prefix}railcat ${opts.uninstall ? "uninstall" : "install"} (${result.destDir}):\n`);
    for (const action of result.actions) {
      process.stdout.write(`  - ${action}\n`);
    }
    if (result.actions.length === 0) {
      process.stdout.write("  (no managed skills found)\n");
    }
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
