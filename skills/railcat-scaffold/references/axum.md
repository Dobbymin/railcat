# axum scaffolding

axum server with PostgreSQL through `sqlx`, standalone or in a monorepo with a Vite or Next.js frontend.

## Preconditions

- `cargo` and `rustup` ([rust.md](rust.md)). With a frontend also `bun` and Node.js (SKILL.md section 1).
- Docker, for the live check only.
- Same empty-repo and GitHub-flow rules as SKILL.md section 1.

## Scaffold

```bash
bash <railcat-scaffold dir>/scripts/scaffold-axum.sh <vite|next|none> <four-layer|fsd> .
```

`none` creates a Cargo workspace only, with no Node files; the structure argument is required but unused. `vite|next` adds bun workspaces and Turborepo.

The script:
1. Runs `scaffold-rust.sh` (Cargo workspace, `crates/core`, lints, checks).
2. Adds `apps/backend` (package and binary `backend`): `src/modules/health/{routes,response,service,repository}.rs`, `migrations/` applied at startup, `GET /api/health` → 200 `{"status":"UP"}` or 503 `{"status":"DOWN"}`, `openapi.json` from `utoipa`, the `.sqlx` query cache, `.env.example` (`DATABASE_URL`, `PORT`).
3. With a frontend: `apps/frontend` (`@<project>/frontend`), `tools/openapi-types` (generates `apps/frontend/src/shared/api/schema.d.ts`; separate package because the generator needs TypeScript 5), `getHealth()`, and a dev proxy of `/api` to `localhost:3000`. Next dev moves to port 3001.

Then handle the git hook warnings as in [rust.md](rust.md) (`none`) or SKILL.md section 3.

## Verify

1. `(for t in lint typecheck test build; do bash scripts/rust.sh "$t" || exit 1; done)`
2. With a frontend: `bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e` (ask before downloading the Playwright browser, SKILL.md section 4).
3. Optional live check (ask first; needs Docker): `docker run -d --name app-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app -p 127.0.0.1:5432:5432 postgres:17`, copy `.env.example` to `.env.local`, `cargo run -p backend`, then `curl -i localhost:3000/api/health` → 200. After `docker stop app-db` → 503.

No database is needed for checks or builds: queries compile against `.sqlx/` (`.cargo/config.toml` sets `SQLX_OFFLINE`), and tests replace the repository.

## Stale generated files

| File | Checked by | Regenerate |
|---|---|---|
| `apps/backend/openapi.json` | `cargo test` (`scripts/rust.sh test`); also stale after a version change | `UPDATE_OPENAPI=1 cargo test -p backend --test openapi` |
| `apps/frontend/src/shared/api/schema.d.ts` | frontend `test` | `bun run openapi:types` |
| `.sqlx/` | compile (`scripts/rust.sh typecheck`) | `cargo sqlx prepare --workspace -- --all-targets` with `DATABASE_URL` |

## CI and checks

`ci.yml` needs no change: it runs `scripts/rust.sh <task>` and, when `package.json` exists, `bun run <task>`. With a frontend, add `e2e` as in SKILL.md section 5; a standalone server MUST NOT add it. Run SKILL.md section 10, then commit `chore: BE 프로젝트 생성 (#N)` (or `chore: 모노레포 생성 (#N)`) and continue with `/railcat:pr`.

## Not included

TLS for the database connection (add a `tls-*` feature to `sqlx` for a managed database), CORS, graceful shutdown.
