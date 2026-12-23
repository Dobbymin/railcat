use std::{env, error::Error, sync::Arc};

use sqlx::postgres::PgPoolOptions;

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    // Local values only; real environment variables win.
    if let Err(error) = dotenvy::from_filename(".env.local")
        && !error.not_found()
    {
        return Err(error.into());
    }
    let database_url =
        env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is not set (see .env.example)")?;
    let port: u16 = match env::var("PORT") {
        Ok(value) => value.parse().map_err(|_| "PORT must be a port number")?,
        Err(_) => 3000,
    };

    let pool = PgPoolOptions::new().connect(&database_url).await?;
    // A rollback starts an older binary against a database that already has newer migrations.
    sqlx::migrate!()
        .set_ignore_missing(true)
        .run(&pool)
        .await?;

    let (router, _) = backend::app(Arc::new(pool));
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    println!("listening on {}", listener.local_addr()?);
    axum::serve(listener, router).await?;
    Ok(())
}
