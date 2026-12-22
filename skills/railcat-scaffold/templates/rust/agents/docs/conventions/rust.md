---
type: convention
status: approved
updated: YYYY-MM-DD
---

# Rust conventions

| Path | Role | May depend on |
|---|---|---|
| `apps/<name>` | Binary: framework setup, input and output mapping | `crates/*`, frameworks |
| `crates/core` (`app-core`) | Domain types and logic | Framework-free crates |

- One module per domain concept: `crates/core/src/<concept>.rs`, exported from `lib.rs`.
- Errors: one enum per module that callers can match on. Apps map it to an HTTP status or a UI message.
- Tests: unit tests in a `#[cfg(test)] mod tests` block of the same file, integration tests in `<crate>/tests/`.
- Toolchain: pinned in `rust-toolchain.toml`. Upgrade it in its own PR, because a new clippy can add warnings.
