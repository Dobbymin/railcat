---
name: railcat-scaffold
description: Scaffold a new railcat project — frontend (React + Vite or Next.js App Router, Tailwind v4 + shadcn/ui, 4-layer or FSD) or backend (NestJS + Prisma, or Rust axum + sqlx; feature modules, PostgreSQL), with oxlint (type-aware + layer boundaries), prettier, lefthook, tests, agent rules, a verify skill, and docs/DESIGN.md; or a desktop app (Tauri v2 or Rust GPUI). Use when the user runs /railcat:scaffold or asks to create or set up the frontend or backend of a new project.
---

# railcat-scaffold

Frontend (sections 2–7), backend (section 8), Turborepo monorepo with both (section 9), axum backend ([references/axum.md](references/axum.md); read it only when `backend.stack` is `axum`), Tauri desktop app ([references/tauri.md](references/tauri.md)), Rust desktop app with GPUI ([references/gpui.md](references/gpui.md)), Rust workspace base ([references/rust.md](references/rust.md); read it only when the user asks for Rust without an app). Frontend: official CLI first (`shadcn init` creates the Vite/Next app with Tailwind v4 and shadcn/ui), then the railcat overlay from `templates/frontend/` (relative to this SKILL.md) via `scripts/scaffold-frontend.sh`.

Every path, Tier 2 included, ends with section 10: a scaffold is finished only when the project was built and really run.

## Output language

Questions, reports, issue/PR text MUST be Korean. Code, paths, commands stay as-is.

## 1. Preconditions

First, before anything below, run `node <railcat skill dir>/scripts/audience.mjs get` and follow the "Audience mode" section of `<railcat skill dir>/SKILL.md` (`../railcat` next to this skill). Skip when already done in this project start.

0. This skill is the optional `scaffold` pack. When `packs.scaffold` is `false` in `.railcat/config.yaml`, or in `.railcat/local.yaml` which wins over it, stop and ask whether to turn it on; MUST NOT scaffold or change the value without a yes. A missing value does not block.
1. The repo MUST be empty except `.git`, `.github`, `.railcat`, `docs`, `README.md`, `LICENSE`, `AGENTS.md`, `CLAUDE.md`, `.gitignore`. Otherwise stop: scaffolding runs only on a new repo. Existing projects get docs, GitHub flow, and agent rules only; to move an existing server to Rust, use the `railcat-migrate` skill. The scripts also stop when a `docs/conventions/` file they write already exists, or a file they would write through is a symlink: ask before moving it.
2. Work through the railcat GitHub flow (`railcat-github` skill): create an issue `[scaffold] FE 프로젝트 생성` or `[scaffold] BE 프로젝트 생성` (type `chore`, ask first), branch, scaffold, commit, PR. MUST NOT scaffold on the default branch.
3. `bun` (`bun -v`) and Node.js (`node -v`) MUST be available. bun is only the package manager; apps run on Node. If bun is missing, point the user to https://bun.sh/docs/installation and stop. A standalone axum backend (no frontend) and a `gpui` desktop app need neither.
4. Run scripts with `bun run <script>`. `bun test` and `bun build` are bun built-ins, not the package scripts.

## 2. Options

Read [references/stack-choice.md](references/stack-choice.md) before asking; follow its audience rules and recommend from the approved idea or PRD.

Read `.railcat/config.yaml` → `repo.*`, `frontend.*`, `backend.*`, and `desktop.*`. Ask only missing values, in one round (numbered, with the recommended answer first so "응" accepts all):

| Option | Choices (default first) | Tier 1 |
|---|---|---|
| Package manager | `bun`, pnpm, npm, yarn, yarn berry | `bun` |
| Stack | `vite-react` (CSR), `next` (App Router, SSR), other | `vite-react`, `next` |
| CSS | `tailwind-shadcn`, css, scss, emotion, emotion-chakra, other | `tailwind-shadcn` |
| Design source | `doc` (docs/DESIGN.md), figma, stitch | `doc` |
| Structure | `four-layer`, `fsd`, `conventional` | `four-layer`, `fsd` |
| Backend | none, `nestjs`, `axum`, nestjs-fastify, fastapi, django, spring | `nestjs`, `axum` |
| Local data (frontend-only apps) | none, `sqlite-prisma` | none, `sqlite-prisma` |
| Login (SQLite apps) | none, `username-password` | none, `username-password` |
| Database (backend only) | `postgres-prisma` (axum: `postgres-sqlx`), mysql, drizzle, typeorm | `postgres-prisma`, `postgres-sqlx` (axum) |
| Desktop app | none, `tauri`, `gpui` | `tauri`, `gpui` |
| Repo layout (when both frontend and backend) | `turborepo`, bun-workspace, nx, separate repos | `turborepo` |

