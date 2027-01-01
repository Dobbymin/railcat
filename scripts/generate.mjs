#!/usr/bin/env node
// playbooks/, principles/, roles/, strategies/ 원본에서 명령 진입점, 색인, 스킬이 읽는 본문 사본을 만든다. 생성 결과는 입력으로 읽지 않는다.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REFS = "skills/railcat/references";
const INDEX_FILE = `${REFS}/index.json`;
// 설치하면 skills/만 남으므로 본문 사본을 둔다. steps는 여러 플레이북이 함께 읽는 절차다
const REF_DIRS = ["playbooks", "steps", "principles", "roles", "strategies"];
const ADAPTERS = {
  claude: {
    dir: "commands",
    render: (p) =>
      `---\ndescription: ${p.raw.description}\n` +
      (p.raw["argument-hint"] ? `argument-hint: ${p.raw["argument-hint"]}\n` : "") +
      `---\n${p.body}`,
  },
};
// 안전 등급 하향이나 승인 면제 필드는 허용 목록에 없으므로 거부된다
const PLAYBOOK = {
  required: ["id", "description", "aliases", "principles", "roles", "adapters"],
  optional: ["argument-hint"],
};
const REFERENCE = { required: ["id", "description"], optional: [] };
const PRINCIPLE = { required: ["id", "description", "tier"], optional: ["when"] };
const LISTS = ["aliases", "principles", "roles", "adapters"];
const PRIVATE = /(?<![\w.-])\/(Users|home)\/[\w.-]+|[A-Z]:\\Users\\|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|\bsk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|PRIVATE KEY-----/;

const unquote = (s) => (/^"[^"]*"$|^'[^']*'$/.test(s) ? s.slice(1, -1) : /["']/.test(s) ? null : s);

