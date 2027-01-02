import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const root = path.resolve("skills/railcat-accounts");
const script = path.join(root, "scripts/env-check.mjs");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-accounts-"));
after(() => fs.rmSync(base, { recursive: true, force: true }));
describe("accounts env check", () => {
  let dir;
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const run = () => spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(base, "case-"));
    assert.equal(git("init", "-q").status, 0);
    fs.writeFileSync(path.join(dir, ".gitignore"), ".env*\n!.env.example\n");
  });
  it("checks ignored names without exposing values and allows examples", () => {
    fs.writeFileSync(path.join(dir, ".env.local"), "NAME=secret-value\nEMPTY=\nexport VITE_PUBLIC=hello\n");
    fs.writeFileSync(path.join(dir, ".env.example"), "NAME=\n");
    const result = run();
    assert.equal(result.status, 0);
    assert.match(result.stdout, /NAME 값 있음/);
    assert.match(result.stdout, /EMPTY 비어 있음/);
    assert.match(result.stdout, /VITE_PUBLIC.*브라우저에 공개됨/);
    assert.doesNotMatch(result.stdout, /secret-value|hello/);
  });
  it("fails when ignore rules are missing", () => {
    fs.writeFileSync(path.join(dir, ".gitignore"), "");
    fs.writeFileSync(path.join(dir, ".env.local"), "KEY=private\n");
    assert.equal(run().status, 1);
    assert.match(run().stdout, /Git 제외 안 됨/);
  });
  it("finds tracked env files at any depth", () => {
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, ".env"), "A=x\n");
    fs.writeFileSync(path.join(dir, "sub/.env.local"), "B=y\n");
    assert.equal(git("add", "-f", ".env", "sub/.env.local").status, 0);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\.env: Git에 올라가 있음/);
    assert.match(result.stdout, /sub\/\.env.local: Git에 올라가 있음/);
  });
  it("warns about public secret names", () => {
    fs.writeFileSync(path.join(dir, ".env"), "NEXT_PUBLIC_SECRET=hidden\n");
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /브라우저에 공개됨.*경고/);
    assert.doesNotMatch(result.stdout, /hidden/);
  });
  it("does not leak multiline continuations or malformed lines", () => {
    fs.writeFileSync(path.join(dir, ".env"), 'MULTI="first\nLEAKED_NAME=secret\nlast"\nPEM=-----BEGIN PRIVATE KEY-----\nPEMBODY=\n-----END PRIVATE KEY-----\nnot a valid secret line\nGOOD=ok\n');
    const result = run();
    assert.equal(result.status, 0);
    assert.match(result.stdout, /대문자가 아닌 줄 1개/);
    assert.match(result.stdout, /GOOD 값 있음/);
    assert.doesNotMatch(result.stdout, /LEAKED_NAME|PEMBODY|secret|first|last|not a valid/);
  });
  it("ends quoted values where dotenv does", () => {
    const body = "c2VjcmV0X2Jhc2U2NA==";
    for (const text of ["CERT=`line1\n" + body + "\n`\n", `WIN="C:\\\\app\\\\"\nCERT="line1\n${body}\n"\n`, `BROKEN="a\n${body}\n`]) {
      fs.writeFileSync(path.join(dir, ".env"), text);
      assert.doesNotMatch(run().stdout, /c2Vj|line1|app/, text);
    }
    for (const before of ['WIN="C:\\\\app\\\\"', "PASS='abc\\'"]) {
      fs.writeFileSync(path.join(dir, ".env"), `${before}\r\nNEXT_PUBLIC_SECRET=x\r\n`);
      assert.equal(run().status, 1, before);
    }
  });
  it("fails when only the pulled file is ignored, not its backup", () => {
    fs.writeFileSync(path.join(dir, ".gitignore"), ".env\n.env.local\n.env.production.local\n");
    assert.match(run().stdout, /\.env\.local\.backup: Git 제외 안 됨/);
  });
  it("exits 2 outside a repository", () => {
    const other = fs.mkdtempSync(path.join(base, "outside-"));
    assert.equal(spawnSync(process.execPath, [script, other]).status, 2);
  });
});

it("has safe frontmatter, existing relative links and no prohibited options outside MUST NOT lines", () => {
  const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  const description = skill.match(/^description: (.+)$/m)?.[1];
  assert.ok(description && description.length <= 1024 && !description.includes(": ") && !description.includes(" #"));
  for (const [, link] of skill.matchAll(/\]\(([^)]+)\)/g)) {
    if (!/^(?:https?:|#)/.test(link)) assert.ok(fs.existsSync(path.resolve(root, link)), link);
  }
  for (const name of ["accounts.md", "mcp.md", "env.md"]) {
    for (const line of fs.readFileSync(path.join(root, "references", name), "utf8").split("\n")) {
      if (/--api-key|--show-token|--value/.test(line)) assert.match(line, /MUST NOT/);
    }
  }
});
