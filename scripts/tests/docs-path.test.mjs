import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../skills/railcat-docs/scripts/docs-path.sh");
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "railcat-docs-path-")));
after(() => fs.rmSync(base, { recursive: true, force: true }));

describe("docs-path.sh", () => {
  let work, repo, wiki;
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const run = (args, cwd = repo) => {
    const { status, stdout, stderr } = spawnSync("bash", [SCRIPT, ...args], { cwd, encoding: "utf8", env: { ...process.env, HOME: work } });
    return { status, out: stdout.trimEnd().split("\n"), stderr };
  };
  const tree = () => fs.readdirSync(work, { recursive: true }).filter((f) => !f.includes(".git")).sort();
  const refused = (args, reason, cwd) => {
    const before = tree();
    const result = run(args, cwd);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, reason);
    assert.deepEqual(result.out, [""]);
    assert.deepEqual(tree(), before);
  };

  beforeEach(() => {
    work = fs.mkdtempSync(path.join(base, "case-"));
    repo = path.join(work, "repo");
    wiki = path.join(work, "my wiki");
    fs.mkdirSync(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    write(path.join(wiki, "prd.md"), "# PRD\n");
  });

  it("accepts a folder of the repo that does not exist yet and creates nothing", () => {
    assert.deepEqual(run(["docs"]).out, [`local ${repo}/docs`]);
    assert.deepEqual(run(["docs/plan/"]).out, [`local ${repo}/docs/plan`]);
    assert.equal(fs.existsSync(path.join(repo, "docs")), false);
  });

  it("finds a wiki by absolute, home, relative and linked path", () => {
    fs.symlinkSync(wiki, path.join(repo, "docs"));
    for (const p of [wiki, `${wiki}/`, "~/my wiki", "../my wiki", "docs"]) assert.deepEqual(run([p]).out, [`external ${wiki}`], p);
  });

  it("does not take a sibling folder with the same prefix for the repo", () => {
    write(path.join(work, "repo-wiki/a.md"), "");
    assert.deepEqual(run(["../repo-wiki"]).out, [`external ${work}/repo-wiki`]);
  });

  it("refuses a missing, empty, linked-away or non-folder wiki without creating anything", () => {
    fs.mkdirSync(path.join(work, "empty"));
    fs.symlinkSync(path.join(work, "gone"), path.join(repo, "docs"));
    refused(["~/gone"], /폴더가 없습니다/);
    refused(["~/gone/project"], /폴더가 없습니다/);
    refused(["~/empty"], /비어 있습니다/);
    refused(["docs"], /링크가 가리키는/);
    refused(["docs/plan"], /링크가 가리키는/);
    for (const p of ["C:/wiki", "C:\\wiki", "$HOME/my wiki", "~nobody/wiki"]) refused([p], /찾을 수 없습니다|풀 수 없습니다/);
    refused(["~/my wiki/prd.md"], /폴더가 아닙니다/);
  });

  it("refuses a wiki it cannot write to", { skip: process.getuid?.() === 0 }, () => {
    fs.chmodSync(wiki, 0o555);
    try {
      refused([wiki], /쓸 수 없습니다/);
    } finally {
      fs.chmodSync(wiki, 0o755);
    }
  });

  it("creates only the last folder, and only with --init", () => {
    refused(["--init", "~/gone/project"], /만들 수 없습니다/);
    assert.deepEqual(run(["--init", "~/my wiki/new"]).out, [`external ${wiki}/new`]);
    assert.equal(fs.statSync(path.join(wiki, "new")).isDirectory(), true);
    assert.equal(run(["--init", "~/my wiki/new"]).status, 0);
  });

  it("reports an original left in the repo unless it is superseded", () => {
    write(path.join(repo, "docs/prd.md"), "---\nstatus: approved\n---\n");
    write(path.join(repo, "docs/mvp.md"), "---\nstatus: superseded\n---\n");
    write(path.join(repo, "docs/SECURITY.md"), "---\nstatus: approved\n---\n");
    assert.deepEqual(run([wiki]).out, [`external ${wiki}`, `duplicate ${repo}/docs/prd.md`]);
  });

  it("finds the same wiki from a linked worktree, and keeps repo folders in the worktree", () => {
    const tree = path.join(work, "deep/er/wt");
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", tree);
    fs.symlinkSync(wiki, path.join(repo, "linked"));
    for (const p of ["../my wiki", "linked"]) assert.deepEqual(run([p], tree).out, [`external ${wiki}`], p);
    for (const p of ["docs", `${repo}/docs`, `${tree}/docs`]) assert.deepEqual(run([p], tree).out, [`local ${tree}/docs`], p);
  });
});
