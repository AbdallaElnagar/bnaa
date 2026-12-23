//! Benaa desktop shell (Phase 0).
//!
//! One Rust command only: prove the encrypted local database engine
//! (SQLCipher) is present in this build. No company data, no auth, no sync
//! yet — those are Phase 1, after the Phase 0 gate passes on Windows.
//! The Supabase service-role key must never be embedded in this app.

use serde::Serialize;

#[derive(Serialize)]
struct Phase0Status {
    app: &'static str,
    version: &'static str,
    sqlcipher_available: bool,
    cipher_version: Option<String>,
}

#[tauri::command]
fn phase0_status(app: tauri::AppHandle) -> Result<Phase0Status, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Phase 0 probe database with a throwaway key. Phase 1 replaces this
    // with a per-(user, organization) database whose key lives in Windows
    // Credential Manager.
    let path = dir.join("phase0-probe.db");
    let conn = benaa_local_db::open_encrypted(&path, "phase0-probe-key")
        .map_err(|e| e.to_string())?;
    let cipher_version =
        benaa_local_db::cipher_version(&conn).map_err(|e| e.to_string())?;
    Ok(Phase0Status {
        app: "benaa-desktop",
        version: env!("CARGO_PKG_VERSION"),
        sqlcipher_available: cipher_version.is_some(),
        cipher_version,
    })
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![phase0_status])
        .run(tauri::generate_context!())
        .expect("error while running Benaa desktop");
}
