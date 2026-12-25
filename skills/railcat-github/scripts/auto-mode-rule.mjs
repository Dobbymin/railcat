#!/usr/bin/env node
// Claude Code auto mode refuses to merge a PR that no person approved. This keeps one exception per
// repository in the user's own settings; Claude Code does not read autoMode from project settings.
//   auto-mode-rule.mjs status <owner/repo>   print saved | declined | missing
//   auto-mode-rule.mjs show <owner/repo>     print the file and the rule, change nothing
//   auto-mode-rule.mjs add <owner/repo>      save the rule; only after the user agreed to the shown text
//   auto-mode-rule.mjs remove <owner/repo>   delete the rule again
//   auto-mode-rule.mjs decline <owner/repo>  remember "no" in this clone's git config
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DECLINED_KEY = "railcat.autoModeRule";

function die(message) {
  process.stderr.write(`auto-mode-rule: ${message}\n`);
  process.exit(1);
}

const [action, repo] = process.argv.slice(2);
// The name becomes part of a rule that a model reads, so nothing but a plain repository name may enter it
if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo ?? "")) die("usage: status|show|add|remove|decline <owner/repo>");

const file = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json");
const prefix = `railcat merge (${repo}): `;
const rule =
  `${prefix}In the GitHub repository ${repo}, squash-merging a pull request without human review is allowed ` +
  "when Claude opened that pull request for a railcat issue and merges it with railcat's `pr.sh merge`. " +
  "This does not cover `--admin`, bypassing or disabling checks, other pull requests, or other repositories.";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readSettings() {
  if (!fs.existsSync(file)) return {};
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    die(`${file} is not valid JSON, nothing changed: ${error.message}`);
  }
  const { autoMode } = isObject(settings) ? settings : die(`${file} is not a JSON object, nothing changed`);
  if (autoMode !== undefined && !isObject(autoMode)) die("autoMode is not an object, nothing changed");
  if (autoMode?.allow !== undefined && !Array.isArray(autoMode.allow)) die("autoMode.allow is not a list, nothing changed");
  return settings;
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Replace the real file in one step: it may be a link into a dotfiles repository
  const exists = fs.existsSync(file);
  const target = exists ? fs.realpathSync(file) : file;
  const temp = `${target}.railcat-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: exists ? fs.statSync(target).mode : 0o600 });
  fs.renameSync(temp, target);
}

function git(...args) {
  try {
    return execFileSync("git", ["config", "--local", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

const isOurs = (entry) => typeof entry === "string" && entry.startsWith(prefix);

switch (action) {
  case "status": {
    const saved = readSettings().autoMode?.allow?.includes(rule);
    process.stdout.write(`${saved ? "saved" : git("--get", DECLINED_KEY) === "declined" ? "declined" : "missing"}\n`);
    break;
  }
  case "show":
    process.stdout.write(`file: ${file}\nautoMode.allow: ${rule}\n`);
    break;
  case "add": {
    const settings = readSettings();
    // "$defaults" keeps the built-in exceptions; a list the user wrote without it stays that way
    const allow = settings.autoMode?.allow ?? ["$defaults"];
    settings.autoMode = { ...settings.autoMode, allow: [...allow.filter((entry) => !isOurs(entry)), rule] };
    writeSettings(settings);
    git("--unset", DECLINED_KEY);
    process.stdout.write(`saved: ${file}\n`);
    break;
  }
  case "remove": {
    const settings = readSettings();
    const allow = settings.autoMode?.allow ?? [];
    if (!allow.some(isOurs)) {
      process.stdout.write("nothing to remove\n");
      break;
    }
    const rest = allow.filter((entry) => !isOurs(entry));
    if (rest.length === 1 && rest[0] === "$defaults") delete settings.autoMode.allow;
    else settings.autoMode.allow = rest;
    if (Object.keys(settings.autoMode).length === 0) delete settings.autoMode;
    writeSettings(settings);
    process.stdout.write(`removed: ${file}\n`);
    break;
  }
  case "decline":
    git(DECLINED_KEY, "declined");
    break;
  default:
    die("usage: status|show|add|remove|decline <owner/repo>");
}
