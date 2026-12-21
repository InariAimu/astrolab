use super::*;
use anyhow::{bail, Context};
use astrolab_sync::{hash, valid_id};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{collections::BTreeSet, fs, io::Write};

fn text(p: &Path) -> Result<String> {
    Ok(fs::read_to_string(p)
        .with_context(|| p.display().to_string())?
        .trim_start_matches('\u{feff}')
        .to_owned())
}
// SkyAtlas v1 emits simple, unquoted nine-column rows. Refuse ambiguous CSV.
fn rows(s: &str) -> Result<Vec<Vec<&str>>> {
    s.lines()
        .skip(1)
        .map(|line| {
            let r: Vec<_> = line.split(',').collect();
            ensure!(
                r.len() == 9 && !line.contains('"'),
                "非 SkyAtlas v1 表格行 {line}"
            );
            Ok(r)
        })
        .collect()
}
fn origin(src: &Path) -> Result<Value> {
    let p = src.join("app.js");
    if !p.is_file() {
        return Ok(Value::Null);
    }
    let js = text(&p)?;
    let Some(t) = js.split("load('site',{lat:").nth(1) else {
        return Ok(Value::Null);
    };
    let Some((a, b)) = t.split_once(",lon:") else {
        return Ok(Value::Null);
    };
    let lat = a.parse::<f64>()?;
    let lon = b.split(',').next().unwrap().parse::<f64>()?;
    ensure!(lat.abs() <= 90. && lon.abs() <= 180., "原机位坐标无效");
    Ok(json!({"lat":lat,"lon":lon,"source":"原机位","min":30,"twilight":-18,"eff":70}))
}
fn stage(
    src: &Path,
    root: &Path,
    im: &mut Value,
    id: &str,
    reg: &mut Vec<Vec<&str>>,
) -> Result<()> {
    ensure!(valid_id(id), "版本编号无效");
    let row = reg.remove(
        reg.iter()
            .position(|r| r[0] == id)
            .with_context(|| format!("registration.csv 缺少 {id}"))?,
    );
    for i in 0..2 {
        ensure!(
            (row[2 + i].parse::<f64>()? - im["sky"][i].as_f64().context("坐标缺失")?).abs() < 1e-10
                && im["size"][i] == row[7 + i].parse::<u32>()?,
            "{id} 坐标或尺寸不符"
        );
    }
    if !row[4].is_empty() || im.get("n").is_some() {
        ensure!(
            im["n"] == row[4].parse::<u32>()? && im["rms"] == row[5].parse::<f64>()?,
            "{id} 解算摘要不符"
        )
    }
    if let Some(kind) = im.get("kind") {
        ensure!(kind == row[6], "{id} 覆盖类型不符")
    }
    if let Some(depth) = im["depth"].as_str() {
        let buf = STANDARD.decode(depth)?;
        let (x, y) = (
            im["grid"][0].as_u64().context("网格宽")?,
            im["grid"][1].as_u64().context("网格高")?,
        );
        ensure!(
            x <= 180 && y <= 180 && x * y > 0 && buf.len() as u64 == x * y * 2,
            "{id} 深度长度不符"
        );
        let mut counts = buf
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]));
        ensure!(
            im["range"] == json!([counts.clone().min(), counts.by_ref().max()]),
            "{id} 深度范围不符"
        );
    }
    let path = src.join("images").join(format!("{id}.png"));
    let png = fs::read(&path).with_context(|| path.display().to_string())?;
    ensure!(png.len() <= astrolab_sync::MAX_BLOB, "PNG 过大");
    let decoded = image::load_from_memory_with_format(&png, image::ImageFormat::Png)?;
    ensure!(
        im["size"] == json!([decoded.width(), decoded.height()]),
        "{id} PNG 实际尺寸不符"
    );
    let digest = hash(&png);
    let rel = format!("assets/{digest}.png");
    let dest = root.join(&rel);
    if !dest.exists() {
        let mut tmp = tempfile::NamedTempFile::new_in(root.join("assets"))?;
        tmp.write_all(&png)?;
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(&dest)?;
    }
    ensure!(
        hash(&fs::read(&dest)?) == digest,
        "已有图片损坏，未覆盖 {}",
        dest.display()
    );
    im["path"] = json!(rel);
    im["bytes"] = json!(png.len());
    im["solution"] = json!(row[1]);
    im["kind"] = json!(row[6]);
    Ok(())
}
pub fn atlas(root: &Path, src: &Path) -> Result<Value> {
    let js = text(&src.join("WORKS.js"))?;
    let ob = text(&src.join("observations.csv"))?;
    let reg = text(&src.join("registration.csv"))?;
    let mut times = rows(&ob)?;
    let mut projections = rows(&reg)?;
    let mut works: Vec<Value> = serde_json::from_str(
        js.trim()
            .strip_prefix("window.WORKS=")
            .and_then(|s| s.strip_suffix(';'))
            .context("仅支持 SkyAtlas 数据赋值文件")?,
    )?;
    let names: Value = serde_json::from_str(include_str!("names.json"))?;
    let mut c = db(root, false)?;
    let mut imported = Entities::new();
    let mut ids = BTreeSet::new();
    let mut missing = vec![];
    for w in &works {
        for id in std::iter::once(&w["id"]).chain(
            w["variants"]
                .as_array()
                .context("缺少版本列表")?
                .iter()
                .map(|v| &v["src"]),
        ) {
            let id = id.as_str().context("缺少 ID")?;
            ensure!(
                valid_id(id) && ids.insert(id.to_string()),
                "图片 ID 无效或重复 {id}"
            );
            let path = src.join("images").join(format!("{id}.png"));
            if !path.is_file() {
                missing.push(path.display().to_string());
            }
        }
    }
    ensure!(
        missing.is_empty(),
        "缺少 {} 张图片\n{}",
        missing.len(),
        missing.join("\n")
    );
    let extras: Vec<_> = fs::read_dir(src.join("images"))?
        .collect::<std::io::Result<Vec<_>>>()?
        .into_iter()
        .map(|f| f.path())
        .filter(|p| {
            p.extension().is_some_and(|s| s.eq_ignore_ascii_case("png"))
                && !ids.contains(p.file_stem().unwrap().to_string_lossy().as_ref())
        })
        .collect();
    ensure!(extras.is_empty(), "存在未登记图片 {extras:?}");
    for (order, w) in works.iter_mut().enumerate() {
        let id = w["id"].as_str().context("图组编号")?.to_owned();
        let mut frame_secs = None;
        let kind = w["kind"].as_str().context("覆盖类型缺失")?.to_owned();
        for t in w["times"].as_array_mut().context("观测时段")? {
            let target = if id == "M52" && t[4] == "LP" {
                "NGC7635"
            } else {
                &id
            };
            let i = times
                .iter()
                .position(|r| r[0] == target && t[0] == r[1] && t[1] == r[2] && t[4] == r[6])
                .with_context(|| format!("observations.csv 时段不符 {id} {t}"))?;
            let r = times.remove(i);
            let n = r[3].parse::<u32>()?;
            let exp = r[5].parse::<u32>()?;
            ensure!(
                r[8] == kind
                    && n > 0
                    && t[2] == n
                    && t[3] == r[4].parse::<u32>()?
                    && exp % n == 0
                    && frame_secs.is_none_or(|x| x == exp / n),
                "{id} 帧数或曝光不符"
            );
            frame_secs = Some(exp / n);
            t.as_array_mut()
                .context("时段结构")?
                .extend([json!(exp), json!(target), json!(r[7])]);
        }
        // Do not propagate any unrecognized fields (e.g. site settings) into synced records.
        w.as_object_mut().unwrap().retain(|k, _| {
            matches!(
                k.as_str(),
                "id" | "times"
                    | "kind"
                    | "variants"
                    | "sky"
                    | "matrix"
                    | "size"
                    | "patches"
                    | "n"
                    | "rms"
                    | "seed"
                    | "depth"
                    | "grid"
                    | "range"
            )
        });
        if let Some(patches) = w.get_mut("patches").and_then(Value::as_array_mut) {
            for p in patches {
                p.as_object_mut().context("补拍点")?.retain(|k, _| {
                    matches!(
                        k.as_str(),
                        "id" | "name" | "ra" | "dec" | "goal" | "baseline"
                    )
                });
            }
        }
        w["seconds"] = json!(frame_secs);
        w["name"] = json!(names[&id].as_str().unwrap_or(&id));
        w["order"] = json!(order);
        stage(src, root, w, &id, &mut projections)?;
        for v in w["variants"].as_array_mut().unwrap() {
            v.as_object_mut().context("版本")?.retain(|k, _| {
                matches!(
                    k.as_str(),
                    "sky" | "matrix" | "size" | "n" | "rms" | "seed" | "src" | "label" | "frames"
                )
            });
            let name = v["src"].as_str().unwrap().to_owned();
            stage(src, root, v, &name, &mut projections)?;
            v["seconds"] = json!(frame_secs);
        }
        imported.insert(format!("works/{id}"), w.clone());
    }
    ensure!(
        times.is_empty() && projections.is_empty() && !works.is_empty(),
        "表格存在未归属记录或没有作品"
    );
    let source =
        hash(format!("{js}\n{ob}\n{reg}\n{}", serde_json::to_string(&imported)?).as_bytes());
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut all = entities(&tx)?;
    let mut added = 0;
    for (key, body) in imported {
        if let Some(old) = all.get(&key) {
            if old != &body {
                bail!("同编号内容不同，已取消导入，保留原版本 {key}")
            }
        } else {
            all.insert(key, body);
            added += 1;
        }
    }
    persist(&tx, &all)?;
    if local(&tx, "origin")?.is_null() {
        put_local(&tx, "origin", &origin(src)?)?;
    }
    tx.execute(
        "INSERT OR IGNORE INTO imports(source_hash,work_count,photo_count) VALUES(?1,?2,?3)",
        params![source, works.len() as i64, ids.len() as i64],
    )?;
    let result = json!({"added":added,"unchanged":works.len()-added,"stats":stats(&tx)?});
    tx.commit()?;
    Ok(result)
}
