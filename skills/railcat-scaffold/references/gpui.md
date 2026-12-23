# GPUI desktop app (Rust)

A single-window desktop app on [gpui-kit](https://gpui-kit.com), on top of the Cargo workspace base in [rust.md](rust.md). Config: `desktop: { stack: gpui }`, with `frontend` and `backend` null. A web frontend or a server in the same repo is not covered.

## Preconditions

- `cargo` and `rustup` MUST be available, as in rust.md. bun and Node.js are not needed.
- macOS: Xcode Command Line Tools. Full Xcode is not needed; GPUI compiles its Metal shaders at run time.
- Linux: the system packages below.
- Disk: the first build is large. Keep about 8 GB free.
- Same empty-repo and GitHub-flow rules as SKILL.md section 1. Issue title `[scaffold] 데스크톱 앱 생성`.

## Scaffold

```bash
bash <railcat-scaffold dir>/scripts/scaffold-gpui.sh .
```

It runs `scaffold-rust.sh`, then adds:

| Path | Content |
|---|---|
| `apps/desktop/` | Package and binary `desktop`: window setup (`main.rs`), view and its headless window test (`view.rs`), theme (`theme.rs`) |
| `Cargo.toml` | `apps/*` member, `gpui-kit` pinned to an exact version |
| `Cargo.lock` | Every `gpui-kit` family crate held at that version |
| `AGENTS.md` | GPUI rules |

Then write `DESIGN.md` (SKILL.md section 6) and map it to the theme.

## Verify

1. `(for t in lint typecheck test build; do bash scripts/rust.sh "$t" || exit 1; done)`
2. Boundary check: `cargo add gpui-kit@=<version in Cargo.toml> -p app-core`, run `bash scripts/rust.sh lint`, confirm it fails with `crates/core must not depend on`, then restore `crates/core/Cargo.toml` and `Cargo.lock`.
3. `cargo run -p desktop`: a window shows `Health` and an `UP` tag.
4. MUST NOT weaken lints to pass.

Then commit `chore: 데스크톱 앱 생성 (#N)`, including `Cargo.lock`, and continue with `/railcat:pr`.

## Theme

Colors come only from `apps/desktop/src/theme.rs`. Map the `DESIGN.md` token table there:

| `DESIGN.md` token | `theme.rs` |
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
