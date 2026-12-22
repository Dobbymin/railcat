pub mod modules;

use std::sync::Arc;

use axum::Router;
use utoipa::{OpenApi, openapi};
use utoipa_axum::router::OpenApiRouter;

use modules::health::{self, repository::HealthRepository};

#[derive(OpenApi)]
struct ApiDoc;

/// The router and the OpenAPI document built from the same route list.
pub fn app(health: Arc<dyn HealthRepository>) -> (Router, openapi::OpenApi) {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .merge(health::routes::router(health))
        .split_for_parts()
}
