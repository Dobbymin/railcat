use axum::http::{HeaderValue, Method};
use tower_http::cors::CorsLayer;

/// Only the desktop app's release origins. `tauri dev` and the browser use the Vite proxy instead.
pub fn layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin([
            // macOS, Linux
            HeaderValue::from_static("tauri://localhost"),
            // Windows
            HeaderValue::from_static("http://tauri.localhost"),
        ])
        .allow_methods([Method::GET])
}
