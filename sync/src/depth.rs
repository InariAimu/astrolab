use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{write::ZlibEncoder, Compression, Decompress, FlushDecompress, Status};
use std::io::Write;

const PREFIX: &str = "z1:";
pub const MAX_WORK_DEPTH: usize = 16 * 1024 * 1024;

pub fn depth_bytes(im: &Value) -> Result<Option<Vec<u8>>> {
    if im["depth"].is_null() && im["range"].is_null() && im["grid"].is_null() {
        return Ok(None);
    }
    let grid = &im["grid"];
    if !grid
        .as_array()
        .is_some_and(|a| a.len() == 2 && a.iter().all(|n| matches!(n.as_u64(), Some(1..=1024))))
    {
        return Err(format!("grid={grid}，宽高应为 1..=1024 的整数"));
    }
    let len = (grid[0].as_u64().unwrap() * grid[1].as_u64().unwrap() * 2) as usize;
    let range = &im["range"];
    if !range.as_array().is_some_and(|a| {
        a.len() == 2
            && a.iter().all(|n| matches!(n.as_u64(), Some(0..=65535)))
            && a[0].as_u64() <= a[1].as_u64()
    }) {
        return Err(format!(
            "range={range}，应为 0..=65535 的整数且下限不大于上限"
        ));
    }
    let depth = im["depth"]
        .as_str()
        .ok_or("depth 缺失或非字符串，应为 Base64 或 z1:Base64")?;
    let compressed = depth.strip_prefix(PREFIX);
    let payload = compressed.unwrap_or(depth);
    if payload.len() > 4 * 1024 * 1024 {
        return Err(format!(
            "depth 长度 {}，允许最多 4194304 个字符",
            payload.len()
        ));
    }
    let bytes = STANDARD
        .decode(payload)
        .map_err(|_| format!("depth 无效 Base64，期望解码后 {len} 字节"))?;
    if compressed.is_none() {
        if bytes.len() != len {
            return Err(format!(
                "depth 解码后 {} 字节，要求 {len} 字节",
                bytes.len()
            ));
        }
        return Ok(Some(bytes));
    }
    // One extra byte detects overflow. Require the checksum and the entire input to be consumed.
    let mut output = vec![0; len + 1];
    let mut decoder = Decompress::new(true);
    let status = decoder
        .decompress(&bytes, &mut output, FlushDecompress::Finish)
        .map_err(|_| format!("depth zlib 损坏，期望 {len} 字节"))?;
    if status != Status::StreamEnd
        || decoder.total_in() != bytes.len() as u64
        || decoder.total_out() != len as u64
    {
        return Err(format!(
            "depth 解压得到 {} 字节，要求单个完整 zlib 流且恰好 {len} 字节",
            decoder.total_out()
        ));
    }
    output.truncate(len);
    Ok(Some(output))
}

pub fn compress_depth(im: &mut Value) -> Result<()> {
    if let Some(bytes) = depth_bytes(im)? {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&bytes).map_err(|e| e.to_string())?;
        let data = encoder.finish().map_err(|e| e.to_string())?;
        im["depth"] = Value::String(format!("{PREFIX}{}", STANDARD.encode(data)));
    }
    Ok(())
}

// The atlas consumes little-endian UInt16 cells encoded as plain Base64.
pub fn expand_depth(work: &mut Value) -> Result<()> {
    let mut budget = MAX_WORK_DEPTH;
    let mut expand = |im: &mut Value| -> Result<()> {
        if let Some(data) = depth_bytes(im)? {
            budget = budget
                .checked_sub(data.len())
                .ok_or("作品 depth 解压后上限 16 MiB")?;
            im["depth"] = Value::String(STANDARD.encode(data));
        }
        Ok(())
    };
    expand(work)?;
    for im in work["variants"].as_array_mut().ok_or("缺少版本列表")? {
        expand(im)?;
    }
    Ok(())
}