For non-developers, follow the no-technical-questions rule in [references/stack-choice.md](references/stack-choice.md); do not ask the options or side question below.

Ask "프론트엔드, 백엔드, 둘 다, 데스크톱 앱 중 무엇을 만들까요?" first; skip the options of a side that is not built.
A desktop app is its own repo (set `desktop`; do not ask the options above except those named here). Ask Tauri or GPUI, then whether it needs an `axum` server; on yes set `backend: { stack: axum, structure: feature-module, db: postgres-sqlx }`, else `backend` is null. Follow [references/tauri.md](references/tauri.md) (also ask the structure; `frontend.stack` is `vite-react`) or [references/gpui.md](references/gpui.md).

One side → single-app repo (sections 3 or 8). Both → monorepo (section 9).

Write the answers:

```yaml
repo: { layout: turborepo, packageManager: bun }                                         # layout: single when one side
frontend: { stack: vite-react, css: tailwind-shadcn, design: doc, structure: four-layer }   # or null
backend: { stack: nestjs, structure: feature-module, db: postgres-prisma }                  # or null
# axum: backend: { stack: axum, structure: feature-module, db: postgres-sqlx }
desktop: null                                                                             # or { stack: tauri } | { stack: gpui }
```

Set `frontend.db: sqlite-prisma` for local data; omit `frontend.db` when no data is stored. Never use it with a separate backend or a monorepo. Set `frontend.auth: username-password` for login with SQLite; otherwise omit `frontend.auth`.

If any choice is outside Tier 1, say (in Korean) that it is best-effort, then follow section 7 for it.

## 3. Scaffold (Tier 1)

```bash
bash <this skill dir>/scripts/scaffold-frontend.sh <vite|next> <four-layer|fsd> .
```

When `frontend.db` is `sqlite-prisma`, append the fourth argument `sqlite`: `bash <this skill dir>/scripts/scaffold-frontend.sh <vite|next> <four-layer|fsd> . sqlite`. MUST NOT add a database to an app that stores nothing. See [references/sqlite.md](references/sqlite.md).

For `frontend.auth: username-password`, append the fifth argument `login`: `bash <this skill dir>/scripts/scaffold-frontend.sh <vite|next> <four-layer|fsd> . sqlite login`. See [references/login.md](references/login.md). Existing apps cannot add login automatically.

`vite-react` → `vite`. The script:
1. Runs `bunx shadcn@latest init -t <vite|next> -b radix -p nova` in a temp dir and copies the result in.
2. Moves shadcn output into layers: `src/shared/ui/`, `src/shared/lib/utils.ts`, theme provider → `src/app/providers/`.
3. Replaces eslint with oxlint: `oxlint.config.ts` + `oxlint.boundaries.js` with the right `LAYERS` (typescript-eslint does not support TypeScript 7). Copies the overlay: prettier (+ `@trivago/prettier-plugin-sort-imports`), `lefthook.yml`, Vitest, Playwright smoke test, `.env.example`, `AGENTS.md` rules, `CLAUDE.md`, `docs/conventions/`.
4. Adds scripts `typecheck`, `test`, `e2e`, `format`, `prepare`; pins `packageManager` and `.nvmrc` (current Node LTS major).
5. Appends `.env.local`, `playwright-report/`, `test-results/` to `.gitignore`.

### Git hook

If the script prints `WARN: lefthook hook not installed`, the user has a global `core.hooksPath`. Ask:
"전역 `core.hooksPath`가 설정되어 있어 lefthook이 설치되지 않았어요. 이 레포에서만 `core.hooksPath`를 `.git/hooks`로 바꾸고 설치할까요?"
On yes:

```bash
git config --local core.hooksPath .git/hooks && bunx lefthook install --force
```

MUST NOT change global git config.

