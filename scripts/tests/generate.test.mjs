import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { build, check, write } from "../generate.mjs";

const playbook = (fields = {}, body = "\nRun it: $ARGUMENTS\n") => {
  const all = { id: "work", description: "작업한다 (all이면 병렬)", aliases: "[]", principles: "[]", roles: "[]", adapters: "[claude]", ...fields };
  const lines = Object.entries(all).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join("\n")}\n---\n${body}`;
};

const principle = (fields = {}) => {
  const all = { id: "goal-first", description: "목표 우선", tier: "core", ...fields };
  const lines = Object.entries(all).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join("\n")}\n---\n본문\n`;
};

describe("generate.mjs", () => {
  let root;
  const put = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  };
  const get = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
  const snapshot = () =>
    fs.readdirSync(root, { recursive: true }).sort().map((rel) => {
      const full = path.join(root, rel);
      return [rel, fs.statSync(full).isFile() ? fs.readFileSync(full, "utf8") : null];
    });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-generate-test-"));
    put("playbooks/work.md", playbook({ "argument-hint": '"#<번호> | all"' }));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("writes byte-identical LF output twice, also from CRLF originals", () => {
    write(root);
    const first = snapshot();
    write(root);
    assert.deepEqual(snapshot(), first);
    assert.equal(get("commands/work.md"), '---\ndescription: 작업한다 (all이면 병렬)\nargument-hint: "#<번호> | all"\n---\n\nRun it: $ARGUMENTS\n');
    const lf = build(root);
    put("playbooks/work.md", get("playbooks/work.md").replaceAll("\n", "\r\n"));
    assert.deepEqual(build(root), lf);
    assert.deepEqual(check(root), []);
  });

  it("indexes aliases and resolves principle and role references", () => {
    put("principles/goal-first.md", principle());
    put("principles/idempotency.md", principle({ id: "idempotency", tier: "conditional", when: "재시도" }));
    put("playbooks/steps/trace.md", "---\nid: trace\ndescription: 추적\n---\n단계\n");
    put("roles/reviewer.md", "---\nid: reviewer\ndescription: 검토자\n---\n본문\n");
    put("strategies/swarm.md", "---\nid: swarm\ndescription: 나눠 실행\n---\nreferences/roles/reviewer.md\n");
    put("playbooks/work.md", playbook({ aliases: '[구현, "do work"]', principles: "[goal-first]", roles: "[reviewer]" }));
    const index = JSON.parse(build(root)["skills/railcat/references/index.json"]);
    assert.deepEqual(index.playbooks[0].aliases, ["do work", "구현"]);
    assert.deepEqual(index.playbooks[0].principles, ["goal-first"]);
    assert.deepEqual(index.principles, [
      { id: "goal-first", description: "목표 우선", tier: "core" },
      { id: "idempotency", description: "목표 우선", tier: "conditional", when: "재시도" },
    ]);
    const files = build(root);
    assert.equal(files["skills/railcat/references/principles/goal-first.md"], "본문\n");
    assert.equal(files["skills/railcat/references/steps/trace.md"], "단계\n");
    assert.equal(`---\ndescription: 작업한다 (all이면 병렬)\n---\n${files["skills/railcat/references/playbooks/work.md"]}`, files["commands/work.md"]);
    assert.deepEqual(index.roles, [{ id: "reviewer", description: "검토자" }]);
    assert.equal(files["skills/railcat/references/roles/reviewer.md"], "본문\n");
    assert.deepEqual(index.strategies, [{ id: "swarm", description: "나눠 실행" }]);
    assert.equal(files["skills/railcat/references/strategies/swarm.md"], "references/roles/reviewer.md\n");
  });

  it("allows repository paths that merely contain a home directory", () => {
    put("playbooks/work.md", playbook({}, "src/pages/home/HomePage.tsx\n"));
    build(root);
  });

  const failures = [
    ["missing required field", { "playbooks/bad.md": playbook({ id: "bad", description: undefined }) }, /필수 필드 누락: description/],
    ["duplicate id", { "playbooks/bad.md": playbook() }, /중복 id: work/],
    ["duplicate principle id", {
      "principles/a.md": principle({ id: "a" }),
      "principles/b.md": principle({ id: "a" }),
    }, /중복 id: a/],
    ["alias colliding with an id", { "playbooks/bad.md": playbook({ id: "bad", aliases: "[Work]" }) }, /별칭 "Work"/],
    ["alias colliding with another alias", {
      "playbooks/a.md": playbook({ id: "a", aliases: "[정리]" }),
      "playbooks/b.md": playbook({ id: "b", aliases: "[정리]" }),
    }, /별칭 "정리"/],
    ["principle without tier", { "principles/a.md": principle({ tier: undefined }) }, /필수 필드 누락: tier/],
    ["unknown tier", { "principles/a.md": principle({ tier: "always" }) }, /tier는 core 또는 conditional/],
    ["conditional without condition", { "principles/a.md": principle({ tier: "conditional" }) }, /when이 필요하다/],
    ["core with condition", { "principles/a.md": principle({ when: "x" }) }, /when을 쓰지 않는다/],
    ["missing file referenced by a strategy", { "strategies/a.md": "---\nid: a\ndescription: x\n---\nreferences/roles/nope.md\n" }, /없는 파일 참조/],
    ["missing referenced file", { "playbooks/work.md": playbook({}, "read references/steps/nope.md\n") }, /없는 파일 참조/],
    ["unknown principle", { "playbooks/work.md": playbook({ principles: "[nope]" }) }, /principles\/에 없는 참조: nope/],
    ["unknown role", { "playbooks/work.md": playbook({ roles: "[nope]" }) }, /roles\/에 없는 참조: nope/],
    ["no adapter target", { "playbooks/work.md": playbook({ adapters: "[]" }) }, /어댑터 대상이 없다/],
    ["unknown adapter target", { "playbooks/work.md": playbook({ adapters: "[nope]" }) }, /없는 어댑터 대상: nope/],
    ["safety lowering field", { "playbooks/work.md": playbook({ risk: "low" }) }, /알 수 없는 필드: risk/],
    ["approval waiving field", { "playbooks/work.md": playbook({ approval: "skip" }) }, /알 수 없는 필드: approval/],
    ["permission field", { "playbooks/work.md": playbook({ "allowed-tools": "Bash" }) }, /알 수 없는 필드: allowed-tools/],
    ["value YAML would misread", { "playbooks/work.md": playbook({ description: "a: b" }) }, /description 값/],
    ["path-like id", { "playbooks/work.md": playbook({ id: "../x" }) }, /id는 소문자/],
    ["blank alias", { "playbooks/work.md": playbook({ aliases: '[" "]' }) }, /aliases는/],
    ["personal path", { "playbooks/work.md": playbook({}, "/Users/someone/x\n") }, /개인 경로/],
  ];
  for (const [name, sources, message] of failures) {
    it(`fails before writing on ${name}`, () => {
      write(root);
      for (const [rel, content] of Object.entries(sources)) put(rel, content);
      const before = snapshot();
      assert.throws(() => write(root), message);
      assert.deepEqual(snapshot(), before);
    });
  }

  it("refuses to run without originals, keeping existing entry points", () => {
    write(root);
    fs.rmSync(path.join(root, "playbooks"), { recursive: true });
    assert.throws(() => write(root), /원본이 없다/);
    assert.equal(fs.existsSync(path.join(root, "commands/work.md")), true);
  });

  it("detects added, removed and changed files, and write repairs them", () => {
    write(root);
    fs.rmSync(path.join(root, "commands/work.md"));
    assert.deepEqual(check(root), ["added: commands/work.md"]);
    write(root);
    put("commands/stale.md", "x\n");
    assert.deepEqual(check(root), ["removed: commands/stale.md"]);
    write(root);
    assert.equal(fs.existsSync(path.join(root, "commands/stale.md")), false);
    put("commands/work.md", get("commands/work.md") + "\n");
    put("skills/railcat/references/index.json", "{}\n");
    put("skills/railcat/references/playbooks/work.md", "x\n");
    assert.deepEqual(check(root), [
      "changed: commands/work.md",
      "changed: skills/railcat/references/index.json",
      "changed: skills/railcat/references/playbooks/work.md",
    ]);
    write(root);
    for (const dir of ["playbooks", "steps", "principles"]) put(`skills/railcat/references/${dir}/stale.md`, "x\n");
    assert.equal(check(root).filter((line) => line.startsWith("removed: ")).length, 3);
    write(root);
    assert.deepEqual(check(root), []);
  });
});
