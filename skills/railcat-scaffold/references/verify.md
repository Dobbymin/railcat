# Verify skill and guide files

Creates `.claude/skills/verify/SKILL.md` and the guide table in `AGENTS.md`. Used at the end of every scaffold, and to add both to an existing repo. The `railcat-github` merge gate (section 4) needs the verify skill.

## Create

1. Never overwrite. `.claude/skills/verify/SKILL.md` exists → keep it, compare it with the template, and offer the missing parts.
2. Copy the folder `templates/project/.claude/skills/verify/` (`SKILL.md` and `verify.sh`, relative to the railcat-scaffold SKILL.md) to the same path in the repo. One file per repo; add a nested `SKILL.md` (`apps/<app>/.claude/skills/verify/`, using the root `verify.sh`) only when an app cannot be checked together with the others.
3. Replace each `<!-- FILL -->` comment and its empty table:
   - Repo scaffolded by railcat: take the rows from the tables below.
   - Any other repo: find the commands in `package.json` scripts, `Makefile`, compose files, CI workflows and the README. Ask only what the repo cannot answer (e.g. a test account); MUST NOT write a secret value into the file.
4. Append `templates/project/AGENTS.guides.md` to the root `AGENTS.md` unless `BEGIN:railcat-guides` is already there. Remove the rows whose file does not exist and will not be created (e.g. `docs/DESIGN.md` in a server-only repo). Make sure `CLAUDE.md` contains `@AGENTS.md`.
5. Commit, then prove it: follow the new skill once from start to stop and correct every command that did not work as written. Fixing the skill afterwards makes a new commit; when only the skill changed, record it with `verify.sh skip`. For the scaffold PR this run is also its 실행 검증. Missing Docker, browser or display → say so now, because it will block automatic merges later.

## Start commands (railcat stacks)

`<project>` = the root folder name. Run from the repo root; in a single-app repo drop the `cd`. Pass every long-running command to `verify.sh start <name> '<command>'` as one string, environment variables included; the `docker run -d` line runs directly after `verify.sh container <project>-verify-db`. Leave out the processes the repo does not have.

| Process | Start command | Ready when |
|---|---|---|
| Database (NestJS, axum) | `docker run -d --rm --name <project>-verify-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app -p 127.0.0.1:55433:5432 postgres:17` | `docker exec <project>-verify-db pg_isready -h 127.0.0.1 -U postgres` succeeds |
| NestJS | `bun run build`, then `cd apps/backend`, `export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/app`, `bunx prisma migrate deploy` (once `prisma/migrations/` exists), `PORT=3000 node dist/main` | `curl -fsS localhost:3000/api/health` → `{"status":"UP"}` |
| axum | `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55433/app PORT=3000 cargo run -p backend` (migrates on start) | `curl -fsS localhost:3000/api/health` → `{"status":"UP"}` |
| Vite | `cd apps/frontend && bun run dev --port 5173 --strictPort` | `curl -fsS localhost:5173` answers |
| Next.js | `cd apps/frontend && bun run dev --port 3001` | `curl -fsS localhost:3001` answers |
| Tauri | `bun run dev` (starts the UI on port 1420) | The window shows the home page |
| GPUI | `cargo run -p desktop` | The window shows the first view |

The database is new on every run, so checks create the rows they need. With axum, both dev servers forward `/api` to port 3000, so the server MUST use that port.

## How to use each surface

| Surface | How |
|---|---|
| Web UI | A browser tool if the agent has one. Otherwise a temporary script `apps/frontend/test-results/verify.mjs` (ignored by git) that imports `chromium` from `@playwright/test`, does the steps, collects `console` errors and `pageerror`, and saves screenshots; open the screenshots and look at them |
| HTTP API | `curl -i` with valid, invalid and unauthorized input, then read the stored row with `docker exec <project>-verify-db psql -U postgres app -c "<query>"` |
| Desktop window (Tauri, GPUI) | Operate the real window with a screen-control tool. Headless and mocked tests do not count. Without such a tool: ask the user to do the listed steps and tell what they see; a parallel-mode worker reports `미실행` |

## Design file location

`DESIGN.md` belongs in `docs/DESIGN.md`. When the repo root has one, ask: "루트의 `DESIGN.md`를 `docs/DESIGN.md`로 옮길까요?". On yes, `git mv` it and update every reference (`git grep -n 'DESIGN\.md'`: `AGENTS.md`, `theme.rs`, docs). On no, leave it and write its real path in the guide table. Both exist → ask which one is current; MUST NOT merge or delete either silently.