## 4. Verify

1. Ask before downloading the Playwright browser (~150 MB): `bunx playwright install chromium`.
2. Run and report each result:
   ```bash
   bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e
   ```
3. Boundary check: create `src/shared/lib/__boundary-check.ts` with `import { HomePage } from "@/<pages|views>/home"`, run `bun run lint`, confirm it fails with `no-restricted-imports` (`boundaries:` message), delete the file.
4. Any failure → fix before committing. MUST NOT weaken lint rules to pass.

## 5. CI and checks

1. In `.github/workflows/ci.yml`, add `e2e` to the matrix `task` list (template already installs Chromium when `task == 'e2e'`).
2. Add `e2e` to `github.requiredChecks` in `.railcat/config.yaml`.
3. If branch protection exists, offer to add `e2e` as a required check (same `gh api` command as `railcat-github` section 1, with every required check listed). Run only on yes.
4. Finish with section 10. Commit message: `chore: FE 프로젝트 생성 (#N)`.

## 6. Design

`frontend.design` (a `gpui` desktop app uses `doc` and maps the tokens as in [references/gpui.md](references/gpui.md)):

| Value | Action |
|---|---|
| `doc` | Follow [references/design.md](references/design.md) for catalog selection, `docs/DESIGN.md`, theme mapping and contrast checks. |
| `figma` | Tell the user how to connect the Figma MCP server; do not add it to config files. |
| `stitch` | Tell the user how to connect the Stitch MCP server; do not add it to config files. |

