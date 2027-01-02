import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const script = "skills/railcat-scaffold/scripts/recommend-stack.mjs";
const doc = readFileSync("skills/railcat-scaffold/references/stack-choice.md", "utf8");
const rows = doc.split("\n").filter((line) => /^\|.*\|$/.test(line)).slice(2).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

test("documented examples match recommendations", () => {
  assert.ok(rows.length >= 8);
  const conditions = new Set();
  for (const [idea, pub, storage, login, stack, db, auth] of rows) {
    const result = run("--public", pub, "--storage", storage, "--login", login);
    assert.equal(result.status, 0, idea);
    const actual = JSON.parse(result.stdout);
    assert.equal(actual.stack, stack, idea);
    assert.equal(actual.db, db === "null" ? null : db, idea);
    assert.equal(actual.auth, auth === "null" ? null : auth, idea);
    assert.equal(actual.reason.includes("비밀번호를 잊으면 되찾을 수 없습니다."), login === "yes", idea);
    assert.match(actual.reason, stack === "next" ? /검색과 링크 공유/ : /도구나 개인용/, idea);
    assert.match(actual.reason, db === "null" ? /저장할 정보는 없습니다/ : /이 컴퓨터에 저장/, idea);
    if (storage === "no" && login === "no") assert.equal(actual.db, null);
    conditions.add(pub === "no" ? "private" : login === "yes" ? "mixed" : "public");
  }
  assert.deepEqual(conditions, new Set(["public", "mixed", "private"]));
});

test("invalid arguments fail without output", () => {
  for (const args of [[], ["--public", "yes"], ["--public", "yes", "--storage", "no", "--login", "no", "--public", "no"], ["--public", "yes", "--storage", "no", "--login", "maybe"], ["--public", "yes", "--storage", "no", "--login", "no", "--other", "yes"], ["--public", "yes", "--storage", "no", "--login"]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage:/);
  }
});
