use anyhow::{ensure, Context, Result};
use astrolab_sync::{blob_name, hash, MAX_BLOB, MAX_PIXELS};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use serde_json::{json, Value};
use std::io::{Cursor, Read, Write};
use std::path::Path;

pub fn read_bytes(path: &Path) -> Result<Vec<u8>> {
    let f = std::fs::File::open(path)?;
    let len = f.metadata()?.len();
    ensure!(
        (1..=MAX_BLOB as u64).contains(&len),
        "bytes={len}，允许 1..={MAX_BLOB}"
    );
    let mut bytes = Vec::with_capacity(len as usize);
    f.take(MAX_BLOB as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 == len, "读取时原图大小发生变化");
    Ok(bytes)
}

pub fn decode(data: &[u8], ext: &str) -> Result<DynamicImage> {
    let format = image::guess_format(data).context("无法识别图片文件头")?;
    ensure!(
        matches!(
            (format, ext),
            (ImageFormat::Png, "png") | (ImageFormat::WebP, "webp")
        ),
        "文件格式 {format:?} 与 .{ext} 不符"
    );
    match format {
        ImageFormat::Png => ensure!(data.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82"), "PNG 尾部损坏"),
        ImageFormat::WebP => ensure!(
            data.len() >= 12
                && u32::from_le_bytes(data[4..8].try_into()?) as u64 + 8 == data.len() as u64,
            "WebP RIFF 长度不符"
        ),
        _ => unreachable!(),
    }
    let decoder = ImageReader::with_format(Cursor::new(data), format).into_decoder()?;
    let (w, h) = decoder.dimensions();
    ensure!(
        (1..=MAX_PIXELS).contains(&(w as u64 * h as u64)),
        "size={w}×{h}，允许 1..={MAX_PIXELS} 像素"
    );
    Ok(DynamicImage::from_decoder(decoder)?)
}

pub fn extension(rel: &str) -> Result<&str> {
    let name = blob_name(rel).map_err(anyhow::Error::msg)?;
    Ok(&name[65..])
}

pub fn read_original(root: &Path, rel: &str) -> Result<(Vec<u8>, String)> {
    let name = blob_name(rel).map_err(anyhow::Error::msg)?;
    let path = root.join(rel).canonicalize()?;
    ensure!(
        path.parent() == Some(root.canonicalize()?.join("assets").as_path()),
        "图片路径异常"
    );
    let raw = read_bytes(&path)?;
    let digest = hash(&raw);
    ensure!(digest == name[..64], "图片 SHA-256 校验失败");
    Ok((raw, digest))
}

pub fn check(root: &Path, im: &Value) -> Result<()> {
    let rel = im["path"].as_str().context("缺少图片路径")?;
    let (raw, _) = read_original(root, rel)?;
    ensure!(
        im["bytes"] == raw.len(),
        "bytes={}，文件实际为 {}",
        im["bytes"],
        raw.len()
    );
    let img = decode(&raw, extension(rel)?)?;
    ensure!(
        im["size"] == json!([img.width(), img.height()]),
        "size={}，实际为 {}×{}",
        im["size"],
        img.width(),
        img.height()
    );
    Ok(())
}

pub fn export(root: &Path, rel: &str, dest: &Path) -> Result<()> {
    let (bytes, _) = read_original(root, rel)?;
    let ext = extension(rel)?;
    let dir = dest.parent().context("导出路径无效")?.canonicalize()?;
    ensure!(
        !dir.starts_with(root.canonicalize()?),
        "请选择图库数据目录以外的位置"
    );
    ensure!(
        dest.extension()
            .is_some_and(|s| s.eq_ignore_ascii_case(ext)),
        "请使用 .{ext} 扩展名"
    );
    decode(&bytes, ext)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(&bytes)?;
    file.persist(dest)?;
    Ok(())
}
