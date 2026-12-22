use anyhow::{ensure, Context, Result};
use astrolab::{db, media, root};
use serde_json::Value;
use std::io::{Cursor, Write};
use std::path::Path;
use tauri::ipc::Response;

// Shared across iframe lifetimes. Leaving the atlas cannot cancel an in-progress decoder.
static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

fn preview(root: &Path, path: &str, edge: u32, refresh: bool) -> Result<Vec<u8>> {
    ensure!(
        matches!(edge, 64 | 256 | 512 | 1024 | 2048),
        "无效的贴图尺寸"
    );
    let name = astrolab_sync::blob_name(path).map_err(anyhow::Error::msg)?;
    let dir = root.join("lod-v1");
    let file = dir.join(format!("{}-{edge}.webp", &name[..64]));
    // Never follow a cache directory redirected outside the library. A read-only or
    // unavailable disk cache must not prevent the current frame from being rendered.
    let local = std::fs::create_dir_all(&dir).is_ok()
        && dir.canonicalize().ok() == Some(root.canonicalize()?.join("lod-v1"));
    if local && !refresh {
        if let Ok(meta) = file.symlink_metadata() {
            if meta.is_file() && meta.len() <= (edge as u64).pow(2) * 5 + 4096 {
                if let Ok(bytes) = std::fs::read(&file) {
                    return Ok(bytes);
                }
            }
        }
    }
    let (raw, _) = media::read_original(root, path)?;
    let img = media::decode(&raw, media::extension(path)?)?;
    drop(raw);
    let thumb = img.thumbnail(edge.min(img.width()), edge.min(img.height()));
    drop(img);
    let mut out = Cursor::new(Vec::new());
    thumb
        .into_rgba8()
        .write_to(&mut out, image::ImageFormat::WebP)?;
    let bytes = out.into_inner();
    if local {
        if let Ok(mut tmp) = tempfile::NamedTempFile::new_in(&dir) {
            if tmp.write_all(&bytes).is_ok() {
                let _ = tmp.persist(file);
            }
        }
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn sky_preview(path: String, edge: u32, refresh: bool) -> Result<Response, String> {
    let permit = DECODERS.acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        root().and_then(|dir| preview(&dir, &path, edge, refresh))
    })
    .await
    .map_err(|e| e.to_string())?
    .map(Response::new)
    .map_err(super::err)
}

fn grid(work: &str, id: &str, path: &str) -> Result<Vec<u8>> {
    let body: String = db(&root()?, true)?.query_row(
        "SELECT body FROM entities WHERE key=?1",
        [format!("works/{work}")],
        |row| row.get(0),
    )?;
    let item: Value = serde_json::from_str(&body)?;
    let im = if work == id {
        &item
    } else {
        item["variants"]
            .as_array()
            .and_then(|v| v.iter().find(|im| im["src"] == id))
            .context("版本不存在")?
    };
    ensure!(im["path"] == path, "图片已变更");
    astrolab_sync::depth_bytes(im)
        .map_err(anyhow::Error::msg)?
        .context("无曝光网格")
}

#[tauri::command]
pub async fn sky_grid(work: String, id: String, path: String) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || grid(&work, &id, &path))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
        .map_err(super::err)
}
