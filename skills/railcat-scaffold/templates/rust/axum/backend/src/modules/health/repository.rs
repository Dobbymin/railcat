use std::{future::Future, pin::Pin};

use sqlx::PgPool;

pub type Ping<'a> = Pin<Box<dyn Future<Output = Result<(), sqlx::Error>> + Send + 'a>>;

/// Boxed future so routes can hold `Arc<dyn HealthRepository>` and tests can replace the database.
pub trait HealthRepository: Send + Sync {
    fn ping(&self) -> Ping<'_>;
}

impl HealthRepository for PgPool {
    fn ping(&self) -> Ping<'_> {
        Box::pin(async move {
            sqlx::query_scalar!(r#"SELECT 1 AS "one!""#)
                .fetch_one(self)
                .await?;
            Ok(())
        })
    }
}
