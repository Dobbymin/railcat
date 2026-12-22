
# Monorepo rules (railcat)

Turborepo + bun workspaces for JavaScript, one Cargo workspace for Rust. Each app has its own rules.

| Path | Package | Role |
|---|---|---|
| `apps/frontend` | `@PROJECT/frontend` | Frontend app (read `apps/frontend/AGENTS.md`) |
| `apps/backend` | `backend` (Cargo) | axum API (`/api/*`) |
| `tools/openapi-types` | `@PROJECT/openapi-types` | TypeScript type generator; keeps its own TypeScript 5 |

## Commands (repo root)
| Purpose | Command |
|---|---|
| All checks | `bun run lint && bun run typecheck && bun run test && bun run build`, then `bash scripts/rust.sh <task>` for the same four |
| Update the TS types after `openapi.json` changes | `bun run openapi:types` |
| Dev servers | `bun run dev` and, in another shell, `cargo run -p backend` |

## MUST
- Take API request and response types from `apps/frontend/src/shared/api/schema.d.ts`. Commit it; the frontend `test` fails when it is stale.
- Run `bun install` at the repo root only. One lockfile: `bun.lock` at the root.

## MUST NOT
- Hand-write a type the server already describes, or edit `schema.d.ts`.
- Add Node files to `apps/backend` or `crates/*`.
