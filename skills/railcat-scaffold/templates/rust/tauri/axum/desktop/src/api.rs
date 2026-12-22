//! A release UI is served from a Tauri origin, so it calls the HTTP API cross-origin.
use tauri::{Context, Wry, utils::config::Csp};

/// Adds the API origin checked by build.rs to `connect-src`, the last directive in tauri.conf.json.
pub fn allow_api(mut context: Context<Wry>) -> Context<Wry> {
    if let Some(Csp::Policy(policy)) = &mut context.config_mut().app.security.csp {
        policy.push(' ');
        policy.push_str(env!("API_ORIGIN"));
    }
    context
}
