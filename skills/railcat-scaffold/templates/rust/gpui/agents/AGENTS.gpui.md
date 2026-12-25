
## GPUI (`apps/desktop`)
- MUST import GPUI through `gpui-kit` only (`gpui_kit::*`, `gpui_kit::component`). MUST NOT add `gpui` or `gpui-component` as a dependency.
- MUST define colors only in `apps/desktop/src/theme.rs`, from `docs/DESIGN.md`. In views, read them with `cx.theme()`.
- MUST NOT bump `gpui-kit` alone. Bump the whole `gpui-kit` family in `Cargo.lock` in its own PR; GPUI is pre-1.0.
