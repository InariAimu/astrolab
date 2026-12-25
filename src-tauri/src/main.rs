#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use anyhow::ensure;
use astrolab::*;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};

mod atlas;

fn err(e: anyhow::Error) -> String {
    if matches!(
        e.downcast_ref::<rusqlite::Error>()
            .and_then(|e| e.sqlite_error_code()),
        Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
    ) {
        return "等待本地数据库超时，请稍后重试本次操作。".into();
    }
    format!("{e:#}")
}

async fn database_task<T: Send + 'static>(
    task: impl FnOnce() -> anyhow::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
        .map_err(err)
}

fn view_data() -> anyhow::Result<Value> {
    let path = root()?;
    let mut c = db(&path, false)?;
    let c = c.transaction()?;
    let mut all = entities(&c)?;
    let sync = exchange::info(&c, &all)?;
    let mut prefs = json!({});
    for k in [
        "layers",
        "thumbnails",
        "mcp",
        "mcpWrite",
        "defaultDevice",
        "defaultSite",
        "selectedSiteId",
        "selectedWindowId",
        "sitesRevision",
        "captureRevision",
        "worksRevision",
    ] {
        prefs[k] = local(&c, k)?;
    }
    let stats = stats(&c)?;
    c.commit()?;
    for (key, work) in &mut all {
        if key.starts_with("works/") {
            *work = brief(work.take());
        }
    }
    let cmd = std::env::current_exe()?.with_file_name("astrolab-mcp.exe");
    let config = format!("[mcp_servers.astrolab]\ncommand = {}", json!(cmd));
    Ok(
        json!({"catalog":catalog(),"root":path,"config":config,"entities":all,"observationIds":capture::observation_ids(&all),"stats":stats,"prefs":prefs,"sync":sync}),
    )
}
#[tauri::command]
async fn capture_revision() -> Result<Value, String> {
    database_task(|| local(&db(&root()?, true)?, "captureRevision")).await
}
#[tauri::command]
async fn library() -> Result<Value, String> {
    database_task(view_data).await
}
#[tauri::command]
async fn save(key: String, value: Value) -> Result<(), String> {
    database_task(move || update(&mut db(&root()?, false)?, &key, value)).await
}
#[tauri::command]
async fn export_original(
    window: tauri::Window,
    id: String,
    locale: Option<String>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<bool> {
        ensure!(astrolab_sync::valid_id(&id), "无效的版本编号");
        let root = root()?;
        let rel: String =
            db(&root, true)?.query_row("SELECT path FROM images WHERE id=?1", [&id], |row| {
                row.get(0)
            })?;
        let ext = media::extension(&rel)?;
        let format = if ext == "webp" { "WebP" } else { "PNG" };
        let english = locale.as_deref() == Some("en");
        let original = if english { "Original" } else { "原图" };
        let Some(dest) = rfd::FileDialog::new()
            .set_parent(&window)
            .set_title(if english { "Export Original" } else { "导出原图" })
            .set_file_name(format!("{id}.{ext}"))
            .add_filter(format!("{format} {original}"), &[ext])
            .save_file()
        else {
            return Ok(false);
        };
        media::export(&root, &rel, &dest)?;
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
async fn save_sync_config(config: exchange::SyncConfig, token: String) -> Result<(), String> {
    database_task(move || exchange::save_config(&root()?, config, &token)).await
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
async fn resolve_conflict(key: String, remote: bool) -> Result<(), String> {
    database_task(move || exchange::resolve(&root()?, &key, remote)).await
}
#[tauri::command]
async fn compare_conflict(key: String) -> Result<Value, String> {
    database_task(move || exchange::compare(&db(&root()?, true)?, &key)).await
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            on_database_wait(move || {
                let _ = handle.emit("database-wait", ());
            });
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
            atlas::sky_preview,
            atlas::sky_grid,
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
