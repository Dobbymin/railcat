# GPUI desktop app (Rust)

A single-window desktop app on [gpui-kit](https://gpui-kit.com), on top of the Cargo workspace base in [rust.md](rust.md). Config: `desktop: { stack: gpui }` with `frontend` null, and `backend` either null or `{ stack: axum, structure: feature-module, db: postgres-sqlx }`. A web frontend or a NestJS server in the same repo is not covered.

## Preconditions

- `cargo` and `rustup` MUST be available, as in rust.md. bun and Node.js are not needed.
- macOS: Xcode Command Line Tools. Full Xcode is not needed; GPUI compiles its Metal shaders at run time.
- Linux: the system packages below.
- Disk: the first build is large. Keep about 8 GB free.
- Same empty-repo and GitHub-flow rules as SKILL.md section 1. Issue title `[scaffold] 데스크톱 앱 생성`.

## Scaffold

```bash
# app only
bash <railcat-scaffold dir>/scripts/scaffold-gpui.sh .
```

```bash
# app and axum server
bash <railcat-scaffold dir>/scripts/scaffold-gpui.sh . axum
```

It runs `scaffold-rust.sh`, then adds:

| Path | Content |
|---|---|
| `apps/desktop/` | Package and binary `desktop`: window setup (`main.rs`), view and its headless window test (`view.rs`), theme (`theme.rs`) |
| `Cargo.toml` | `apps/*` member, `gpui-kit` pinned to an exact version |
| `Cargo.lock` | Every `gpui-kit` family crate held at that version |
| `AGENTS.md` | GPUI rules |

`axum` first runs `scaffold-axum.sh none` (server, database, checks: [axum.md](axum.md)), then adds:

| Path | Content |
|---|---|
| `crates/api/` | `app-api`: the `GET /api/health` response types, used by server and app |
| `apps/desktop/src/api.rs` | Blocking `ureq` client and the base URL |
| `apps/desktop/src/view.rs` | Asks the server every 5 s off the UI thread; `UP`, `DOWN` (also when unreachable), `...` before the first answer |

The app takes the server URL from `API_BASE_URL` at run time, else the value it had at build time, else `http://localhost:3000`; it does not load `.env.local`. An app opened from Finder or the Start menu has no shell environment, so set it before a release build: `API_BASE_URL=https://api.example.com bash scripts/rust.sh build`. `gpui-kit` ships only GPUI's `HttpClient` trait without an implementation, hence `ureq`.

Then write `docs/DESIGN.md` (SKILL.md section 6) and map it to the theme.

## Verify

1. `(for t in lint typecheck test build; do bash scripts/rust.sh "$t" || exit 1; done)`
2. Boundary check: `cargo add gpui-kit@=<version in Cargo.toml> -p app-core`, run `bash scripts/rust.sh lint`, confirm it fails with `crates/core must not depend on`, then restore `crates/core/Cargo.toml` and `Cargo.lock`.
3. `cargo run -p desktop`: a window shows `Health` and an `UP` tag. With `axum` it shows `Server health` and `DOWN` until the server runs: follow the live check in [axum.md](axum.md), and the tag turns `UP`.
4. MUST NOT weaken lints to pass.

Then run SKILL.md section 10 and commit `chore: 데스크톱 앱 생성 (#N)`, including `Cargo.lock`, and continue with `/railcat:pr`.

## Theme

Colors come only from `apps/desktop/src/theme.rs`. Map the `docs/DESIGN.md` token table there:

| `docs/DESIGN.md` token | `theme.rs` |
|---|---|
| Background `oklch(l c h)` | `colors.background = token(l, c, h)` |
| Foreground | `colors.foreground` |
| Accent / primary | `colors.primary` and `colors.primary_foreground` |
| Muted surface and text | `colors.muted`, `colors.muted_foreground` |
| Border | `colors.border` |
| Radius | `RADIUS` (whole pixels) |
| Font | `config.font_family = Some("Pretendard".into())` |
| Base font size | `config.font_size = Some(14.0)` (default 16) |

- `ThemeConfig` accepts hex only. An `oklch(...)` string is ignored without an error, so always go through `token()`.
- Change `ThemeConfig` and apply it. Setting `theme.colors.primary` directly leaves derived colors (hover, button) on the old value.
- A font MUST be installed on the machine or embedded with `cx.text_system().add_fonts(...)`.
- The theme is light only. For dark mode, apply a second config with `mode = ThemeMode::Dark` and switch with `Theme::change`.
- Spacing and motion are not theme fields: apply them in views with GPUI style methods.

## Testing

`#[gpui_kit::test]` renders views in a headless window; no display is needed. Give an element `.id(..)`, `.test_support()` and `.aria_label(..)` to read it from a test (`gpui_kit::test::TestWindowExt`). A label proves the value given to the view, not the pixels drawn, so look at the window after layout changes. Do not import `gpui_kit::*` in a test module: it shadows `#[test]`.

## Linux system packages

Ubuntu 24.04:

```bash
sudo apt-get update
sudo apt-get install -y gcc g++ clang libfontconfig-dev libwayland-dev libxkbcommon-x11-dev libx11-xcb-dev libvulkan1
```

The railcat `ci.yml` installs them when `apps/desktop/Cargo.toml` depends on `gpui-kit`. Change both lists together.

## Upgrading

GPUI is pre-1.0. Upgrade in its own PR: change the version in `Cargo.toml`, then run `cargo update -p <crate> --precise <version>` for `gpui-kit`, `gpui-component`, `gpui-kit-assets`, `gpui-component-macros` and `gpui-base`.

## Out of scope

The scaffold does not add installers, app icons or bundles: see the [railcat-deploy desktop release guide](../../railcat-deploy/references/desktop-release.md). Certificate signing and auto-update are not covered.
