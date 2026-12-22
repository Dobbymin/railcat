
# Tauri app (railcat)

bun workspaces + Turborepo (JS) and a Cargo workspace (Rust).

| Path | Role |
|---|---|
| `apps/frontend` (`@@PROJECT/frontend`) | Vite UI; has its own `AGENTS.md` |
| `apps/desktop` (Cargo package `desktop`) | Tauri shell: commands and config |
| `crates/core` (`app-core`) | Domain logic |

| Purpose | Command (repo root) |
|---|---|
| Run the app | `bun run dev` |
| JS checks | `bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e` |
| Rust checks | `(for t in lint typecheck test build; do bash scripts/rust.sh "$t" \|\| exit 1; done)` |
| Update TS bindings | `UPDATE_BINDINGS=1 cargo test -p desktop bindings` |

Run `bun run build` before `bash scripts/rust.sh build`: the release binary embeds `apps/frontend/dist`.

## MUST
- Keep commands thin wrappers over `app-core` that return `Result`. Register each in `builder()` (`apps/desktop/src/lib.rs`), then update and commit the bindings.
- Call commands through `@/shared/api`, never `invoke` directly. Handle rejection: in a plain browser there is no Tauri.
- Keep `tauri-specta`, `specta` and `specta-typescript` pinned exactly; upgrade them together.

## MUST NOT
- Edit `apps/frontend/src/shared/api/bindings.ts` by hand.
- Put Rust commands in `package.json` `build`, `lint`, `typecheck` or `test` scripts: CI runs Rust through `scripts/rust.sh`.
