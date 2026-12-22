//! `VITE_API_URL` is the one build-time setting for the API: Vite puts it in the UI, this puts it in the CSP.
use std::{env, error::Error, fs};

const ENV_FILE: &str = "../frontend/.env.production";
// Vite reads this one over ENV_FILE, so a URL here would reach the UI but not the CSP
const LOCAL_ENV_FILE: &str = "../frontend/.env.production.local";

fn main() -> Result<(), Box<dyn Error>> {
    println!("cargo:rerun-if-env-changed=VITE_API_URL");
    println!("cargo:rerun-if-changed={ENV_FILE}");
    // while the file is missing cargo reruns this script on every build, so creating it is noticed
    println!("cargo:rerun-if-changed={LOCAL_ENV_FILE}");
    let local = fs::read_to_string(LOCAL_ENV_FILE).unwrap_or_default();
    if local.lines().any(|line| {
        let line = line.trim_start();
        let line = line.strip_prefix("export ").unwrap_or(line);
        line.trim_start().starts_with("VITE_API_URL")
    }) {
        return Err("remove VITE_API_URL from apps/frontend/.env.production.local: set it in .env.production or the environment".into());
    }
    // same precedence as Vite: the environment wins over the file
    let url = match env::var("VITE_API_URL") {
        Ok(url) => url,
        Err(_) => fs::read_to_string(ENV_FILE)?
            .lines()
            .find_map(|line| line.strip_prefix("VITE_API_URL="))
            .ok_or("VITE_API_URL is not set in apps/frontend/.env.production")?
            .trim()
            .to_owned(),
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
