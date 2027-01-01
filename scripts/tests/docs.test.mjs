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

  it("keeps security, data handling and the tasks of mvp.md in the quick PRD", () => {
    const read = (name) => fs.readFileSync(path.join(SKILL_DIR, "references", name), "utf8");
    const quick = read("prd-quick.md");
    assert.match(quick, /^type: prd\nlevel: quick$/m);
    for (const title of ["목표", "범위", "성공 조건", "보안", "데이터 처리", "작업 목록"]) assert.match(quick, new RegExp(`^## \\d\\. ${title}$`, "m"));
    // the issue step parses both files the same way
    const task = (text) => text.match(/^### T-001[\s\S]*?(?=^## )/m)[0];
    assert.equal(task(quick), task(read("mvp.md")));
  });

  it("points to sections of coauthoring.md that exist under the expected title", () => {
    const heading = (n) => coauthoring.match(new RegExp(`^## ${n}\\. (.*)$`, "m"))?.[1];
    assert.equal(heading(skill.match(/Run the reader test \(`references\/coauthoring\.md` section (\d)\)/)[1]), "Reader test");
    assert.equal(heading(skill.match(/A small edit \(`references\/coauthoring\.md` section (\d)\)/)[1]), "Sort the change");
  });
});
