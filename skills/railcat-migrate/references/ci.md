# CI check for a migration

Part of [axum.md](axum.md); section numbers below are its sections. Copy `scripts/migrate-check.sh` (relative to the skill folder) to the repo's `scripts/migrate-check.sh`. It runs `gate` on every unit (until `lift`), builds the Rust server, and replays every recorded case. It exits 1 on any difference.

Add these steps to the end of the `check` job in `.github/workflows/ci.yml`. They belong to the existing required check `test`, so branch protection does not change.

```yaml
      # Rust migration: the port must answer like the recorded original
      - if: matrix.task == 'test'
        run: |
          docker run -d --name migrate-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app_test -p 127.0.0.1:55432:5432 postgres:17
          timeout 60 sh -c 'until docker exec migrate-db pg_isready -q -h 127.0.0.1 -U postgres -d app_test; do sleep 1; done'
          npm install -g rust-anything@6.3.0
      - if: matrix.task == 'test'
        env:
          DATABASE_URL: postgresql://postgres:postgres@127.0.0.1:55432/app_test
        run: |
          (cd <app> && <apply the original's schema, e.g. bunx prisma migrate deploy> && <build the original, e.g. bun run build>)
          bash scripts/migrate-check.sh <app> <app>/rust/app/Cargo.toml <binary>
```

- `<binary>`: `[[bin]] name` in `<app>/rust/app/Cargo.toml`.
- `migrate-check.sh` builds a debug binary to keep PR CI fast; section 7 manual verification reuses the release binary from `scripts/rust.sh build`.
- The runner needs a Rust toolchain. `ubuntu-latest` has one; the template's `rustup toolchain install` step runs only when the root has `Cargo.toml`.
- Dependencies of the original MUST be installed before these steps (the template's install step does it for `package.json` at the root).
- After section 7: `bash scripts/migrate-check.sh <app> Cargo.toml backend`.
- Commit `rust/app-cases/`, `rust/db/`, each crate's `Cargo.lock`, and `cases.jsonl`. Build output is ignored by the generated `.gitignore` files.
