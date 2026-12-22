# Monorepo rules (railcat)

Turborepo + bun workspaces. Each app has its own `AGENTS.md`; read it before changing that app.

| Path | Package | Role |
|---|---|---|
| `apps/frontend` | `@PROJECT/frontend` | Frontend app |
| `apps/backend` | `@PROJECT/backend` | Backend API (`/api/*`) |
| `packages/shared` | `@PROJECT/shared` | Request/response schemas (zod) and types shared by apps |

## Commands (repo root)
| Purpose | Command |
|---|---|
| All checks | `bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e` |
| One app | `cd apps/frontend && bun run <script>` |
| Add a dependency to one app | `cd apps/backend && bun add <pkg>` |

Turbo builds `packages/*` before tasks that depend on them (`turbo.json` `dependsOn: ["^build"]`).

## MUST
- Put every API request/response shape used by both apps in `packages/shared/src/` as a zod schema + inferred type, exported from `packages/shared/src/index.ts`.
- Run `bun install` at the repo root only. One lockfile: `bun.lock` at the root.

## MUST NOT
- Import one app from another (`apps/frontend` ↔ `apps/backend`). Share through `packages/*`.
- Add lockfiles or `lefthook.yml` inside `apps/*` or `packages/*`.
- Name apps `web` / `api`. Use the role name (`frontend`, `backend`, `ai`).