UI quality filter (all values): recommend antislop in During mode — `npx antislop-ai --mode during` (https://github.com/miqdadbadjuber/anti-slop). Run only if the user agrees.

A `DESIGN.md` already at the repo root: see "Design file location" in [references/verify.md](references/verify.md).

## 7. Tier 2 (adaptive, best-effort)

For choices outside Tier 1, frontend or backend:
1. Find the stack's official generator and read its current docs or `--help` before using it; flags and defaults change. No official generator → follow the official getting-started guide. Check that its required runtime version is installed. Missing → tell the user what to install and stop.
2. Generate into a new temp dir, never into the repo: `.` as a target can overwrite or refuse the files that are already there. Leave out the generator's `.git` and dependency folders when copying. Files the repo already has win: append the generated lines to `AGENTS.md` and `.gitignore`, and keep every other existing file.
3. Apply only the common layer: `AGENTS.md` rules and `docs/conventions/` adapted to the stack (frontend: from `templates/frontend/agents/`), `lefthook.yml` with the stack's own lint and format commands, `.env.example`, `.gitignore` entries. Without shadcn.
4. `conventional` frontend structure: `src/{routes,pages,components,hooks,apis,libs,utils,providers}`; skip `oxlint.boundaries.js`.
5. Run the stack's own lint, test and build commands. The build MUST pass: on a version conflict, use the versions the official docs pair together, never a skipped check.
6. Finish with section 10. Commit message as in section 5 or 8.
7. Tell the user which railcat checks are missing compared with Tier 1.

## 8. Backend (NestJS, Tier 1)

`axum`: skip this section and section 9 and follow [references/axum.md](references/axum.md), which covers the server alone and the monorepo with a frontend.

```bash
bash <this skill dir>/scripts/scaffold-backend.sh .
```

The script:
1. Runs `bunx @nestjs/cli@latest new` (NestJS defaults: ESM, Vitest) in a temp dir and copies it in.
2. Replaces the sample app with `src/core/config` (Zod env validation via `@nestjs/config`), `src/core/database` (`PrismaService` with `@prisma/adapter-pg`), `src/modules/health` (`GET /api/health` → `{"status":"UP"}`, 503 `{"status":"DOWN"}` when the DB fails).
3. Replaces Nest's `.oxlintrc.json` with `oxlint.config.ts` (type-aware, module boundaries), adds prettier sort-imports, lefthook, `prisma.config.ts` + `prisma/schema.prisma` (client generated into `src/core/database/generated/`, gitignored, regenerated on `postinstall`).
4. Appends railcat rules to `AGENTS.md`, writes `docs/conventions/nestjs.md`, `.env.example`, `.nvmrc`, `packageManager`.

Then:
1. Handle the git hook warning as in section 3.
2. Verify: `bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e`. Unit and e2e tests need no database (`PrismaService` is mocked; Vitest sets a dummy `DATABASE_URL`).
3. Boundary check: create `src/common/__boundary-check.ts` importing `../modules/health/health.service.js`, run `bun run lint`, confirm `no-restricted-imports` fails, delete it.
4. The mocked checks above do not start the server: section 10 does, with a real database.
5. CI: add `e2e` to the matrix and `github.requiredChecks` (section 5). The template skips Playwright install when `playwright.config.ts` is absent.
6. Finish with section 10. Commit message: `chore: BE 프로젝트 생성 (#N)`.

Tier 2 backends: follow section 7 with the official generator (`nest new` + `@nestjs/platform-fastify`, `uv init` for FastAPI, `django-admin startproject`, Spring Initializr).

## 9. Monorepo (Turborepo, Tier 1)

```bash
bash <this skill dir>/scripts/scaffold-monorepo.sh <vite|next|none> <four-layer|fsd> <nestjs|none> .
```

The script:
1. Writes the root: `package.json` (`turbo run <task>` scripts, `packageManager`, `workspaces` for `apps/*` and `packages/*`, `trustedDependencies`), `turbo.json`, `.nvmrc`, `.gitignore`, `AGENTS.md` (monorepo rules), `CLAUDE.md`.
2. Creates `packages/shared` (`@<project>/shared`): zod schemas + types, compiled to `dist/` (`tsc`). Turbo builds it before dependent tasks (`dependsOn: ["^build"]`).
3. Runs the frontend and backend scripts in monorepo mode (`RAILCAT_MONOREPO=1`) into `apps/frontend` (`@<project>/frontend`) and `apps/backend` (`@<project>/backend`). Apps get no lockfile, lefthook, or `.nvmrc` of their own.
4. Wires the shared schema: backend `HealthService.check()` returns `HealthResponse`; frontend `src/shared/api/health.ts` parses with `healthResponseSchema`.
5. Writes a root `lefthook.yml` with per-app jobs (`root: apps/<app>/`): oxlint, prettier, typecheck.

Then:
1. Handle the git hook warning as in section 3.
2. Verify at the root: `bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e`.
3. CI as in section 5 (`e2e` in matrix and `requiredChecks`). The template runs `bun run --if-present e2e:install`, which the root forwards to the frontend.
4. Finish with section 10. Commit message: `chore: 모노레포 생성 (#N)`.

Tier 2 layouts: `bun-workspace` = the same without turbo (root scripts become `bun run --filter '*' <task>`); `nx` and separate repos: tell the user they are best-effort and run the single-app scripts per app.

## 10. Build, run and record

Mocked tests, a passing build, or a process that only starts do not show that the project works. For every path, in this order:

1. The checks of the chosen path passed, the build included.
2. Follow the `railcat` skill's `references/verify.md` with the tables in [references/verify.md](references/verify.md): create `.claude/skills/verify/` and add the guide table to the root `AGENTS.md`.
3. Commit on the issue branch. The run accepts only committed files.
4. Run the new skill once. Ask before starting Docker or downloading an image. Look at each part that was generated:
   - Frontend: the home page in a browser, without console errors.
   - Server: `GET /api/health` → 200 `{"status":"UP"}` with a real database; `DOWN` is a failure. Tier 2: one real request to the generated app.
   - SQLite: POST a memo, stop and restart the server, then GET it and confirm it remains, using the separate verification database in [references/verify.md](references/verify.md).
   - SQLite with login: sign up, sign out, sign in, restart and confirm the memo remains; confirm a second user cannot see the first user's memo.
   - Desktop: the real window.
   - Rust base alone: it has no app. Record it with `verify.sh skip "실행할 앱 없음"`.
5. Report, and put the same lines in the PR body:

   ```
   생성 경로: <스택과 구조, Tier 1 | Tier 2>
   빌드: <명령 → 결과>
   실행: 통과 | 실패 | 미실행 | 해당 없음 (<본 것 또는 이유>)
   미확인: <확인하지 못한 것>
   ```
6. `실패` → fix, commit, run again. A part that could not run is `미실행`, never `통과`: say that the scaffold is not finished and what is needed, and do not merge. Otherwise continue with `/railcat:pr`.
