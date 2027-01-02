// Read and save the global audience choice.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

const args = process.argv.slice(2);
if (!(args.length === 1 && args[0] === "get") && !(args.length === 2 && args[0] === "set" && ["developer", "non-developer"].includes(args[1]))) {
  console.error("사용법: audience.mjs get | set developer|non-developer");
  process.exit(1);
}
const dir = path.join(os.homedir(), ".railcat");
const file = path.join(dir, "config.yaml");
let temp;
try {
  const stat = (p) => { try { return fs.lstatSync(p); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
  const folder = stat(dir);
  if (folder && (!folder.isDirectory() || folder.isSymbolicLink())) throw Error("설정 폴더가 일반 폴더가 아닙니다");
  const info = stat(file);
  if (info && (!info.isFile() || info.isSymbolicLink())) throw Error("설정 파일이 일반 파일이 아닙니다");
  if (info && info.size > 1024 * 1024) throw Error("설정 파일이 1 MiB를 초과합니다");
  const original = info ? fs.readFileSync(file) : null;
  if (original && original.length > 1024 * 1024) throw Error("설정 파일이 1 MiB를 초과합니다");
  let content = original ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original) : "";
  const bom = content.startsWith("\ufeff") ? "\ufeff" : "";
  content = content.slice(bom.length);
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) || [];
  // Only forms this line-based reader fully understands are accepted: anything else is refused, never guessed.
  const scalar = /^(audience:[ \t]*)(?:('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^\s#'"]+)((?:[ \t]+#.*|[ \t]*))|(#.*)?)$/;
  let found = -1, key = -1, current = "unset", marker = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r?\n$/, "");
    if (!line.trim() || /^\s*#/.test(line)) continue;
    // indented lines, and a list that starts in column 0, belong to the key above
    if (/^(?:[ \t]|-(?:\s|$))/.test(line)) {
      if (key === -1 || key === found) throw Error("지원하지 않는 YAML 형식입니다");
      continue;
    }
    if (/^---(?:\s*(?:#.*)?)?$/.test(line)) {
      if (marker || key !== -1) throw Error("여러 YAML 문서는 지원하지 않습니다");
      marker = true; continue;
    }
    if (/^\.\.\.(?:\s*(?:#.*)?)?$/.test(line)) throw Error("YAML 문서 끝 표시는 지원하지 않습니다");
    if (!/^[\w.-]+:(?:\s|$)/.test(line)) throw Error("지원하지 않는 YAML 형식입니다");
    key = i;
    if (!/^audience:/.test(line)) continue;
    if (found !== -1) throw Error("audience 키가 중복되었습니다");
    found = i;
    const match = line.match(scalar);
    if (!match) throw Error("audience 값을 읽을 수 없습니다");
    const value = (match[2] || "").replace(/^(['"])(.*)\1$/, "$2");
    if (value && !["developer", "non-developer"].includes(value)) throw Error("알 수 없는 audience 값입니다");
    current = value || "unset";
  }
  if (args[0] === "get") console.log(current);
  else if (current === args[1]) console.log(current);
  else {
    const newline = content.includes("\r\n") ? "\r\n" : "\n";
    if (found !== -1) {
      const [, text, end] = lines[found].match(/^(.*?)(\r?\n)?$/);
      const [, prefix, , suffix, comment] = text.match(scalar);
      lines[found] = prefix.trimEnd() + (prefix.slice(9) || " ") + args[1] + (comment ? " " + comment : suffix || "") + (end || "");
      content = lines.join("");
    } else {
      if (content && !content.endsWith("\n")) content += newline;
      if (key === -1) content += "schema_version: 2" + newline;
      content += "audience: " + args[1] + newline;
    }
    if (!folder) fs.mkdirSync(dir, { mode: 0o700 });
    temp = path.join(dir, `.audience-${process.pid}-${randomBytes(8).toString("hex")}`);
    fs.writeFileSync(temp, bom + content, { flag: "wx", mode: info ? info.mode & 0o7777 : 0o600 });
    if (info) fs.chmodSync(temp, info.mode & 0o7777);
    const now = stat(file);
    if ((original === null && now) || (original !== null && (!now || !now.isFile() || now.isSymbolicLink() || !fs.readFileSync(file).equals(original)))) throw Error("설정 파일이 변경되어 저장하지 않았습니다");
    fs.renameSync(temp, file); temp = null;
    console.log(args[1]);
  }
} catch (error) {
  console.error(`audience 설정 오류: ${error.message}`);
  process.exitCode = 2;
} finally {
  if (temp) { try { fs.unlinkSync(temp); } catch {} }
}
