# Monorepo rules (railcat)

Turborepo + pnpm workspace. Each app has its own `AGENTS.md`; read it before changing that app.

| Path | Package | Role |
|---|---|---|
| `apps/frontend` | `@PROJECT/frontend` | Frontend app |
| `apps/backend` | `@PROJECT/backend` | Backend API (`/api/*`) |
| `packages/shared` | `@PROJECT/shared` | Request/response schemas (zod) and types shared by apps |

## Commands (repo root)
| Purpose | Command |
|---|---|
| All checks | `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm e2e` |
| One app | `pnpm --filter @PROJECT/frontend <script>` |
| Add a dependency to one app | `pnpm --filter @PROJECT/backend add <pkg>` |

Turbo builds `packages/*` before tasks that depend on them (`turbo.json` `dependsOn: ["^build"]`).

## MUST
- Put every API request/response shape used by both apps in `packages/shared/src/` as a zod schema + inferred type, exported from `packages/shared/src/index.ts`.
- Run `pnpm install` at the repo root only. One lockfile: `pnpm-lock.yaml` at the root.

## MUST NOT
- Import one app from another (`apps/frontend` ↔ `apps/backend`). Share through `packages/*`.
- Add `pnpm-workspace.yaml`, lockfiles, or `lefthook.yml` inside `apps/*` or `packages/*`.
- Name apps `web` / `api`. Use the role name (`frontend`, `backend`, `ai`).
