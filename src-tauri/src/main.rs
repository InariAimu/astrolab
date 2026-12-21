#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use anyhow::{ensure, Context};
use astrolab::*;
use serde_json::{json, Value};
use std::io::Write;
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
    for k in [
        "site",
        "origin",
        "layers",
        "mode",
        "thumbnails",
        "mcp",
        "mcpWrite",
        "defaultDevice",
        "captureRevision",
    ] {
        prefs[k] = local(&c, k)?;
    }
    let cmd = std::env::current_exe()?.with_file_name("astrolab-mcp.exe");
    let config = format!("[mcp_servers.astrolab]\ncommand = {}", json!(cmd));
    Ok(
        json!({"root":path,"config":config,"entities":all,"observationIds":capture::observation_ids(&all),"stats":stats(&c)?,"prefs":prefs,"sync":exchange::info(&c,&all)?}),
    )
}
#[tauri::command]
fn capture_revision() -> Result<Value, String> {
    root()
        .and_then(|path| local(&db(&path, true)?, "captureRevision"))
        .map_err(err)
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
async fn export_original(window: tauri::Window, id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<bool> {
        ensure!(astrolab_sync::valid_id(&id), "无效的版本编号");
        let root = root()?;
        let rel: String =
            db(&root, true)?.query_row("SELECT path FROM images WHERE id=?1", [&id], |row| {
                row.get(0)
            })?;
        let (bytes, _) = read_original(&root, &rel)?;
        let Some(dest) = rfd::FileDialog::new()
            .set_parent(&window)
            .set_title("导出原图")
            .set_file_name(format!("{id}.png"))
            .add_filter("PNG 原图", &["png"])
            .save_file()
        else {
            return Ok(false);
        };
        let dir = dest.parent().context("导出路径无效")?.canonicalize()?;
        ensure!(
            !dir.starts_with(root.canonicalize()?),
            "请选择图库数据目录以外的位置"
        );
        ensure!(
            dest.extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("png")),
            "请使用 .png 扩展名"
        );
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&bytes)?;
        file.persist(dest)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(err)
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
fn save_sync_config(config: exchange::SyncConfig, token: String) -> Result<(), String> {
    root()
        .and_then(|r| exchange::save_config(&r, config, &token))
        .map_err(err)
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
            capture_revision,
            save,
            export_original,
            check_library,
            sync_now,
            save_sync_config,
            compare_conflict,
            resolve_conflict
        ])
        .run(tauri::generate_context!())
        .expect("AstroLab");
}
