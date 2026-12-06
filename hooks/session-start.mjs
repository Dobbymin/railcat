import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
