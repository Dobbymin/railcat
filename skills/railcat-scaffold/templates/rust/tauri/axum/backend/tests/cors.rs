use std::{error::Error, sync::Arc};

use axum::{body::Body, http::Request};
use backend::modules::health::repository::{HealthRepository, Ping};
use tower::ServiceExt;

struct NoDatabase;

impl HealthRepository for NoDatabase {
    fn ping(&self) -> Ping<'_> {
        Box::pin(async { Ok(()) })
    }
}

#[tokio::test]
async fn allows_only_the_desktop_origins() -> Result<(), Box<dyn Error>> {
    for (origin, allowed) in [
        ("tauri://localhost", true),
        ("http://tauri.localhost", true),
        ("http://localhost:1420", false),
        ("https://example.com", false),
    ] {
        let (router, _) = backend::app(Arc::new(NoDatabase));
        let request = Request::get("/api/health")
            .header("origin", origin)
            .body(Body::empty())?;
        let response = router.oneshot(request).await?;
        let header = response.headers().get("access-control-allow-origin");
        assert_eq!(header.is_some_and(|value| value == origin), allowed, "{origin}");
    }
    Ok(())
}
