#!/usr/bin/env node
/**
 * Real 4-stack Tier 1 Monorepo Matrix E2E (Mini Bookmark CRUD + Real Docker Deploy on ssh nc):
 *   1. rc-bm-vite-fsd-<ts> (vite + fsd + nestjs) -> port 18081
 *   2. rc-bm-vite-4l-<ts>  (vite + four-layer + nestjs) -> port 18082
 *   3. rc-bm-next-fsd-<ts> (next + fsd + nestjs) -> port 18083
 *   4. rc-bm-next-4l-<ts>  (next + four-layer + nestjs) -> port 18084
 *
 * Usage: node scripts/e2e-matrix-bookmark.mjs [--only vite-fsd|vite-4l|next-fsd|next-4l] [--ssh-host nc]
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD_PATH = path.join(REPO_ROOT, "hooks", "guard-bash.mjs");
const SCAFFOLD_MONO = path.join(REPO_ROOT, "skills", "railcat-scaffold", "scripts", "scaffold-monorepo.sh");
const SCAFFOLD_DEPLOY = path.join(REPO_ROOT, "skills", "railcat-deploy", "scripts", "scaffold-deploy.sh");
const GITHUB_TPL_DIR = path.join(REPO_ROOT, "skills", "railcat-github", "templates", "github");

const MATRIX = [
  { key: "vite-fsd", fe: "vite", structure: "fsd", port: "18081" },
  { key: "vite-4l", fe: "vite", structure: "four-layer", port: "18082" },
  { key: "next-fsd", fe: "next", structure: "fsd", port: "18083" },
  { key: "next-4l", fe: "next", structure: "four-layer", port: "18084" },
];

const args = process.argv.slice(2);
const onlyIdx = args.indexOf("--only");
const onlyKey = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
const sshHostIdx = args.indexOf("--ssh-host");
const sshHost = sshHostIdx >= 0 ? args[sshHostIdx + 1] : "nc";

const targets = onlyKey ? MATRIX.filter((m) => m.key === onlyKey) : MATRIX;
if (targets.length === 0) {
  console.error(`Unknown --only value "${onlyKey}". Expected one of: ${MATRIX.map((m) => m.key).join(", ")}`);
  process.exit(1);
}

function run(cmd, cmdArgs, opts = {}) {
  const out = execFileSync(cmd, cmdArgs, {
    encoding: "utf8",
    stdio: opts.stdio ?? ["ignore", "pipe", "pipe"],
    cwd: opts.cwd,
    env: opts.env ?? process.env,
  });
  return (out ?? "").trim();
}

function runRaw(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    cwd: opts.cwd,
    input: opts.input,
    env: opts.env ?? process.env,
  });
}

function runGuard(command, cwd) {
  return runRaw(process.execPath, [GUARD_PATH], {
    cwd,
    input: JSON.stringify({ tool_input: { command }, cwd }),
  });
}

function sshRun(remoteCmd, opts = {}) {
  return run("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", sshHost, remoteCmd], opts);
}

function writeBookmarkFeature(workDir, projectName, fe) {
  // 1. packages/shared: Zod schemas for bookmarks
  const sharedBookmarkTs = `import { z } from "zod";

export const createBookmarkSchema = z.object({
  url: z.string().url(),
  title: z.string().min(1).max(120),
  tags: z.array(z.string().min(1)).default([]),
});

export const bookmarkSchema = z.object({
  id: z.number().int(),
  url: z.string(),
  title: z.string(),
  tags: z.array(z.string()),
  createdAt: z.string(),
});

export const bookmarkListSchema = z.array(bookmarkSchema);

export type CreateBookmarkInput = z.infer<typeof createBookmarkSchema>;
export type BookmarkDto = z.infer<typeof bookmarkSchema>;
`;
  fs.writeFileSync(path.join(workDir, "packages", "shared", "src", "bookmark.ts"), sharedBookmarkTs);
  fs.writeFileSync(
    path.join(workDir, "packages", "shared", "src", "index.ts"),
    'export * from "./health.js";\nexport * from "./bookmark.js";\n'
  );

  // 2. apps/backend: Prisma schema + migration + BookmarksModule
  const schemaPath = path.join(workDir, "apps", "backend", "prisma", "schema.prisma");
  const baseSchema = fs.readFileSync(schemaPath, "utf8");
  fs.writeFileSync(
    schemaPath,
    `${baseSchema.trim()}\n\nmodel Bookmark {\n  id        Int      @id @default(autoincrement())\n  url       String\n  title     String\n  tags      String[] @default([])\n  createdAt DateTime @default(now())\n}\n`
  );

  const migDir = path.join(workDir, "apps", "backend", "prisma", "migrations", "20261206000000_init");
  fs.mkdirSync(migDir, { recursive: true });
  fs.writeFileSync(
    path.join(migDir, "migration.sql"),
    `CREATE TABLE IF NOT EXISTS "Bookmark" (
  "id" SERIAL NOT NULL,
  "url" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Bookmark_pkey" PRIMARY KEY ("id")
);\n`
  );

  const bmDir = path.join(workDir, "apps", "backend", "src", "modules", "bookmarks");
  fs.mkdirSync(bmDir, { recursive: true });

  fs.writeFileSync(
    path.join(bmDir, "bookmarks.service.ts"),
    `import type { BookmarkDto, CreateBookmarkInput } from "@${projectName}/shared"
import { Injectable, NotFoundException } from "@nestjs/common"

import { PrismaService } from "../../core/database/prisma.service.js"

@Injectable()
export class BookmarksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query?: string): Promise<BookmarkDto[]> {
    const q = query?.trim().toLowerCase()
    const rows = await this.prisma.bookmark.findMany({ orderBy: { id: "desc" } })
    const mapped = rows.map((r) => ({
      id: r.id,
      url: r.url,
      title: r.title,
      tags: r.tags,
      createdAt: r.createdAt.toISOString(),
    }))
    if (!q) return mapped
    return mapped.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.url.toLowerCase().includes(q) ||
        b.tags.some((t) => t.toLowerCase().includes(q)),
    )
  }

  async create(input: CreateBookmarkInput): Promise<BookmarkDto> {
    const row = await this.prisma.bookmark.create({
      data: {
        url: input.url,
        title: input.title,
        tags: input.tags,
      },
    })
    return {
      id: row.id,
      url: row.url,
      title: row.title,
      tags: row.tags,
      createdAt: row.createdAt.toISOString(),
    }
  }

  async remove(id: number): Promise<{ deleted: true; id: number }> {
    const existing = await this.prisma.bookmark.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException(\`Bookmark #\${id} not found\`)
    await this.prisma.bookmark.delete({ where: { id } })
    return { deleted: true, id }
  }
}
`
  );

  fs.writeFileSync(
    path.join(bmDir, "bookmarks.controller.ts"),
    `import { createBookmarkSchema } from "@${projectName}/shared"
import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from "@nestjs/common"

import { BookmarksService } from "./bookmarks.service.js"

@Controller("bookmarks")
export class BookmarksController {
  constructor(private readonly bookmarks: BookmarksService) {}

  @Get()
  list(@Query("q") q?: string) {
    return this.bookmarks.list(q)
  }

  @Post()
  create(@Body() body: unknown) {
    const parsed = createBookmarkSchema.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.flatten())
    }
    return this.bookmarks.create(parsed.data)
  }

  @Delete(":id")
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.bookmarks.remove(id)
  }
}
`
  );

  fs.writeFileSync(
    path.join(bmDir, "bookmarks.module.ts"),
    `import { Module } from "@nestjs/common"

import { BookmarksController } from "./bookmarks.controller.js"
import { BookmarksService } from "./bookmarks.service.js"

@Module({
  controllers: [BookmarksController],
  providers: [BookmarksService],
})
export class BookmarksModule {}
`
  );

  fs.writeFileSync(
    path.join(workDir, "apps", "backend", "src", "app.module.ts"),
    `import { Module } from "@nestjs/common"

import { AppConfigModule } from "./core/config/config.module.js"
import { DatabaseModule } from "./core/database/database.module.js"
import { BookmarksModule } from "./modules/bookmarks/bookmarks.module.js"
import { HealthModule } from "./modules/health/health.module.js"

@Module({
  imports: [AppConfigModule, DatabaseModule, HealthModule, BookmarksModule],
})
export class AppModule {}
`
  );

  // 3. apps/frontend: shared/api/bookmarks.ts + HomePage.tsx
  fs.writeFileSync(
    path.join(workDir, "apps", "frontend", "src", "shared", "api", "bookmarks.ts"),
    `import {
  type BookmarkDto,
  type CreateBookmarkInput,
  bookmarkListSchema,
  bookmarkSchema,
} from "@${projectName}/shared"

export async function listBookmarks(q = ""): Promise<BookmarkDto[]> {
  const qs = q.trim() ? \`?q=\${encodeURIComponent(q.trim())}\` : ""
  const res = await fetch(\`/api/bookmarks\${qs}\`)
  if (!res.ok) throw new Error(\`Failed to list bookmarks (\${res.status})\`)
  return bookmarkListSchema.parse(await res.json())
}

export async function createBookmark(input: CreateBookmarkInput): Promise<BookmarkDto> {
  const res = await fetch("/api/bookmarks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error(\`Failed to create bookmark (\${res.status})\`)
  return bookmarkSchema.parse(await res.json())
}

export async function deleteBookmark(id: number): Promise<void> {
  const res = await fetch(\`/api/bookmarks/\${id}\`, { method: "DELETE" })
  if (!res.ok) throw new Error(\`Failed to delete bookmark (\${res.status})\`)
}
`
  );
  fs.writeFileSync(
    path.join(workDir, "apps", "frontend", "src", "shared", "api", "index.ts"),
    'export * from "./health"\nexport * from "./bookmarks"\n'
  );

  const homePagePath =
    fe === "vite"
      ? path.join(workDir, "apps", "frontend", "src", "pages", "home", "HomePage.tsx")
      : path.join(workDir, "apps", "frontend", "src", "views", "home", "HomePage.tsx");

  const useClient = fe === "next" ? '"use client"\n\n' : "";
  fs.writeFileSync(
    homePagePath,
    `${useClient}import { type FormEvent, useEffect, useState } from "react"
import type { BookmarkDto } from "@${projectName}/shared"

import { createBookmark, deleteBookmark, listBookmarks } from "@/shared/api"

export function HomePage() {
  const [items, setItems] = useState<BookmarkDto[]>([])
  const [query, setQuery] = useState("")
  const [url, setUrl] = useState("")
  const [title, setTitle] = useState("")
  const [tags, setTags] = useState("")
  const [error, setError] = useState("")

  async function refresh(q = query) {
    try {
      setError("")
      setItems(await listBookmarks(q))
    } catch (err) {
      setError(err instanceof Error ? err.message : "목록 조회 실패")
    }
  }

  useEffect(() => {
    let active = true
    listBookmarks("")
      .then((data) => {
        if (active) setItems(data)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "목록 조회 실패")
      })
    return () => {
      active = false
    }
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    try {
      setError("")
      const parsedTags = tags
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
      await createBookmark({ url, title, tags: parsedTags })
      setUrl("")
      setTitle("")
      setTags("")
      await refresh(query)
    } catch (err) {
      setError(err instanceof Error ? err.message : "등록 실패")
    }
  }

  async function handleDelete(id: number) {
    try {
      await deleteBookmark(id)
      await refresh(query)
    } catch (err) {
      setError(err instanceof Error ? err.message : "삭제 실패")
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6">
      <h1 className="text-2xl font-bold">미니 북마크 저장소</h1>
      <form onSubmit={handleSubmit} className="space-y-3 rounded border p-4">
        <input
          className="w-full rounded border px-3 py-2"
          placeholder="URL (https://...)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <input
          className="w-full rounded border px-3 py-2"
          placeholder="제목"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <input
          className="w-full rounded border px-3 py-2"
          placeholder="태그 (쉼표 구분)"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
        <button type="submit" className="rounded bg-black px-4 py-2 text-white">
          북마크 추가
        </button>
      </form>

      <div className="flex gap-2">
        <input
          className="flex-1 rounded border px-3 py-2"
          placeholder="검색어 입력"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" onClick={() => void refresh(query)} className="rounded border px-4 py-2">
          검색
        </button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="flex items-center justify-between rounded border p-3">
            <div>
              <a href={item.url} target="_blank" rel="noreferrer" className="font-medium underline">
                {item.title}
              </a>
              <p className="text-xs text-neutral-500">{item.tags.join(", ")}</p>
            </div>
            <button type="button" onClick={() => void handleDelete(item.id)} className="text-sm text-red-600">
              삭제
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}
`
  );
}

async function runMatrixItem(item, owner) {
  const ts = Date.now();
  const projectName = `rc-bm-${item.key}-${ts}`;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `railcat-mx-${item.key}-`));
  const workDir = path.join(tmpRoot, projectName);
  fs.mkdirSync(workDir, { recursive: true });

  const remoteDir = `/tmp/${projectName}`;
  const remoteEnv = `/tmp/${projectName}.env`;
  let repoCreated = false;
  let remoteDeployPrepared = false;

  const log = (msg) => console.log(`[${item.key}] ${msg}`);

  try {
    log(`1. Bootstrap GitHub private repo: ${projectName}`);
    run("git", ["init", "-b", "main"], { cwd: workDir });
    run("gh", ["repo", "create", projectName, "--private", "--source=.", "--remote=origin"], { cwd: workDir });
    repoCreated = true;

    fs.mkdirSync(path.join(workDir, ".railcat"), { recursive: true });
    fs.writeFileSync(
      path.join(workDir, ".railcat", "config.yaml"),
      `version: 1\ndocs: { path: docs }\ngithub: { autoMerge: true, requiredChecks: [lint, typecheck, test], parallel: 2 }\n`
    );
    assert.equal(runGuard('git commit -m "chore: railcat 설정 추가"', workDir).status, 0);
    run("git", ["add", ".railcat"], { cwd: workDir });
    run("git", ["commit", "-m", "chore: railcat 설정 추가"], { cwd: workDir });
    assert.equal(runGuard("git push -u origin main", workDir).status, 0);
    run("git", ["push", "-u", "origin", "main"], { cwd: workDir });
    assert.equal(runGuard('git commit -m "chore: direct"', workDir).status, 2);

    log("2. Docs (idea/prd/mvp) + GitHub setup + PR");
    run("git", ["switch", "-c", "chore/init-docs"], { cwd: workDir });
    fs.cpSync(GITHUB_TPL_DIR, path.join(workDir, ".github"), { recursive: true });
    fs.mkdirSync(path.join(workDir, "docs"), { recursive: true });
    fs.writeFileSync(
      path.join(workDir, "docs", "idea.md"),
      "---\ntype: idea\nstatus: approved\nversion: 1\nrelated: []\nupdated: 2026-12-06\n---\n\n# 미니 북마크 저장소\n"
    );
    fs.writeFileSync(
      path.join(workDir, "docs", "prd.md"),
      "---\ntype: prd\nstatus: approved\nversion: 1\nrelated: [docs/idea.md]\nupdated: 2026-12-06\n---\n\n# PRD\n- FR-001 MUST 북마크 등록/조회/검색/삭제\n"
    );
    fs.writeFileSync(
      path.join(workDir, "docs", "mvp.md"),
      "---\ntype: mvp\nstatus: approved\nversion: 1\nrelated: [docs/prd.md]\nupdated: 2026-12-06\n---\n\n# MVP\n- T-001 북마크 CRUD API & UI\n"
    );
    for (const [name, color] of [
      ["feat", "1D76DB"],
      ["chore", "C5DEF5"],
      ["HIGH", "B60205"],
    ]) {
      run("gh", ["label", "create", name, "--color", color, "--force"], { cwd: workDir });
    }
    run("git", ["add", ".github", "docs"], { cwd: workDir });
    run("git", ["commit", "-m", "chore: 문서 및 GitHub 템플릿 추가"], { cwd: workDir });
    run("git", ["push", "-u", "origin", "HEAD"], { cwd: workDir });
    const docsPr = run(
      "gh",
      ["pr", "create", "--title", "chore: 문서 및 GitHub 템플릿 추가", "--body", "초기 문서/템플릿"],
      { cwd: workDir }
    );
    run("gh", ["pr", "merge", docsPr, "--squash", "--delete-branch"], { cwd: workDir });
    run("git", ["switch", "main"], { cwd: workDir });
    run("git", ["pull"], { cwd: workDir });

    log(`3. Scaffold monorepo (${item.fe} + ${item.structure} + nestjs)`);
    const scIssueUrl = run(
      "gh",
      ["issue", "create", "--title", "[chore] 모노레포 생성", "--label", "chore,HIGH", "--body", "모노레포 스캐폴딩"],
      { cwd: workDir }
    );
    const scIssueNum = scIssueUrl.split("/").pop();
    run("git", ["switch", "-c", `chore/${scIssueNum}-scaffold-monorepo`], { cwd: workDir });
    run("bash", [SCAFFOLD_MONO, item.fe, item.structure, "nestjs", "."], { cwd: workDir, stdio: "inherit" });

    // Boundary violation check
    const layer2Target = item.fe === "vite" ? "@/pages/home" : "@/views/home";
    const boundaryFile = path.join(workDir, "apps", "frontend", "src", "shared", "lib", "__boundary-check.ts");
    fs.writeFileSync(boundaryFile, `export { HomePage } from "${layer2Target}";\n`);
    const bRes = runRaw("bun", ["run", "lint"], { cwd: path.join(workDir, "apps", "frontend") });
    fs.rmSync(boundaryFile, { force: true });
    assert.notEqual(bRes.status, 0, `${item.key}: boundary check must fail`);
    assert.match(bRes.stdout + bRes.stderr, /no-restricted-imports/);

    run("bun", ["run", "lint"], { cwd: workDir });
    run("bun", ["run", "typecheck"], { cwd: workDir });
    run("bun", ["run", "test"], { cwd: workDir });
    run("bun", ["run", "build"], { cwd: workDir });

    run("git", ["add", "-A"], { cwd: workDir });
    run("git", ["commit", "-m", `chore: 모노레포 생성 (#${scIssueNum})`], { cwd: workDir });
    run("git", ["push", "-u", "origin", "HEAD"], { cwd: workDir });
    const scPr = run(
      "gh",
      ["pr", "create", "--title", `chore: 모노레포 생성 (#${scIssueNum})`, "--body", `Closes #${scIssueNum}`],
      { cwd: workDir }
    );
    run("gh", ["pr", "merge", scPr, "--squash", "--delete-branch"], { cwd: workDir });
    run("git", ["switch", "main"], { cwd: workDir });
    run("git", ["pull"], { cwd: workDir });

    log("4. Implement Bookmark CRUD (shared + backend + frontend) & verify");
    const epicUrl = run(
      "gh",
      ["issue", "create", "--title", "[E-01] 미니 북마크 저장소", "--label", "feat,HIGH", "--body", "북마크 에픽"],
      { cwd: workDir }
    );
    const epicNum = epicUrl.split("/").pop();
    const featIssueUrl = run(
      "gh",
      [
        "issue",
        "create",
        "--title",
        "[T-001] 북마크 CRUD 구현",
        "--label",
        "feat,HIGH",
        "--body",
        `## 완료 조건\n- [ ] 북마크 등록/조회/검색/삭제\n\n## 상위 이슈\n#${epicNum}`,
      ],
      { cwd: workDir }
    );
    const featIssueNum = featIssueUrl.split("/").pop();
    const epicId = run("gh", ["issue", "view", epicNum, "--json", "id", "--jq", ".id"], { cwd: workDir });
    const featId = run("gh", ["issue", "view", featIssueNum, "--json", "id", "--jq", ".id"], { cwd: workDir });
    run(
      "gh",
      [
        "api",
        "graphql",
        "-f",
        "query=mutation($p:ID!,$c:ID!){addSubIssue(input:{issueId:$p,subIssueId:$c}){issue{number}}}",
        "-f",
        `p=${epicId}`,
        "-f",
        `c=${featId}`,
      ],
      { cwd: workDir }
    );

    run("git", ["switch", "-c", `feat/${featIssueNum}-bookmark-crud`], { cwd: workDir });
    writeBookmarkFeature(workDir, projectName, item.fe);
    run("bunx", ["prisma", "generate"], { cwd: path.join(workDir, "apps", "backend") });
    for (const app of ["frontend", "backend"]) run("bunx", ["prettier", "--write", "."], { cwd: path.join(workDir, "apps", app) });

    run("bun", ["run", "lint"], { cwd: workDir });
    run("bun", ["run", "typecheck"], { cwd: workDir });
    run("bun", ["run", "test"], { cwd: workDir });
    run("bun", ["run", "build"], { cwd: workDir });

    run("git", ["add", "-A"], { cwd: workDir });
    run("git", ["commit", "-m", `feat: 미니 북마크 CRUD 구현 (#${featIssueNum})`], { cwd: workDir });
    run("git", ["push", "-u", "origin", "HEAD"], { cwd: workDir });
    const featPr = run(
      "gh",
      [
        "pr",
        "create",
        "--title",
        `feat: 미니 북마크 CRUD 구현 (#${featIssueNum})`,
        "--body",
        `## 요약\n북마크 CRUD 구현\n\n## 관련 이슈\nCloses #${featIssueNum}`,
      ],
      { cwd: workDir }
    );
    run("gh", ["pr", "merge", featPr, "--squash", "--delete-branch"], { cwd: workDir });
    run("git", ["switch", "main"], { cwd: workDir });
    run("git", ["pull"], { cwd: workDir });
    assert.equal(run("gh", ["issue", "view", featIssueNum, "--json", "state", "--jq", ".state"], { cwd: workDir }), "CLOSED");

    log(`5. Deploy to ssh ${sshHost}:${item.port} & verify live CRUD`);
    run("git", ["switch", "-c", "chore/deploy-setup"], { cwd: workDir });
    run("bash", [SCAFFOLD_DEPLOY, "on-merge", "."], { cwd: workDir });

    remoteDeployPrepared = true;
    sshRun(`rm -rf "${remoteDir}" && mkdir -p "${remoteDir}"`);
    execFileSync(
      "bash",
      [
        "-c",
        `tar --exclude=node_modules --exclude=.git -cf - -C "${workDir}" . | ssh -o BatchMode=yes "${sshHost}" "tar -xf - -C '${remoteDir}'"`,
      ],
      { stdio: "inherit" }
    );

    const envContent = [
      "NODE_ENV=production",
      "PORT=3000",
      "POSTGRES_USER=app",
      "POSTGRES_PASSWORD=matrix_pg_pass",
      "POSTGRES_DB=app",
      "DATABASE_URL=postgresql://app:matrix_pg_pass@db:5432/app",
    ].join("\n");
    sshRun(`install -m 600 /dev/null "${remoteEnv}" && cat <<'EOF' > "${remoteEnv}"\n${envContent}\nEOF`);

    sshRun(
      `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${item.port}" HEALTH_TRIES=60 bash "${remoteDir}/deploy/deploy.sh"`,
      { stdio: "inherit" }
    );

    const feCode = sshRun(`curl -fsS -o /dev/null -w '%{http_code}' "http://localhost:${item.port}/"`);
    assert.equal(feCode, "200", `${item.key}: frontend GET / expected 200`);
    const healthJson = sshRun(`curl -fsS "http://localhost:${item.port}/api/health"`);
    assert.match(healthJson, /"status":"UP"/);

    // Live CRUD against PostgreSQL
    const createdJson = sshRun(
      `curl -fsS -X POST "http://localhost:${item.port}/api/bookmarks" ` +
        `-H "Content-Type: application/json" ` +
        `-d '{"url":"https://railcat.dev","title":"Railcat Docs","tags":["ai","dev"]}'`
    );
    const created = JSON.parse(createdJson);
    assert.ok(typeof created.id === "number", `${item.key}: created bookmark id missing`);

    const listAll = JSON.parse(sshRun(`curl -fsS "http://localhost:${item.port}/api/bookmarks"`));
    assert.equal(listAll.length, 1);
    assert.equal(listAll[0].title, "Railcat Docs");

    const searchHit = JSON.parse(sshRun(`curl -fsS "http://localhost:${item.port}/api/bookmarks?q=Railcat"`));
    assert.equal(searchHit.length, 1);

    const searchMiss = JSON.parse(sshRun(`curl -fsS "http://localhost:${item.port}/api/bookmarks?q=nomatch"`));
    assert.equal(searchMiss.length, 0);

    sshRun(`curl -fsS -X DELETE "http://localhost:${item.port}/api/bookmarks/${created.id}"`);
    const afterDel = JSON.parse(sshRun(`curl -fsS "http://localhost:${item.port}/api/bookmarks"`));
    assert.equal(afterDel.length, 0);

    log(`PASS: Live CRUD & UI verified on ${sshHost}:${item.port}`);
    return { key: item.key, status: "PASS", port: item.port };
  } finally {
    log("Cleanup: remote server, GitHub repo, and local temp dir");
    if (remoteDeployPrepared) {
      try {
        sshRun(
          `if [ -f "${remoteDir}/docker-compose.prod.yml" ]; then ` +
            `APP_ENV_FILE="${remoteEnv}" HTTP_PORT="${item.port}" BUN_VERSION=1 docker compose -f "${remoteDir}/docker-compose.prod.yml" down --remove-orphans || true; ` +
            `fi; ` +
            `docker ps -aq --filter "name=${projectName}-" | xargs -r docker rm -f >/dev/null 2>&1 || true; ` +
            `docker network rm "${projectName}_default" >/dev/null 2>&1 || true; ` +
            `docker volume rm "${projectName}_pgdata" >/dev/null 2>&1 || true; ` +
            `docker rmi "${projectName}-frontend:latest" "${projectName}-frontend:previous" "${projectName}-backend:latest" "${projectName}-backend:previous" >/dev/null 2>&1 || true; ` +
            `rm -rf "${remoteDir}" "${remoteEnv}"`
        );
      } catch (err) {
        console.error(`[${item.key}] WARN remote cleanup: ${err.message}`);
      }
    }
    if (repoCreated && owner) {
      try {
        run("gh", ["repo", "delete", `${owner}/${projectName}`, "--yes"]);
      } catch (err) {
        console.error(`[${item.key}] WARN GitHub delete: ${err.message}`);
      }
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run("gh", ["auth", "status"]);
const owner = run("gh", ["api", "user", "--jq", ".login"]);
sshRun("docker --version && docker compose version");

const results = [];
for (const item of targets) {
  console.log(`\n========================================\nRunning matrix stack: ${item.key} (port ${item.port})\n========================================`);
  results.push(await runMatrixItem(item, owner));
}

console.log("\n=== MATRIX SUMMARY ===");
for (const r of results) {
  console.log(`- ${r.key} (port ${r.port}): ${r.status}`);
}
