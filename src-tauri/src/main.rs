#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use astrolab::*;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

fn err(e: anyhow::Error) -> String {
    format!("{e:#}")
}
fn view_data() -> anyhow::Result<Value> {
    let path = root()?;
    let mut c = db(&path, false)?;
    let c = c.transaction()?;
    let all = entities(&c)?;
    let mut prefs = json!({});
    for k in ["site", "origin", "layers", "mode", "thumbnails", "mcp"] {
        prefs[k] = local(&c, k)?;
    }
    let cmd = std::env::current_exe()?.with_file_name("astrolab-mcp.exe");
    let config = format!("[mcp_servers.astrolab]\ncommand = {}", json!(cmd));
    Ok(
        json!({"root":path,"config":config,"entities":all,"stats":stats(&c)?,"prefs":prefs,"sync":exchange::info(&c,&all)?}),
    )
}
#[tauri::command]
fn library() -> Result<Value, String> {
    view_data().map_err(err)
}
#[tauri::command]
fn save(key: String, value: Value) -> Result<(), String> {
    (|| update(&mut db(&root()?, false)?, &key, value))().map_err(err)
}
#[tauri::command]
async fn import_atlas(path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        root()
            .and_then(|r| import::atlas(&r, std::path::Path::new(&path)))
            .map_err(err)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn check_library() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        root().and_then(|r| verify(&r, &db(&r, true)?)).map_err(err)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn sync_now(
    url: String,
    device: String,
    token: String,
    remember: bool,
) -> Result<Value, String> {
    static BUSY: AtomicBool = AtomicBool::new(false);
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("正在同步".into());
    }
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            BUSY.store(false, Ordering::Release);
        }
    }
    let _g = Guard;
    exchange::run(&root().map_err(err)?, &url, &device, token, remember)
        .await
        .map_err(err)
}
#[tauri::command]
fn resolve_conflict(key: String, remote: bool) -> Result<(), String> {
    root()
        .and_then(|r| exchange::resolve(&r, &key, remote))
        .map_err(err)
}
#[tauri::command]
fn compare_conflict(key: String) -> Result<Value, String> {
    root()
        .and_then(|r| exchange::compare(&db(&r, true)?, &key))
        .map_err(err)
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = root()?;
            std::fs::create_dir_all(dir.join("assets"))?;
            app.asset_protocol_scope()
                .allow_directory(dir.join("assets"), false)?;
            tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("AstroLab")
            .theme(Some(tauri::Theme::Dark))
            .background_color(tauri::window::Color(28, 28, 30, 255))
            .center()
            .decorations(false)
            .inner_size(1380., 900.)
            .min_inner_size(1040., 720.)
            .data_directory(dir.join("webview"))
            .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library,
            save,
            import_atlas,
            check_library,
            sync_now,
            compare_conflict,
            resolve_conflict
        ])
        .run(tauri::generate_context!())
        .expect("AstroLab");
}
