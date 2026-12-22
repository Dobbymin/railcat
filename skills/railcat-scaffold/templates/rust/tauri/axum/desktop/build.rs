//! `VITE_API_URL` is the one build-time setting for the API: Vite puts it in the UI, this puts it in the CSP.
use std::{env, error::Error, fs};

const ENV_FILE: &str = "../frontend/.env.production";
// Vite reads this one over ENV_FILE, so a URL here would reach the UI but not the CSP
const LOCAL_ENV_FILE: &str = "../frontend/.env.production.local";

/// What follows the key on a line that defines `VITE_API_URL`, in any form Vite reads.
fn definition(line: &str) -> Option<&str> {
    let line = line.trim_start();
    let line = match line.strip_prefix("export") {
        Some(rest) if rest.starts_with(char::is_whitespace) => rest.trim_start(),
        _ => line,
    };
    let rest = line.strip_prefix("VITE_API_URL")?;
    // not a longer key such as VITE_API_URL_OTHER
    (!rest.starts_with(|c: char| c.is_ascii_alphanumeric() || "_.-".contains(c))).then_some(rest)
}

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo:rerun-if-env-changed=VITE_API_URL");
    println!("cargo:rerun-if-changed={ENV_FILE}");
    // while the file is missing cargo reruns this script on every build, so creating it is noticed
    println!("cargo:rerun-if-changed={LOCAL_ENV_FILE}");
    let local = fs::read_to_string(LOCAL_ENV_FILE).unwrap_or_default();
    if local.lines().any(|line| definition(line).is_some()) {
        return Err("remove VITE_API_URL from apps/frontend/.env.production.local: set it in .env.production or the environment".into());
    }
    // same precedence as Vite: the environment wins over the file
    let url = match env::var("VITE_API_URL") {
        Ok(url) => url,
        Err(_) => {
            // Vite takes the last definition: with more than one, the CSP could get another value
            let file = fs::read_to_string(ENV_FILE)?;
            let lines: Vec<&str> = file
                .lines()
                .filter(|line| definition(line).is_some())
                .collect();
            match lines.as_slice() {
                [line] => line.strip_prefix("VITE_API_URL="),
                _ => None,
            }
            .ok_or(
                "apps/frontend/.env.production must have exactly one line `VITE_API_URL=<origin>`",
            )?
            .trim()
            .to_owned()
        }
    };
    // an origin only: anything else would widen or break the CSP
    let host = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"));
    if !host.is_some_and(|host| {
        !host.is_empty()
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c))
    }) {
        return Err(format!("VITE_API_URL must be an origin like https://api.example.com, without quotes, got `{url}`").into());
    }
    println!("cargo:rustc-env=API_ORIGIN={url}");
    tauri_build::build();
    Ok(())
}
