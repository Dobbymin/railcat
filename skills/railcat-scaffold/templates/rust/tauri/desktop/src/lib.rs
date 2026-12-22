//! Tauri shell. Commands only translate between the UI and `app-core`.

use tauri_specta::{Builder, collect_commands};

/// Returns a greeting for `name`.
#[tauri::command]
fn greet(name: String) -> Result<String, String> {
    app_core::greeting::greet(&name).map_err(|error| error.to_string())
}

/// Register every command here: the invoke handler and the TS bindings come from this list.
fn builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new().commands(collect_commands![greet])
}

pub fn run() -> tauri::Result<()> {
    tauri::Builder::default()
        .invoke_handler(builder().invoke_handler())
        .run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use std::{env, error::Error, fs};

    use specta_typescript::Typescript;

    /// Fails when the committed bindings differ from the commands.
    /// `UPDATE_BINDINGS=1 cargo test -p desktop bindings` rewrites them.
    #[test]
    fn bindings_are_current() -> Result<(), Box<dyn Error>> {
        let committed = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../frontend/src/shared/api/bindings.ts"
        );
        if env::var("UPDATE_BINDINGS").as_deref() == Ok("1") {
            super::builder().export(Typescript::default(), committed)?;
            return Ok(());
        }
        let fresh = env::temp_dir().join(format!("bindings-{}.ts", std::process::id()));
        super::builder().export(Typescript::default(), &fresh)?;
        let expected = fs::read_to_string(&fresh)?;
        fs::remove_file(&fresh)?;
        assert!(
            fs::read_to_string(committed)?.replace("\r\n", "\n") == expected,
            "bindings.ts is stale: run `UPDATE_BINDINGS=1 cargo test -p desktop bindings` and commit it"
        );
        Ok(())
    }
}
