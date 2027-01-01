#!/usr/bin/env node
// Blocks a data or infrastructure move that has no rehearsed recovery plan. It never runs the real move.
// Usage: migrate-gate.mjs rehearse <plan folder>
//        migrate-gate.mjs check <plan folder> --backup <file>
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assertTestDatabase } from "../templates/db/connect.mjs";

const RECORD = "rehearsal.json";
const TEXTS = ["from", "to", "recovery", "stop_when", "point_of_no_return"];
const COMMANDS = ["state", "backup", "migrate", "verify", "restore"];
// The whole value says "later": a table or an app may well be called todo
const PLACEHOLDER = /^(<[^>]*>|(todo|tbd|fixme)(:.*)?|미정|추후.*|없음|none|n\/a|-)$/i;

const refuse = (message) => {
  throw new Error(message);
};
const sha = (data) => createHash("sha256").update(data).digest("hex");

function readPlan(dir) {
  const file = path.join(dir, "plan.json");
  if (!fs.existsSync(file)) refuse(`no recovery plan: ${file}`);
  const plan = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!["data", "infra"].includes(plan?.kind)) refuse('kind must be "data" or "infra"');
  const missing = [
    ...TEXTS.map((key) => [key, plan[key]]),
    ...COMMANDS.map((key) => [`rehearsal.${key}`, plan.rehearsal?.[key]]),
  ].filter(([, value]) => typeof value !== "string" || !value.trim() || PLACEHOLDER.test(value.trim()));
  if (missing.length > 0) refuse(`plan.json is incomplete: ${missing.map(([key]) => key).join(", ")}`);
  return plan;
}

/** Hash of the plan and every script next to it: a change after the rehearsal makes the record invalid. */
function fingerprint(dir) {
  const files = fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && entry.name !== ".DS_Store")
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .filter((rel) => rel !== RECORD)
    .sort();
  return sha(JSON.stringify(files.map((rel) => [rel, sha(fs.readFileSync(path.join(dir, rel)))])));
}

function rehearse(dir) {
  const record = path.join(dir, RECORD);
  fs.rmSync(record, { force: true }); // a failed rehearsal must not leave an older pass
  const { rehearsal } = readPlan(dir);
  if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
  const plan = fingerprint(dir);

  const exec = (name, stdout) => {
    process.stderr.write(`rehearsal: ${name}\n`);
    const result = spawnSync("sh", ["-c", rehearsal[name]], {
      stdio: ["ignore", stdout, "inherit"],
      maxBuffer: 1024 ** 3, // shortcut: state is held in memory, print checksums instead of rows above 1 GB
    });
    if (result.error) refuse(`${name} could not run: ${result.error.message}`);
    return result;
  };
  const run = (name) => {
    const { status } = exec(name, 2);
    if (status !== 0) refuse(`${name} failed (exit ${status})`);
  };
  const state = () => {
    const { status, stdout } = exec("state", "pipe");
    if (status !== 0) refuse(`state failed (exit ${status})`);
    if (!stdout.toString().trim()) refuse("state printed nothing");
    return sha(stdout);
  };

  const before = state();
  if (exec("verify", 2).status === 0) refuse("verify passes before the move, so it does not check the move");
  run("backup");
  run("migrate");
  run("verify");
  if (state() === before) refuse("the move did not change state, so the restore would prove nothing");
  run("restore");
  if (state() !== before) refuse("restore did not bring back the original state");
  if (fingerprint(dir) !== plan) refuse("a command changed the plan folder: write backups and output elsewhere");

  // Hashes only: the state itself may hold real data
  fs.writeFileSync(record, `${JSON.stringify({ plan, state: before, at: new Date().toISOString() }, null, 2)}\n`);
  return `rehearsed: ${record}`;
}

function check(dir, backup) {
  readPlan(dir);
  const file = path.join(dir, RECORD);
  if (!fs.existsSync(file)) refuse(`recovery was not rehearsed: run rehearse ${dir}`);
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  if (record?.plan !== fingerprint(dir)) refuse("the plan changed after the rehearsal: rehearse again");
  const stat = fs.statSync(backup, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size === 0) refuse(`no backup of this environment: ${backup}`);
  if (!(stat.mtimeMs >= Date.parse(record.at))) refuse(`backup is older than the rehearsal: ${backup}`);
  return "recovery plan rehearsed, backup present. This is not an approval of the move.";
}

try {
  const [command, dir, flag, backup, ...rest] = process.argv.slice(2);
  let message;
  if (command === "rehearse" && dir && flag === undefined) message = rehearse(dir);
  else if (command === "check" && dir && flag === "--backup" && backup && rest.length === 0) message = check(dir, backup);
  else refuse("usage: migrate-gate.mjs rehearse <plan folder> | check <plan folder> --backup <file>");
  process.stdout.write(`migrate-gate: OK ${message}\n`);
} catch (err) {
  process.stderr.write(`migrate-gate: BLOCKED ${err.message}\n`);
  process.exit(1);
}