function scalar(raw) {
  if (raw.startsWith('"')) {
    try {
      const value = JSON.parse(raw);
      return typeof value === "string" && value.trim() ? value : null;
    } catch {
      return null;
    }
  }
  // 따옴표 없는 값은 YAML이 다르게 읽을 수 있는 형태를 거부한다
  return !raw || /^[-?:,[\]{}#&*!|>'%@`]|: |:$| #/.test(raw) ? null : raw;
}

function parse(file, text, spec, errors) {
  const fail = (msg) => errors.push(`${file}: ${msg}`);
  const match = text.replace(/\r\n?/g, "\n").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return fail("frontmatter가 없다");
  if (PRIVATE.test(text)) fail("개인 경로나 자격 정보로 보이는 값이 있다");

  const entry = { file, raw: {}, body: match[2].replace(/\n*$/, "\n") };
  for (const line of match[1].split("\n")) {
    const [, key, raw] = line.match(/^([a-z-]+):(?: (.*))?$/) ?? [];
    if (!key) fail(`읽을 수 없는 frontmatter 줄: ${line}`);
    else if (![...spec.required, ...spec.optional].includes(key)) fail(`알 수 없는 필드: ${key}`);
    else if (Object.hasOwn(entry.raw, key)) fail(`중복 필드: ${key}`);
    else {
      entry.raw[key] = (raw ?? "").trim();
      if (LISTS.includes(key)) {
        const inner = entry.raw[key].match(/^\[(.*)\]$/)?.[1].trim();
        const items = inner ? inner.split(",").map((s) => unquote(s.trim())) : [];
        if (inner === undefined || items.some((s) => !s?.trim())) fail(`${key}는 [a, b] 형식이어야 한다`);
        else entry[key] = items;
      } else {
        entry[key] = scalar(entry.raw[key]);
        if (entry[key] === null) fail(`${key} 값이 비었거나 형식이 잘못됐다`);
      }
    }
  }
  for (const key of spec.required) if (!Object.hasOwn(entry.raw, key)) fail(`필수 필드 누락: ${key}`);
  if (!entry.body.trim()) fail("본문이 비었다");
  // id는 파일 경로가 된다
  if (entry.id && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(entry.id)) fail(`id는 소문자, 숫자, 하이픈만 쓴다: ${entry.id}`);
  return entry;
}

function load(root, dir, spec, errors) {
  const full = path.join(root, dir);
  const names = fs.existsSync(full) ? fs.readdirSync(full).filter((f) => f.endsWith(".md")).sort() : [];
  const entries = names
    .map((name) => parse(`${dir}/${name}`, fs.readFileSync(path.join(full, name), "utf8"), spec, errors))
    .filter((e) => e?.id);
  const seen = new Set();
  for (const { id, file } of entries) {
    if (seen.has(id)) errors.push(`${file}: 중복 id: ${id}`);
    seen.add(id);
  }
  return entries.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** 원본을 모두 검사한 뒤 { 상대 경로: 내용 } 을 돌려준다. 하나라도 틀리면 아무것도 만들지 않는다. */
export function build(root = REPO_ROOT) {
  const errors = [];
  const playbooks = load(root, "playbooks", PLAYBOOK, errors);
  const steps = load(root, "playbooks/steps", REFERENCE, errors);
  const principles = load(root, "principles", PRINCIPLE, errors);
  for (const { file, tier, when } of principles) {
    if (tier && tier !== "core" && tier !== "conditional") errors.push(`${file}: tier는 core 또는 conditional이어야 한다`);
    if (tier === "conditional" && !when) errors.push(`${file}: conditional 원칙에는 when이 필요하다`);
    if (tier === "core" && when) errors.push(`${file}: core 원칙에는 when을 쓰지 않는다`);
  }
  const roles = load(root, "roles", REFERENCE, errors);
  const strategies = load(root, "strategies", REFERENCE, errors);
  if (playbooks.length === 0) errors.push("playbooks/: 원본이 없다");

  const key = (name) => name.trim().normalize("NFC").toLowerCase();
  const names = new Map(playbooks.map((p) => [p.id, p.file]));
  const known = { principles: new Set(principles.map((e) => e.id)), roles: new Set(roles.map((e) => e.id)) };
  for (const p of playbooks) {
    for (const alias of p.aliases ?? []) {
      if (names.has(key(alias))) errors.push(`${p.file}: 별칭 "${alias}"이 ${names.get(key(alias))}의 이름과 겹친다`);
      else names.set(key(alias), p.file);
    }
    for (const kind of ["principles", "roles"]) {
      for (const ref of p[kind] ?? []) {
        if (!known[kind].has(ref)) errors.push(`${p.file}: ${kind}/에 없는 참조: ${ref}`);
      }
    }
    if (p.adapters?.length === 0) errors.push(`${p.file}: 어댑터 대상이 없다`);
    for (const adapter of p.adapters ?? []) {
      if (!Object.hasOwn(ADAPTERS, adapter)) errors.push(`${p.file}: 없는 어댑터 대상: ${adapter}`);
    }
  }
  const refs = { playbooks, steps, principles, roles, strategies };
  for (const { file, body } of Object.values(refs).flat()) {
    for (const [ref, dir, id] of body.matchAll(/references\/(playbooks|steps|principles|roles|strategies)\/([a-z0-9-]+)\.md/g)) {
      if (!refs[dir].some((e) => e.id === id)) errors.push(`${file}: 없는 파일 참조: ${ref}`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));

  const files = {};
  for (const p of playbooks) {
    for (const name of p.adapters) files[`${ADAPTERS[name].dir}/${p.id}.md`] = ADAPTERS[name].render(p);
  }
  for (const [dir, entries] of Object.entries(refs)) {
    for (const e of entries) files[`${REFS}/${dir}/${e.id}.md`] = e.body;
  }
  const summary = ({ id, description }) => ({ id, description });
  const index = {
    playbooks: playbooks.map((p) => ({
      ...summary(p),
      aliases: [...p.aliases].sort(),
      principles: [...p.principles].sort(),
      roles: [...p.roles].sort(),
      adapters: [...p.adapters].sort(),
    })),
    principles: principles.map((e) => ({ ...summary(e), tier: e.tier, ...(e.when && { when: e.when }) })),
    roles: roles.map(summary),
    strategies: strategies.map(summary),
  };
  files[INDEX_FILE] = JSON.stringify(index, null, 2) + "\n";
  return files;
}

/** root에 있는 생성 대상 파일 (어댑터와 본문 사본 디렉터리 전체, 색인) */
function generated(root) {
  const dirs = [...Object.values(ADAPTERS).map((a) => a.dir), ...REF_DIRS.map((d) => `${REFS}/${d}`)];
  const list = dirs.flatMap((dir) =>
    fs.existsSync(path.join(root, dir))
      ? fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
          .filter((e) => !e.isDirectory() && e.name !== ".DS_Store")
          .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
      : [],
  );
  if (fs.existsSync(path.join(root, INDEX_FILE))) list.push(INDEX_FILE);
  return list.sort();
}

function emit(outRoot, files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(outRoot, rel)), { recursive: true });
    fs.writeFileSync(path.join(outRoot, rel), content);
  }
}

export function write(root = REPO_ROOT) {
  const files = build(root);
  emit(root, files);
  // 원본이 사라진 진입점을 지운다
  for (const rel of generated(root)) if (!Object.hasOwn(files, rel)) fs.rmSync(path.join(root, rel));
}

/** 빈 디렉터리에 다시 생성해 추적 중인 결과와 비교한다 */
export function check(root = REPO_ROOT) {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "railcat-generate-"));
  try {
    emit(fresh, build(root));
    const expected = generated(fresh);
    const actual = generated(root);
    const read = (base, rel) => fs.readFileSync(path.join(base, rel));
    return [
      ...expected.filter((rel) => !actual.includes(rel)).map((rel) => `added: ${rel}`),
      ...actual.filter((rel) => !expected.includes(rel)).map((rel) => `removed: ${rel}`),
      ...expected
        .filter((rel) => actual.includes(rel) && !read(fresh, rel).equals(read(root, rel)))
        .map((rel) => `changed: ${rel}`),
    ];
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 0) {
      write();
    } else if (args.length === 1 && args[0] === "--check") {
      const drift = check();
      if (drift.length > 0) throw new Error(`생성 결과가 다르다. node scripts/generate.mjs 실행 후 커밋한다.\n${drift.join("\n")}`);
    } else {
      throw new Error("Usage: node scripts/generate.mjs [--check]");
    }
    process.stdout.write("generate: OK\n");
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
