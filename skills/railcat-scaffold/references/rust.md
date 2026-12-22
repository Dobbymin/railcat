# Rust scaffolding

Status: the shared Cargo workspace base only. It has no runnable app yet, so do not offer Rust as a stack in the options table; run it only when the user asks for a Rust workspace.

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

1. `for t in lint typecheck test build; do bash scripts/rust.sh $t || break; done`
2. Boundary check: `cargo add axum -p app-core`, run `bash scripts/rust.sh lint`, confirm it fails with `crates/core must not depend on`, then restore `crates/core/Cargo.toml` and `Cargo.lock`.
3. MUST NOT weaken lints to pass.

## CI

`ci.yml` runs `scripts/rust.sh <task>` when the repo has `Cargo.toml` and no `package.json`. With both files it installs the Rust toolchain too, and `package.json` scripts MUST call `scripts/rust.sh`. Do not add `e2e` for a Rust-only repo.
