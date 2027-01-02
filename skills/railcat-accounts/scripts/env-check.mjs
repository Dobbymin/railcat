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
// dotenv's own pattern, so a value ends where Next.js and Vite end it
const LINE = /^[^\S\n]*(?:export[^\S\n]+)?([\w.-]+)[^\S\n]*=[^\S\n]*('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^#\n]*)[^\S\n]*(?:#.*)?$/gm;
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
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !envFile(entry.name) || !ignored(entry.name)) continue;
    const text = fs.readFileSync(path.join(dir, entry.name), "utf8")
      .replace(/\r\n?/g, "\n")
      .replace(/-----BEGIN[\s\S]*?-----END[^\n"'`]*/g, "x");
    let hidden = 0;
    const rest = text.replace(LINE, (_, name, raw) => {
      // A line left over from a broken value can look like a name, so only conventional names are shown
      if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) { hidden++; return ""; }
      const pub = /^(NEXT_PUBLIC_|VITE_)/.test(name);
      const secret = pub && /SECRET|PASSWORD|PRIVATE|DATABASE_URL|POSTGRES|SERVICE_ROLE|TOKEN/.test(name);
      console.log(`${entry.name}: ${name} ${/^(""|''|``)?$/.test(raw.trim()) ? "비어 있음" : "값 있음"}${pub ? " 브라우저에 공개됨" : ""}${secret ? " 경고: 공개 이름에 비밀 정보가 포함될 수 있습니다" : ""}`);
      if (secret) bad = true;
      return "";
    });
    hidden += rest.split("\n").filter((line) => line.trim() && !/^\s*#/.test(line)).length;
    if (hidden) console.log(`${entry.name}: 읽을 수 없거나 이름이 대문자가 아닌 줄 ${hidden}개 (내용은 표시하지 않음)`);
  }
  if (!bad) console.log("환경 변수 Git 제외 검사 완료.");
  process.exitCode = bad ? 1 : 0;
} catch {
  console.error("환경 변수 파일 또는 Git 상태를 확인할 수 없습니다.");
  process.exitCode = 2;
}
