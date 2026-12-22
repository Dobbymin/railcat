
# Rust rules (railcat)

Read `docs/conventions/rust.md` before adding a crate or module.

## Commands
| Purpose | Command |
|---|---|
| Lint (fmt, clippy, `crates/core` boundary) | `bash scripts/rust.sh lint` |
| Type check | `bash scripts/rust.sh typecheck` |
| Test | `bash scripts/rust.sh test` |
| Release build | `bash scripts/rust.sh build` |

## MUST
- Put domain logic in `crates/core` (`app-core`). Apps only translate between a framework and `app-core`.
- Declare shared dependency versions in the root `[workspace.dependencies]` and use `<dep>.workspace = true` in crates.
- Give every new crate `[lints] workspace = true`.
- Commit `Cargo.lock`.

## MUST NOT
- Depend on axum, tauri, or gpui from `crates/core`, directly or transitively. `scripts/rust.sh lint` fails on it.
- Use `unwrap`, `expect`, `panic!`, or `todo!` outside tests. Return `Result`.
- Add `#[allow(...)]` to pass lint without a comment that says why.
