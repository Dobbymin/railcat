import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/railcat-docs");
const skill = fs.readFileSync(path.join(SKILL_DIR, "SKILL.md"), "utf8");
const coauthoring = fs.readFileSync(path.join(SKILL_DIR, "references/coauthoring.md"), "utf8");

describe("railcat-docs", () => {
  it("only points to reference files that ship with the skill", () => {
    const refs = [...skill.matchAll(/`(references\/[\w-]+\.md)`/g)].map((m) => m[1]);
    assert.ok(refs.includes("references/coauthoring.md"));
    for (const ref of refs) assert.ok(fs.existsSync(path.join(SKILL_DIR, ref)), ref);
  });

  it("keeps the description within the 1024 characters skill loaders accept", () => {
    const description = skill.match(/^description: (.*)$/m)[1];
    assert.ok(description.length <= 1024, `${description.length} characters`);
    // an unquoted YAML value is cut or rejected at ": " and " #"
    assert.doesNotMatch(description, /: | #/);
  });

  it("runs the reader test before asking for approval", () => {
    const gate = skill.slice(skill.indexOf("## 4. Approval gate"));
    assert.ok(gate.indexOf("reader test") > 0);
    assert.ok(gate.indexOf("reader test") < gate.indexOf("이 문서를 승인할까요?"));
    assert.match(coauthoring, /^## 4\. Reader test$/m);
  });
});
