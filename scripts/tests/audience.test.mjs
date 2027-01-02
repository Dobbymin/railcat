import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const script = path.resolve("skills/railcat/scripts/audience.mjs");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-audience-"));
after(() => fs.rmSync(base, { recursive: true, force: true }));
describe("audience", () => {
  let home, dir, file;
  beforeEach(() => { home = fs.mkdtempSync(path.join(base, "case-")); dir = path.join(home, ".railcat"); file = path.join(dir, "config.yaml"); });
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: "utf8" });
  const write = (s) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, s); };
  it("creates a private valid global file and changes the choice", () => {
    assert.equal(run("get").stdout, "unset\n");
    assert.equal(run("set", "developer").stdout, "developer\n");
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(run("get").stdout, "developer\n");
    assert.equal(run("set", "non-developer").status, 0);
    assert.equal(run("get").stdout, "non-developer\n");
    assert.equal(fs.readFileSync(file, "utf8").replace(/^audience:.*\n/m, ""), "schema_version: 2\n");
  });
  it("preserves BOM, CRLF, comments, nested keys, block scalars and mode", () => {
    const original = "\ufeff# audience: no\r\nnotes: |\r\n  audience: no\r\nother:\r\n  audience: no\r\naudience: 'developer'  # keep\r\nlast: yes";
    write(original); fs.chmodSync(file, 0o640);
    assert.equal(run("set", "non-developer").status, 0);
    const expected = original.replace("'developer'", "non-developer");
    assert.equal(fs.readFileSync(file, "utf8"), expected);
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    const before = fs.statSync(file).ino;
    assert.equal(run("set", "non-developer").status, 0);
    assert.equal(fs.statSync(file).ino, before);
  });
  it("reads quoted and empty values and appends to comments or mappings", () => {
    for (const value of ["developer", "'developer'", '\"developer\"']) { write(`audience: ${value} # ok\n`); assert.equal(run("get").stdout, "developer\n"); }
    write("audience: # empty\n"); assert.equal(run("get").stdout, "unset\n"); assert.equal(run("set", "developer").status, 0); assert.equal(fs.readFileSync(file, "utf8"), "audience: developer # empty\n");
    write("audience:\nlast: yes\n"); assert.equal(run("set", "developer").status, 0); assert.equal(fs.readFileSync(file, "utf8"), "audience: developer\nlast: yes\n");
    write("list:\n- a\n- b: c\n"); assert.equal(run("set", "developer").status, 0); assert.equal(fs.readFileSync(file, "utf8"), "list:\n- a\n- b: c\naudience: developer\n");
    write("# comment"); assert.equal(run("set", "developer").status, 0); assert.equal(fs.readFileSync(file, "utf8"), "# comment\nschema_version: 2\naudience: developer\n");
    write("key: value"); assert.equal(run("set", "developer").status, 0); assert.equal(fs.readFileSync(file, "utf8"), "key: value\naudience: developer\n");
  });
  it("refuses unsupported files without changing them", () => {
    for (const s of ["audience: garbage\n", "\"audience\": developer\n", "- a: b\n", "audience:\n  foo: bar\n", "audience:\n- developer\n", "audience:\n  # note\n  developer\n", "audience : developer\n", "  schema_version: 2\n  audience: developer\n", "audience: developer#x\n", "audience: &a developer\n", "? a\n: b\n", "{}\n", "key: x\n---\nkey: y\n", "key: x\n...\n", "audience: developer\naudience: developer\n", "x".repeat(1048577)]) {
      write(s); assert.equal(run("get").status, 2); assert.equal(run("set", "developer").status, 2); assert.equal(fs.readFileSync(file, "utf8"), s);
    }
    assert.equal(run("set", "bad").status, 1);
  });
  it("refuses symlinks and non-regular paths", () => {
    fs.mkdirSync(dir); fs.symlinkSync("missing", file); assert.equal(run("set", "developer").status, 2);
    fs.unlinkSync(file); fs.mkdirSync(file); assert.equal(run("get").status, 2);
    fs.rmdirSync(file); fs.rmdirSync(dir); fs.symlinkSync(home, dir); assert.equal(run("set", "developer").status, 2);
  });
  it("points each project start to the procedure", () => {
    const before = (file, first, later) => {
      const text = fs.readFileSync(file, "utf8");
      assert.ok(text.includes(first) && text.indexOf(first) < text.indexOf(later), `${file}: audience mode must come before ${later}`);
    };
    before("playbooks/init.md", "Audience mode section", "1. Git/GitHub bootstrap");
    before("playbooks/idea.md", "section 0", "section 1-1");
    before("playbooks/prd.md", "section 0", "section 1-1");
    before("skills/railcat-docs/SKILL.md", "audience.mjs get", "## 1. Resolve the docs path");
    before("skills/railcat-scaffold/SKILL.md", "audience.mjs get", "0. This skill is the optional");

    const reference = "references/non-developer.md";
    before("skills/railcat/SKILL.md", reference, "개발 경험이 있으신가요?");
    before("skills/railcat/SKILL.md", "In an existing project with a user present, run `get`", "## Routing");
    before("skills/railcat-docs/SKILL.md", reference, "문서를 저장할 경로가 있나요?");
    before("skills/railcat-github/SKILL.md", reference, "## 0.5 Bootstrap");
    before("skills/railcat-scaffold/SKILL.md", reference, "0. This skill is the optional");
    before("skills/railcat-deploy/SKILL.md", reference, "## 1. Pick the mode");
    before("skills/railcat-observability/SKILL.md", reference, "First: this skill is the optional");
    before("skills/railcat-migrate/SKILL.md", reference, "First, also for a move");
    assert.doesNotMatch(fs.readFileSync("skills/railcat-docs/SKILL.md", "utf8"), /Stage D skips this section/);
    before("playbooks/init.md", reference, "1. Git/GitHub bootstrap");
  });
  it("limits non-developer consent and keeps blocked merges closed", () => {
    const rules = fs.readFileSync("skills/railcat/references/non-developer.md", "utf8");
    const consent = rules.split("\n").find(line => line.startsWith("> 이 기획대로 만들까요?"));
    assert.match(consent, /사람 리뷰 없이/);
    assert.match(consent, /공개하기, 결제, 데이터 삭제는 여기에 포함되지 않아요/);
    assert.match(rules, /MUST NOT offer to merge/);

    const docs = fs.readFileSync("skills/railcat-docs/SKILL.md", "utf8");
    const gate = docs.slice(docs.indexOf("## 4. Approval gate"));
    assert.match(gate, /Exception: the recorded `non-developer` consent.*issues and non-deploying merges/);
  });
});
