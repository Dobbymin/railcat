import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The skill description alone does not make a model load the router for a plain code question.
const ROUTING = `railcat routing: for any request about this project's code (how or why it works, something that looks wrong, a feature, a bug, a refactoring, an optimization, a review), load the \`railcat\` skill before any other tool, however small the task, and follow its Routing section. When a /railcat:<id> command already named the playbook, load the skill for its Playbook rules. Unless the user clearly asked for a change or a review, investigate read only and propose the change.\n`;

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

// node resolves links in import.meta.url but not in argv: without realpath a linked plugin folder prints nothing
const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
