import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The skill description alone does not make a model load the router for a plain code question.
const ROUTING = `railcat routing: when the user asks how or why code works, or to add a feature, fix a bug, refactor or optimize, load the \`railcat\` skill before any other tool, however small the task, and follow its Routing section. When a /railcat:<id> command already named the playbook, load the skill for its Playbook rules.\n`;

export function readRailcatConfig(projectDir = process.cwd()) {
  const cfgPath = path.join(projectDir, ".railcat", "config.yaml");
  if (!fs.existsSync(cfgPath)) return null;
  return fs.readFileSync(cfgPath, "utf8");
}

function main() {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const content = readRailcatConfig(projectDir);
  if (!content) return;
  process.stdout.write(`railcat config (.railcat/config.yaml):\n${content}`);
  if (!content.endsWith("\n")) {
    process.stdout.write("\n");
  }
  process.stdout.write(ROUTING);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
