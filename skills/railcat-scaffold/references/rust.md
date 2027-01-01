# Rust scaffolding

The shared Cargo workspace base. It has no runnable app by itself: run it only when the user asks for a Rust workspace. For a server use [axum.md](axum.md). For a desktop app use [tauri.md](tauri.md) or [gpui.md](gpui.md); both include this base.

## Preconditions

- `cargo` and `rustup` MUST be available. If missing, point the user to https://rustup.rs and stop.
- Same empty-repo and GitHub-flow rules as SKILL.md section 1. bun and Node.js are not needed.

## Scaffold

```bash
bash <railcat-scaffold dir>/scripts/scaffold-rust.sh .
```

The script writes the Cargo workspace, `crates/core` (package `app-core`), clippy and rustfmt checks (`scripts/rust.sh`), `rust-toolchain.toml` pinned to the current `rustc`, `lefthook.yml`, `AGENTS.md` rules, and `docs/conventions/rust.md`.

## Git hook

There is no Node, so lefthook is a system binary. On `WARN: lefthook not found`, ask before installing it (macOS: `brew install lefthook`; others: https://lefthook.dev/installation), then run `lefthook install`. If the user declines, CI still enforces the same checks. For the `core.hooksPath` warning, follow SKILL.md section 3 with `lefthook install --force`.

## Verify

1. `(for t in lint typecheck test build; do bash scripts/rust.sh "$t" || exit 1; done)`
2. Boundary check: `cargo add axum -p app-core`, run `bash scripts/rust.sh lint`, confirm it fails with `crates/core must not depend on`, then restore `crates/core/Cargo.toml` and `Cargo.lock`.
3. MUST NOT weaken lints to pass.
4. Finish with SKILL.md section 10.

## CI

`ci.yml` runs `scripts/rust.sh <task>` when the repo has `Cargo.toml`. With `package.json` too, each check runs the JS and the Rust part; keep `package.json` scripts JS-only. Do not add `e2e` for a Rust-only repo: that check fails.
