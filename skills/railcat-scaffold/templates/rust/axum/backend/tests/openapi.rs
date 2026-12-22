use std::{env, error::Error, fs, sync::Arc};

use backend::modules::health::repository::{HealthRepository, Ping};

struct NoDatabase;

impl HealthRepository for NoDatabase {
    fn ping(&self) -> Ping<'_> {
        Box::pin(async { Ok(()) })
    }
}

#[test]
fn openapi_json_is_up_to_date() -> Result<(), Box<dyn Error>> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/openapi.json");
    let (_, api) = backend::app(Arc::new(NoDatabase));
    let expected = api.to_pretty_json()? + "\n";
    if env::var("UPDATE_OPENAPI").as_deref() == Ok("1") {
        fs::write(path, &expected)?;
    }
    assert!(
        fs::read_to_string(path)? == expected,
        "openapi.json is stale: run `UPDATE_OPENAPI=1 cargo test -p backend --test openapi`"
    );
    Ok(())
}
