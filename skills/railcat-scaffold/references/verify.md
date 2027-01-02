# Verify skill: railcat stacks

The procedure that creates and proves `.claude/skills/verify/` is the `railcat` skill's `references/verify.md`. Follow it with the tables below. It is used at the end of every scaffold, and to add the skill and the guide table to an existing repo.

For a repo scaffolded by railcat, fill the template's tables from the rows below. In its step 4, append `templates/project/AGENTS.guides.md` (relative to the railcat-scaffold SKILL.md) to the root `AGENTS.md` instead of the single line, unless `BEGIN:railcat-guides` is already there. Remove the rows whose file does not exist and will not be created (e.g. `docs/DESIGN.md` in a server-only repo). The run of the new skill is also the scaffold PR's 실행 검증.

## Start commands (railcat stacks)

`<project>` = the root folder name. Run from the repo root; in a single-app repo drop the `cd`. Pass every long-running command to `verify.sh start <name> '<command>'` as one string, environment variables included; the `docker run -d` line runs directly after `verify.sh container <project>-verify-db`. Leave out the processes the repo does not have.

| Process | Start command | Ready when |
|---|---|---|
| Database (NestJS, axum) | `docker run -d --rm --name <project>-verify-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app -p 127.0.0.1:55433:5432 postgres:17` | `docker exec <project>-verify-db pg_isready -h 127.0.0.1 -U postgres` succeeds |
| NestJS | `bun run build`, then `cd apps/backend`, `export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/app`, `bunx prisma migrate deploy` (once `prisma/migrations/` exists), `PORT=3000 node dist/main` | `curl -fsS localhost:3000/api/health` → `{"status":"UP"}` |
| axum | `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55433/app PORT=3000 cargo run -p backend` (migrates on start) | `curl -fsS localhost:3000/api/health` → `{"status":"UP"}` |
| Vite | `cd apps/frontend && bun run dev --port 5173 --strictPort` | `curl -fsS localhost:5173` answers |
| Next.js | `cd apps/frontend && bun run dev --port 3001` | `curl -fsS localhost:3001` answers |
| Vite SQLite | `bun run build`, then `DATABASE_URL=file:./data/verify.db PORT=4173 bun run start` | `curl -fsS localhost:4173/api/memos` answers |
| Next.js SQLite | `bun run build`, then `DATABASE_URL=file:./data/verify.db bun run start -p 3100` | `curl -fsS localhost:3100/api/memos` answers |
| Tauri | `bun run dev` (starts the UI on port 1420) | The window shows the home page |
| GPUI | `cargo run -p desktop` | The window shows the first view |

For SQLite use `DATABASE_URL=file:./data/verify.db` for the build and server, so verification does not touch user data. POST a memo, stop and restart the server with the same URL, and GET it to confirm persistence. For login apps, use `/login` instead of `/api/memos` for the ready check (the latter returns 401 without a session). Sign up, sign out, sign in, restart and confirm the memo remains; confirm a second user cannot see the first user's memo. See [login.md](login.md).

The PostgreSQL database is new on every run, so checks create the rows they need. With axum, both dev servers forward `/api` to port 3000, so the server MUST use that port.

## How to use each surface

| Surface | How |
|---|---|
| Web UI | A browser tool if the agent has one. Otherwise a temporary script `apps/frontend/test-results/verify.mjs` (ignored by git) that imports `chromium` from `@playwright/test`, does the steps, collects `console` errors and `pageerror`, and saves screenshots; open the screenshots and look at them |
| HTTP API | `curl -i` with valid, invalid and unauthorized input, then read the stored row with `docker exec <project>-verify-db psql -U postgres app -c "<query>"` |
| Desktop window (Tauri, GPUI) | Operate the real window with a screen-control tool. Headless and mocked tests do not count. Without such a tool: ask the user to do the listed steps and tell what they see; a parallel-mode worker reports `미실행` |

## Design file location

`DESIGN.md` belongs in `docs/DESIGN.md`. When the repo root has one, ask: "루트의 `DESIGN.md`를 `docs/DESIGN.md`로 옮길까요?". On yes, `git mv` it and update every reference (`git grep -n 'DESIGN\.md'`: `AGENTS.md`, `theme.rs`, docs). On no, leave it and write its real path in the guide table. Both exist → ask which one is current; MUST NOT merge or delete either silently.
