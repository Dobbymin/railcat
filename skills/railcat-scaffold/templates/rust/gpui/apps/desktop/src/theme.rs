//! The only place colors are defined. Values mirror the `docs/DESIGN.md` token table.

use std::rc::Rc;

use gpui_kit::component::{Colorize as _, Theme, ThemeConfig, ThemeMode, oklch};
use gpui_kit::{App, SharedString};

/// Corner radius in pixels.
const RADIUS: usize = 8;

/// An `oklch(lightness chroma hue)` token. The theme file format takes hex only.
fn token(lightness: f32, chroma: f32, hue: f32) -> Option<SharedString> {
    Some(oklch(lightness, chroma, hue).to_hex().into())
}

/// Applies the app theme. Call it after `gpui_kit::init`.
pub fn apply(cx: &mut App) {
    let mut config = ThemeConfig::default();
    config.name = "app".into();
    config.mode = ThemeMode::Light;
    config.radius = Some(RADIUS);
    config.radius_lg = Some(RADIUS);

    // Unset colors (hover, active, button and so on) are derived from these.
    let colors = &mut config.colors;
    colors.background = token(1.0, 0.0, 0.0);
    colors.foreground = token(0.2, 0.0, 0.0);
    colors.primary = token(0.55, 0.18, 260.0);
    colors.primary_foreground = token(0.98, 0.0, 0.0);
    colors.muted = token(0.96, 0.0, 0.0);
    colors.muted_foreground = token(0.5, 0.0, 0.0);
    colors.border = token(0.9, 0.0, 0.0);

    Theme::update(cx, |theme| theme.apply_config(&Rc::new(config)));
}
