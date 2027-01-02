#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const dir = path.resolve(process.argv[2] || ".");
const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
const repo = git("rev-parse", "--show-toplevel");
if (repo.status !== 0) {
  console.error("Git 저장소가 아니거나 Git을 실행할 수 없습니다.");
  process.exit(2);
}
const files = (...args) => {
  const result = git("ls-files", "-z", ...args, "--", ".");
  if (result.status !== 0) throw new Error("Git 파일 목록을 확인할 수 없습니다.");
  return result.stdout.split("\0").filter(Boolean);
};
const envFile = (file) => /^\.env(?:\..*)?$/.test(path.basename(file)) && !/\.(?:example|sample|template)$/.test(file);
const ignored = (file) => {
  const result = git("check-ignore", "-q", "--no-index", "--", file);
  if (result.status !== 0 && result.status !== 1) throw new Error("Git 제외 규칙을 확인할 수 없습니다.");
  return result.status === 0;
};
// Values are never parsed: where a broken quote ends is a guess, and a wrong guess prints or hides part of a value.
// So a name is printed only when .env.example lists it, and a public name is checked on every line, quoted or not.
const read = (name) => fs.readFileSync(path.join(dir, name), "utf8").replace(/\r\n?/g, "\n");
const NAME = /^\s*(?:export\s+)?([\w.-]+)\s*[=:](.*)$/gm;
const PUBLIC = /^(?:NEXT_PUBLIC_|VITE_)/;
const SECRET = /SECRET|PASSW|PRIVATE|DATABASE_?URL|POSTGRES|SERVICE_?ROLE|TOKEN/i;
let bad = false;
try {
  for (const file of files().filter(envFile)) {
    console.log(`${file}: Git에 올라가 있음. git rm --cached -- <file> 후 포함된 값을 모두 교체하세요.`);
    bad = true;
  }
  const untracked = files("--others", "--exclude-standard").filter(envFile);
  for (const file of new Set([...untracked, ...[".env", ".env.local", ".env.local.backup", ".env.production.local"].filter((name) => !ignored(name))])) {
    console.log(`${file}: Git 제외 안 됨. .gitignore에 .env*와 !.env.example을 추가하세요.`);
    bad = true;
  }
  const example = fs.existsSync(path.join(dir, ".env.example")) ? read(".env.example") : "";
  const known = new Set([...example.matchAll(NAME)].map(([, name]) => name));
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !envFile(entry.name) || !ignored(entry.name)) continue;
    const text = read(entry.name);
    const found = new Map();
    let other = 0;
    for (const match of text.matchAll(NAME)) {
      const [line, name, value] = match;
      if (PUBLIC.test(name) && SECRET.test(name)) {
        const number = text.slice(0, match.index + line.indexOf(name)).split("\n").length;
        console.log(`${entry.name}: ${number}번째 줄 경고: 브라우저에 공개되는 이름에 비밀 정보가 포함될 수 있습니다`);
        bad = true;
      }
      if (known.has(name)) found.set(name, /^\s*(?:""|''|``)?\s*(?:#.*)?$/.test(value));
      else other++;
    }
    for (const [name, empty] of found) {
      console.log(`${entry.name}: ${name} ${empty ? "비어 있음" : "값 있음"}${PUBLIC.test(name) ? " 브라우저에 공개됨" : ""}`);
    }
    if (other) console.log(`${entry.name}: .env.example에 없는 항목 ${other}개 (이름은 표시하지 않음)`);
  }
  if (!bad) console.log("환경 변수 Git 제외 검사 완료.");
  process.exitCode = bad ? 1 : 0;
} catch {
  console.error("환경 변수 파일 또는 Git 상태를 확인할 수 없습니다.");
  process.exitCode = 2;
}
