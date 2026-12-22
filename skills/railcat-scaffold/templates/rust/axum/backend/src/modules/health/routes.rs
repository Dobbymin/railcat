use std::sync::Arc;

use app_core::health::HealthStatus;
use axum::{Json, extract::State, http::StatusCode};
use serde::Serialize;
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

use super::{repository::HealthRepository, service};

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "UPPERCASE")]
enum Status {
    Up,
    Down,
}

#[derive(Serialize, ToSchema)]
struct HealthResponse {
    status: Status,
}

#[utoipa::path(
    get,
    path = "/api/health",
    responses(
        (status = 200, description = "Database reachable", body = HealthResponse),
        (status = 503, description = "Database unreachable", body = HealthResponse),
    )
)]
async fn health(
    State(repository): State<Arc<dyn HealthRepository>>,
) -> (StatusCode, Json<HealthResponse>) {
    let (code, status) = match service::check(repository.as_ref()).await {
        HealthStatus::Up => (StatusCode::OK, Status::Up),
        HealthStatus::Down => (StatusCode::SERVICE_UNAVAILABLE, Status::Down),
    };
    (code, Json(HealthResponse { status }))
}

pub fn router(repository: Arc<dyn HealthRepository>) -> OpenApiRouter {
    OpenApiRouter::new()
        .routes(routes!(health))
        .with_state(repository)
}
