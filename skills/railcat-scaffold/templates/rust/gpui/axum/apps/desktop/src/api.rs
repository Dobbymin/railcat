//! The server client. These calls block: run them on the background executor, never on the UI thread.

use std::time::Duration;

use app_api::{HealthResponse, Status};
use app_core::health::HealthStatus;

const DEFAULT_BASE_URL: &str = "http://localhost:3000";
// Longer than the server's own database timeout, so its DOWN answer arrives.
const TIMEOUT: Duration = Duration::from_secs(3);

/// `API_BASE_URL` at run time, else the one set at build time, else the local server.
/// An app opened from Finder or the Start menu has no shell environment: set it for the release build.
pub fn base_url() -> String {
    std::env::var("API_BASE_URL").unwrap_or_else(|_| {
        option_env!("API_BASE_URL")
            .unwrap_or(DEFAULT_BASE_URL)
            .into()
    })
}

/// `GET /api/health`. An unreachable server, an error status or an unexpected body is `Down`.
pub fn health(base_url: &str) -> HealthStatus {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(TIMEOUT))
        .build()
        .into();
    let url = format!("{}/api/health", base_url.trim_end_matches('/'));
    let response = agent
        .get(&url)
        .call()
        .and_then(|mut response| response.body_mut().read_json::<HealthResponse>());
    HealthStatus::from_ok(matches!(
        response,
        Ok(HealthResponse { status: Status::Up })
    ))
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead as _, BufReader, Write as _};
    use std::net::TcpListener;

    use super::*;

    /// Answers one `GET /api/health` with a fixed response, any other request with 404.
    fn answer(response: &'static str) -> std::io::Result<String> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let url = format!("http://{}", listener.local_addr()?);
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                // read every header line: unread data at close can reset the connection
                let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
                let first = lines.next().unwrap_or_default();
                lines.take_while(|line| !line.is_empty()).for_each(drop);
                let response = if first.starts_with("GET /api/health ") {
                    response
                } else {
                    "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n"
                };
                let _ = stream.write_all(response.as_bytes());
            }
        });
        Ok(url)
    }

    #[test]
    fn reads_the_servers_answer() -> std::io::Result<()> {
        let up = answer(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 15\r\n\r\n{\"status\":\"UP\"}",
        )?;
        assert_eq!(health(&up), HealthStatus::Up);
        let down = answer(
            "HTTP/1.1 503 Service Unavailable\r\ncontent-length: 17\r\n\r\n{\"status\":\"DOWN\"}",
        )?;
        assert_eq!(health(&down), HealthStatus::Down);
        Ok(())
    }
}
