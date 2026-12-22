use std::time::Duration;

use app_core::health::HealthStatus;

use super::repository::HealthRepository;

// A stopped or unreachable database must answer DOWN, not hang the health check.
const TIMEOUT: Duration = Duration::from_secs(2);

pub async fn check(repository: &dyn HealthRepository) -> HealthStatus {
    let result = tokio::time::timeout(TIMEOUT, repository.ping()).await;
    HealthStatus::from_ok(matches!(result, Ok(Ok(()))))
}
