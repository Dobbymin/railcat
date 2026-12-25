# Tauri desktop app (Tier 1)

bun workspaces + Turborepo + Cargo workspace: a Vite UI (`apps/frontend`), a Tauri v2 shell (`apps/desktop`), domain logic in `crates/core`. No Next.js, no `packages/shared`. The scaffold does not add installers: see the [railcat-deploy desktop release guide](../../railcat-deploy/references/desktop-release.md). Certificate signing and auto-update are not covered.

## Preconditions

- SKILL.md section 1 (empty repo, GitHub flow, bun, Node.js), plus `cargo` and `rustup` ([rust.md](rust.md)).
- Tauri system dependencies: https://v2.tauri.app/start/prerequisites/ (macOS: Xcode Command Line Tools).

## Scaffold

```bash
bash <railcat-scaffold dir>/scripts/scaffold-tauri.sh <four-layer|fsd> <none|axum> .
```

The second argument is the server. With `none` the script runs the Rust base, writes the bun root, runs the Vite frontend scaffold into `apps/frontend`, adds `apps/desktop` with one example command (`greet`, used by the home page), and generates `apps/frontend/src/shared/api/bindings.ts` with `tauri-specta`. `tauri-specta` v2 is a release candidate, so it, `specta` and `specta-typescript` are pinned exactly.

With `axum` the script runs `scaffold-axum.sh` for the Rust base, `apps/backend` and the frontend monorepo ([axum.md](axum.md)), then adds the same desktop app. The home page also shows the server health (UP or DOWN).

For the git hook warning, follow SKILL.md section 3.

## Verify

1. Ask before downloading the Playwright browser (SKILL.md section 4).
2. JS first, because the Rust release build embeds `apps/frontend/dist`:
   ```bash
   bun run lint && bun run typecheck && bun run test && bun run build && bun run e2e
   ```
   ```bash
   (for t in lint typecheck test build; do bash scripts/rust.sh "$t" || exit 1; done)
   ```
3. `bun run dev` opens the window; the home page shows the greeting. E2E covers the Vite UI with `invoke` (and the HTTP API) mocked, not the real window.
4. With `axum`: no database is needed for checks or builds. Live check as in [axum.md](axum.md) step 3, with `cargo run -p backend` next to `bun run dev`.

## HTTP API (`axum`)

| Where | How the UI reaches the server |
|---|---|
| `bun run dev` | Vite proxies `/api` from port 1420 to the server on 3000 |
| Release build | `VITE_API_URL` from `apps/frontend/.env.production` (default `http://localhost:3000`) or the environment |

**Before a release build, set `VITE_API_URL` to the real server** (edit `.env.production`, or export it). The UI build (`bun run build`) and the Rust build (`scripts/rust.sh build`) must see the same value: run both in the same environment.

`VITE_API_URL` is an origin without a path or quotes. `bun run dev` ignores it and uses the proxy. Do not set it in `.env.production.local`: the desktop build fails. Vite embeds it in the UI and `apps/desktop/build.rs` adds exactly that origin to the CSP `connect-src`. The server allows CORS only from `tauri://localhost` (macOS, Linux) and `http://tauri.localhost` (Windows).

## CI

`ci.yml` installs the Linux system libraries when `apps/desktop/tauri.conf.json` exists. PR checks run on Ubuntu only. macOS and Windows run `test` and `build` on push to `main` and on manual runs (`workflow_dispatch`); do not add them to `github.requiredChecks`. Add `e2e` as in SKILL.md section 5.

Run SKILL.md section 10, then commit `chore: 데스크톱 앱 생성 (#N)` and continue with `/railcat:pr`.
