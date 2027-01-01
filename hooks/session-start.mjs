import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The skill description alone does not make a model load the router for a plain code question.
const ROUTING = `railcat routing: for any request about this project's code (how or why it works, something that looks wrong, a feature, a bug, a refactoring, an optimization, a review, a retrospective on repeated failures), load the \`railcat\` skill before any other tool, however small the task, and follow its Routing section. When a /railcat:<id> command already named the playbook, load the skill for its Playbook rules. Unless the user clearly asked for a change or a review, investigate read only and propose the change.\n`;

export function readRailcatConfig(projectDir = process.cwd()) {
  const cfgPath = path.join(projectDir, ".railcat", "config.yaml");
  if (!fs.existsSync(cfgPath)) return null;
  return fs.readFileSync(cfgPath, "utf8");
}

// Antigravity starts the hook in the plugin folder, names the project on stdin and reads JSON from stdout.
function antigravityProject() {
  try {
    const data = JSON.parse(fs.readFileSync(0, "utf8"));
    return Array.isArray(data.workspacePaths) ? data.cwd || data.workspacePaths[0] : null;
  } catch {
    return null;
  }
}

function main() {
  const antigravity = antigravityProject();
  const content = readRailcatConfig(antigravity ?? (process.env.CLAUDE_PROJECT_DIR || process.cwd()));
  if (!content) return;
  const text = `railcat config (.railcat/config.yaml):\n${content}${content.endsWith("\n") ? "" : "\n"}${ROUTING}`;
  process.stdout.write(antigravity ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }) : text);
}

// node resolves links in import.meta.url but not in argv: without realpath a linked plugin folder prints nothing
const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
