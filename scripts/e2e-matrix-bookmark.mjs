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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SCAFFOLD_MONO, argValue, assertFrontendBoundary, run, runJsChecks } from "./e2e/common.mjs";
import {
  GITHUB_TPL_DIR,
  SCAFFOLD_DEPLOY,
  commitAndMergePr,
  createIssue,
  createLabels,
  createSsh,
  deleteRepo,
  issueState,
  linkSubIssues,
  removeDeployment,
  runGuard,
  updateMain,
  uploadProject,
  writeDocs,
  writeRailcatConfig,
} from "./e2e/live.mjs";

const MATRIX = [
  { key: "vite-fsd", fe: "vite", structure: "fsd", port: "18081" },
  { key: "vite-4l", fe: "vite", structure: "four-layer", port: "18082" },
  { key: "next-fsd", fe: "next", structure: "fsd", port: "18083" },
  { key: "next-4l", fe: "next", structure: "four-layer", port: "18084" },
];

const onlyKey = argValue("--only");
const sshHost = argValue("--ssh-host", "nc");
const sshRun = createSsh(sshHost, 15);

const targets = onlyKey ? MATRIX.filter((m) => m.key === onlyKey) : MATRIX;
if (targets.length === 0) {
  console.error(`Unknown --only value "${onlyKey}". Expected one of: ${MATRIX.map((m) => m.key).join(", ")}`);
  process.exit(1);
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

    writeRailcatConfig(workDir);
    assert.equal(runGuard('git commit -m "chore: railcat 설정 추가"', workDir).status, 0);
    run("git", ["add", ".railcat"], { cwd: workDir });
    run("git", ["commit", "-m", "chore: railcat 설정 추가"], { cwd: workDir });
    assert.equal(runGuard("git push -u origin main", workDir).status, 0);
    run("git", ["push", "-u", "origin", "main"], { cwd: workDir });
    assert.equal(runGuard('git commit -m "chore: direct"', workDir).status, 2);

    log("2. Docs (idea/prd/mvp) + GitHub setup + PR");
    run("git", ["switch", "-c", "chore/init-docs"], { cwd: workDir });
    fs.cpSync(GITHUB_TPL_DIR, path.join(workDir, ".github"), { recursive: true });
    writeDocs(workDir, {
      idea: "# 미니 북마크 저장소",
      prd: "# PRD\n- FR-001 MUST 북마크 등록/조회/검색/삭제",
      mvp: "# MVP\n- T-001 북마크 CRUD API & UI",
    });
    createLabels(workDir);
    run("git", ["add", ".github", "docs"], { cwd: workDir });
    commitAndMergePr(workDir, "chore: 문서 및 GitHub 템플릿 추가", "초기 문서/템플릿");
    updateMain(workDir);

    log(`3. Scaffold monorepo (${item.fe} + ${item.structure} + nestjs)`);
    const scIssueNum = createIssue(workDir, "[chore] 모노레포 생성", "chore,HIGH", "모노레포 스캐폴딩");
    run("git", ["switch", "-c", `chore/${scIssueNum}-scaffold-monorepo`], { cwd: workDir });
    run("bash", [SCAFFOLD_MONO, item.fe, item.structure, "nestjs", "."], { cwd: workDir, stdio: "inherit" });

    assertFrontendBoundary(workDir, item.fe);
    runJsChecks(workDir);

    run("git", ["add", "-A"], { cwd: workDir });
    commitAndMergePr(workDir, `chore: 모노레포 생성 (#${scIssueNum})`, `Closes #${scIssueNum}`);
    updateMain(workDir);

    log("4. Implement Bookmark CRUD (shared + backend + frontend) & verify");
    const epicNum = createIssue(workDir, "[E-01] 미니 북마크 저장소", "feat,HIGH", "북마크 에픽");
    const featIssueNum = createIssue(
      workDir,
      "[T-001] 북마크 CRUD 구현",
      "feat,HIGH",
      `## 완료 조건\n- [ ] 북마크 등록/조회/검색/삭제\n\n## 상위 이슈\n#${epicNum}`
    );
    linkSubIssues(workDir, epicNum, [featIssueNum]);

    run("git", ["switch", "-c", `feat/${featIssueNum}-bookmark-crud`], { cwd: workDir });
    writeBookmarkFeature(workDir, projectName, item.fe);
    run("bunx", ["prisma", "generate"], { cwd: path.join(workDir, "apps", "backend") });
    for (const app of ["frontend", "backend"]) run("bunx", ["prettier", "--write", "."], { cwd: path.join(workDir, "apps", app) });

    runJsChecks(workDir);

    run("git", ["add", "-A"], { cwd: workDir });
    commitAndMergePr(
      workDir,
      `feat: 미니 북마크 CRUD 구현 (#${featIssueNum})`,
      `## 요약\n북마크 CRUD 구현\n\n## 관련 이슈\nCloses #${featIssueNum}`
    );
    updateMain(workDir);
    assert.equal(issueState(workDir, featIssueNum), "CLOSED");

    log(`5. Deploy to ssh ${sshHost}:${item.port} & verify live CRUD`);
    run("git", ["switch", "-c", "chore/deploy-setup"], { cwd: workDir });
    run("bash", [SCAFFOLD_DEPLOY, "on-merge", "."], { cwd: workDir });

    remoteDeployPrepared = true;
    uploadProject(sshRun, sshHost, { workDir, remoteDir, remoteEnv, dbPassword: "matrix_pg_pass" });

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
        removeDeployment(sshRun, { project: projectName, remoteDir, remoteEnv, port: item.port });
      } catch (err) {
        console.error(`[${item.key}] WARN remote cleanup: ${err.message}`);
      }
    }
    if (repoCreated && owner) {
      try {
        deleteRepo(`${owner}/${projectName}`);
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
