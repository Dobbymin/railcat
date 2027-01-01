import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInstaller } from "../install.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
const body = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, "");

const DEVELOPMENT = ["feature", "fix", "interrogate", "investigate", "optimize", "refactor", "retro", "review", "test", "verify"];
const CORE = ["goal-first", "simplicity-first", "think-before-coding", "fix-root-causes", "prove-it-works", "risk-aware-execution", "respect-budgets", "learn-from-failure"];
const CONDITIONAL = ["experience-first", "first-principles", "explore-alternatives", "model-the-domain", "boundary-discipline", "type-safety", "idempotency", "subtract-before-adding", "migrate-then-delete", "test-behavior", "independent-verification", "explain-the-number", "isolate-shared-state", "protect-context", "reversible-first", "encode-lessons"];

describe("playbook routing", () => {
  const skill = read(ROOT, "skills/railcat/SKILL.md");
  const index = JSON.parse(read(ROOT, "skills/railcat/references/index.json"));
  let installed;

  before(() => {
    installed = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-playbooks-"));
    runInstaller({ dest: installed, copy: true });
  });
  after(() => fs.rmSync(installed, { recursive: true, force: true }));

  it("loads the same body by command and, after a copy install, through the index", () => {
    const commands = fs.readdirSync(path.join(ROOT, "commands")).map((f) => f.replace(/\.md$/, "")).sort();
    assert.deepEqual(index.playbooks.map((p) => p.id), commands);
    for (const { id } of index.playbooks) {
      assert.equal(read(installed, "railcat/references/playbooks", `${id}.md`), body(read(ROOT, "commands", `${id}.md`)), id);
    }
  });

  it("keeps every v0.14.0 command on the skill it used", () => {
    const LEGACY = { deploy: "deploy", idea: "docs", init: "docs", issues: "github", migrate: "migrate", mvp: "docs", pr: "github", prd: "docs", scaffold: "scaffold", work: "github" };
    for (const [id, name] of Object.entries(LEGACY)) {
      assert.match(read(ROOT, "commands", `${id}.md`), new RegExp(`\`railcat-${name}\``), id);
    }
  });

  it("indexes the M2 playbooks with unique Korean and English aliases", () => {
    const aliases = index.playbooks.flatMap((p) => p.aliases.map((a) => a.toLowerCase()));
    assert.equal(new Set(aliases).size, aliases.length);
    for (const id of DEVELOPMENT) {
      const entry = index.playbooks.find((p) => p.id === id);
      assert.ok(entry.aliases.some((a) => /[가-힣]/.test(a)), `${id}: Korean alias`);
      assert.ok(entry.aliases.some((a) => /^[a-z -]+$/.test(a)), `${id}: English alias`);
      assert.match(read(ROOT, "commands", `${id}.md`), new RegExp(`"Playbook rules", with playbook id \`${id}\``));
    }
  });

  it("has exactly the 8 core and 16 conditional principles, installed with their bodies", () => {
    const ids = (tier) => index.principles.filter((p) => p.tier === tier).map((p) => p.id).sort();
    assert.deepEqual(ids("core"), [...CORE].sort());
    assert.deepEqual(ids("conditional"), [...CONDITIONAL].sort());
    assert.equal(index.principles.length, 24);
    for (const { id, tier, when } of index.principles) {
      assert.equal(Boolean(when), tier === "conditional", id);
      assert.ok(read(installed, "railcat/references/principles", `${id}.md`).trim(), id);
    }
  });

  it("points only to reference files that are installed", () => {
    const texts = [skill, ...index.playbooks.map((p) => read(installed, "railcat/references/playbooks", `${p.id}.md`))];
    // other references/ paths in SKILL.md belong to other skills
    const own = /references\/(index\.json|(playbooks|steps|principles|roles|strategies)\/[\w-]+\.md)/g;
    const refs = texts.flatMap((t) => t.match(own) ?? []);
    assert.ok(refs.includes("references/index.json") && refs.includes("references/steps/blast-radius.md") && index.strategies.every(({ id }) => refs.includes(`references/strategies/${id}.md`)));
    for (const ref of refs) assert.ok(fs.existsSync(path.join(installed, "railcat", ref)), ref);
  });

  it("connects the four core roles and two add-ons, none granting permission", () => {
    assert.deepEqual(index.roles.map((r) => r.id), ["architect", "researcher", "reviewer", "steward", "verifier", "worker"]);
    for (const { id } of index.roles) {
      assert.match(read(installed, "railcat/references/roles", `${id}.md`), /^This role grants no permission\./m, id);
      assert.ok(index.playbooks.some((p) => p.roles.includes(id)), `${id}: unused`);
    }
  });

  it("keeps investigation read only", () => {
    const text = read(ROOT, "commands/investigate.md");
    assert.match(text, /# Investigate \(read only\)/);
    assert.match(text, /Must not:\n- Create, edit or delete any file\.\n- Create or change an issue, PR or comment, commit, push/);
  });

  it("keeps change playbooks from committing or publishing unasked", () => {
    for (const id of DEVELOPMENT.filter((d) => d !== "investigate")) {
      assert.match(read(ROOT, "commands", `${id}.md`), /^- Commit, push, open an issue or a PR unless the request asks for it\.$/m, id);
    }
  });

  it("keeps a retro at proposals until the user approves the exact text", () => {
    const text = read(ROOT, "commands/retro.md");
    assert.match(text, /A file changes only in step 6\./);
    assert.match(text, /^6\. Apply only the numbers the user approved after seeing that text:$/m);
    assert.match(text, /^- Before approval, write a proposal or a lesson to any file, also not to a runtime's memory\./m);
    assert.match(text, /^- Apply anything when `RAILCAT_AUTOMATION` is set/m);
    assert.match(skill, /^9\. MUST NOT change a global rule .* in any playbook, unless the user saw the exact change/m);
  });

  it("keeps the router description loadable", () => {
    const description = skill.match(/^description: (.*)$/m)[1];
    assert.ok(description.length <= 1024, `${description.length} characters`);
    assert.doesNotMatch(description, /: | #/);
  });
});
