use std::{error::Error, sync::Arc};

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use backend::modules::health::repository::{HealthRepository, Ping};
use tower::ServiceExt;

struct FakeDatabase {
    up: bool,
}

impl HealthRepository for FakeDatabase {
    fn ping(&self) -> Ping<'_> {
        Box::pin(async move {
            if self.up {
                Ok(())
            } else {
                Err(sqlx::Error::PoolClosed)
            }
        })
    }
}

async fn get_health(up: bool) -> Result<(StatusCode, String), Box<dyn Error>> {
    let (router, _) = backend::app(Arc::new(FakeDatabase { up }));
    let request = Request::get("/api/health").body(Body::empty())?;
    let response = router.oneshot(request).await?;
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await?;
    Ok((status, String::from_utf8(body.to_vec())?))
}

#[tokio::test]
async fn answers_up_when_the_database_answers() -> Result<(), Box<dyn Error>> {
    let (status, body) = get_health(true).await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, r#"{"status":"UP"}"#);
    Ok(())
}

#[tokio::test]
async fn answers_503_when_the_database_fails() -> Result<(), Box<dyn Error>> {
    let (status, body) = get_health(false).await?;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body, r#"{"status":"DOWN"}"#);
    Ok(())
}
