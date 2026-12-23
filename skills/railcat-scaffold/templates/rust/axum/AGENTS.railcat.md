
# axum rules (railcat)

Server: `apps/backend` (package and binary `backend`). Run it with `cargo run -p backend` from the repo root; it reads `.env.local`, migrates, then serves `/api/*`.

| Path | Role |
|---|---|
| `src/modules/<feature>/routes.rs` | Handlers, `#[utoipa::path]`, request and response types (health: `response.rs`), the feature's `OpenApiRouter` |
| `src/modules/<feature>/service.rs` | Use cases; no HTTP types |
| `src/modules/<feature>/repository.rs` | `sqlx` queries behind a trait |
| `src/lib.rs` | Merges every feature router into `app()` |
| `migrations/` | `NNNN_<name>.sql`, applied at startup |

## Commands (repo root)
| Purpose | Command |
|---|---|
| Local database | `docker run -d --name app-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app -p 127.0.0.1:5432:5432 postgres:17` |
| Update `openapi.json` after changing a route or the workspace version | `UPDATE_OPENAPI=1 cargo test -p backend --test openapi` |
| Update `.sqlx` after changing a query (DB running and migrated) | `DATABASE_URL=postgres://postgres:postgres@localhost:5432/app cargo sqlx prepare --workspace -- --all-targets` (needs `cargo install sqlx-cli`) |

## MUST
- Write queries with the `sqlx::query!` family and commit `.sqlx/` with the change. Builds use the cache, not a database.
- Commit `apps/backend/openapi.json`. `cargo test` fails when it is stale.

## MUST NOT
- Edit a migration that has already been applied. Add a new file.
