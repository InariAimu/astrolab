//! Local manifest import. Only validated entity fields cross the sync boundary.
use super::*;
use anyhow::Context;
use astrolab_sync::{self as sync, hash, valid_id};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use tempfile::{NamedTempFile, TempPath};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    #[serde(default)]
    works: Vec<Value>,
    #[serde(default)]
    devices: Vec<Value>,
    #[serde(default)]
    sites: Vec<Value>,
    #[serde(default)]
    captures: Vec<Value>,
    #[serde(default)]
    local: Value,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    applied: bool,
    added: Vec<String>,
    updated: Vec<String>,
    assets: Vec<String>,
    conflicts: Vec<String>,
    issues: Vec<String>,
    sync_keys: Vec<String>,
    sync_files: BTreeSet<String>,
}

type Sources = BTreeMap<String, PathBuf>;

// A re-importable public manifest uses only content-addressed image paths.
// Match the portable snapshot's treatment of private observing sites.
pub fn export_manifest(c: &Connection) -> Result<Value> {
    let all = entities(c)?;
    validate_graph(&all).map_err(anyhow::Error::msg)?;
    let mut out = json!({"works":[],"devices":[],"sites":[],"captures":[]});
    for (key, value) in &all {
        let Some((kind, _)) = key.split_once('/') else {
            continue;
        };
        let mut row = value.clone();
        match kind {
            "devices" => {}
            "sites" if value["private"] == false => {}
            "captures" => {
                if value["siteId"]
                    .as_str()
                    .is_some_and(|id| all[&format!("sites/{id}")]["private"] != false)
                {
                    row.as_object_mut().unwrap().remove("siteId");
                }
            }
            "works" => {
                let mut main = row;
                row = json!({});
                for k in [
                    "id",
                    "name",
                    "order",
                    "seconds",
                    "times",
                    "variants",
                    "patches",
                    "targets",
                    "subjectType",
                    "observedAt",
                    "videoSessions",
                ] {
                    if let Some(v) = main.as_object_mut().unwrap().remove(k) {
                        row[k] = v;
                    }
                }
                if let Some(tags) = main.as_object_mut().unwrap().remove("mainTargets") {
                    main["targets"] = tags;
                }
                for image in
                    std::iter::once(&mut main).chain(row["variants"].as_array_mut().unwrap())
                {
                    let im = image.as_object_mut().unwrap();
                    im.remove("bytes");
                    im.remove("size");
                    let file = im.remove("path").context("缺少图片路径")?;
                    im.insert("file".into(), file);
                }
                row["main"] = main;
            }
            _ => continue,
        }
        out[kind].as_array_mut().unwrap().push(row);
    }
    Ok(out)
}

fn fields(item: &Value, allowed: &[&str]) -> Result<()> {
    for key in item.as_object().context("要求 JSON 对象")?.keys() {
        ensure!(
            allowed.contains(&key.as_str()),
            "不允许同步字段 {key}，私有索引请放在清单顶层 local"
        );
    }
    Ok(())
}

fn id_of<'a>(item: &'a Value, key: &str) -> Result<&'a str> {
    item[key]
        .as_str()
        .filter(|s| valid_id(s))
        .with_context(|| format!("无效的 {key}，要求 1..=128 个英数字、下划线或短横线"))
}

fn image(dir: &Path, mut im: Value, sources: &mut Sources) -> Result<Value> {
    fields(
        &im,
        &[
            "file",
            "src",
            "label",
            "frames",
            "kind",
            "seconds",
            "sky",
            "matrix",
            "solution",
            "n",
            "rms",
            "seed",
            "depth",
            "grid",
            "range",
            "role",
            "group",
            "targets",
            "orientation",
            "color",
            "imagingMethod",
            "selections",
        ],
    )?;
    let file = im
        .as_object_mut()
        .unwrap()
        .remove("file")
        .context("缺少 file")?;
    let source = dir.join(file.as_str().context("file 应为文件路径")?);
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    ensure!(
        matches!(ext.as_str(), "png" | "webp"),
        "不支持 .{ext}，只接受 PNG 或 WebP"
    );
    let bytes = media::read_bytes(&source)?;
    let img = media::decode(&bytes, &ext)?;
    let path = format!("assets/{}.{ext}", hash(&bytes));
    im["size"] = json!([img.width(), img.height()]);
    im["bytes"] = json!(bytes.len());
    im["path"] = json!(path);
    sync::compress_depth(&mut im).map_err(anyhow::Error::msg)?;
    sources.insert(path, source);
    Ok(im)
}

// Identical rows are retries. Never replace an existing projection or observation.
fn merge_work(
    dir: &Path,
    mut entry: Value,
    before: &Entities,
    sources: &mut Sources,
    report: &mut Report,
) -> Result<(String, Value)> {
    fields(
        &entry,
        &[
            "id",
            "name",
            "order",
            "seconds",
            "times",
            "patches",
            "main",
            "variants",
            "targets",
            "subjectType",
            "videoSessions",
            "observedAt",
        ],
    )?;
    let id = id_of(&entry, "id")?.to_owned();
    let key = format!("works/{id}");
    let old = before.get(&key);
    let mut work = old
        .cloned()
        .unwrap_or_else(|| json!({"id":id,"variants":[],"times":[]}));
    let obj = entry.as_object_mut().unwrap();
    if let Some(main) = obj.remove("main") {
        ensure!(
            main.get("src").is_none() && main.get("seconds").is_none(),
            "主图 ID 和 seconds 由作品指定"
        );
        let mut im = image(dir, main, sources).with_context(|| format!("版本 {id}"))?;
        // Main image metadata shares a row with the work. Keep both target lists.
        let image_fields = im.as_object_mut().unwrap();
        if let Some(tags) = image_fields.remove("targets") {
            obj.insert("mainTargets".into(), tags);
        }
        obj.append(image_fields);
    } else {
        ensure!(old.is_some(), "新作品 {id} 缺少 main");
    }
    if let Some(patches) = obj.get("patches") {
        for p in patches.as_array().context("patches 应为数组")? {
            fields(p, &["id", "name", "ra", "dec", "goal", "baseline"])?;
        }
    }
    for field in ["times", "videoSessions", "variants"] {
        let Some(rows) = obj.remove(field) else {
            continue;
        };
        if field == "videoSessions" && work.get(field).is_none() {
            work[field] = json!([]);
        }
        let list = work[field].as_array_mut().context("原作品数据异常")?;
        for row in rows
            .as_array()
            .with_context(|| format!("{field} 应为数组"))?
        {
            let (row_id, value, existing) = if field == "times" {
                ensure!(
                    row.as_array().is_some_and(|a| (7..=8).contains(&a.len())),
                    "times 要求 7 或 8 项的时段数组"
                );
                if let Some(tag) = row[7].as_str() {
                    ensure!(
                        !tag.contains(['/', '\\', ':']) && !tag.to_lowercase().contains(".fit"),
                        "times[7] 只能填写公开时间来源标签"
                    );
                }
                let ident = sync::session_id(&id, row);
                let found = list.iter().find(|r| sync::session_id(&id, r) == ident);
                (ident, row.clone(), found)
            } else if field == "videoSessions" {
                let id = id_of(row, "recordingId")?;
                (
                    id.to_owned(),
                    row.clone(),
                    list.iter().find(|r| r["recordingId"] == id),
                )
            } else {
                let src = id_of(row, "src")?;
                let im = image(dir, row.clone(), sources).with_context(|| format!("版本 {src}"))?;
                (src.to_owned(), im, list.iter().find(|r| r["src"] == src))
            };
            if let Some(prior) = existing {
                if prior != &value {
                    report.conflicts.push(format!("{key}/{field}/{row_id}"));
                }
            } else {
                list.push(value);
            }
        }
    }
    for (field, value) in obj {
        if field == "subjectType"
            && value == "deepSky"
            && old.is_some()
            && work.get(field).is_none()
        {
            continue; // Explicitly naming the legacy default is still a retry.
        }
        if old.is_some() && work.get(field) != Some(value) {
            report.conflicts.push(format!("{key}/{field}"));
        } else {
            work[field] = value.take();
        }
    }
    Ok((key, work))
}

fn capture(mut value: Value) -> Result<(String, Value)> {
    let id = if value.get("recordingId").is_some() {
        sync::video_capture_id(id_of(&value, "recordingId")?)
    } else {
        sync::capture_id(
            id_of(&value, "workId")?,
            value["start"].as_str().context("缺少 start")?,
            value["target"].as_str().context("缺少 target")?,
        )
    };
    ensure!(
        value.get("id").is_none_or(|v| v == &id),
        "观测 id 与时段不符"
    );
    value["id"] = json!(id);
    Ok((format!("captures/{id}"), value))
}

fn device(mut value: Value) -> Result<(String, Value)> {
    let key = format!("devices/{}", id_of(&value, "id")?);
    if value.get("active").is_none() {
        value["active"] = json!(true);
    }
    Ok((key, value))
}

fn prepare(
    root: &Path,
    dir: &Path,
    manifest: Manifest,
    before: &Entities,
    state: &sync::ClientState,
    report: &mut Report,
) -> Result<(Entities, Sources)> {
    ensure!(
        !manifest.works.is_empty()
            || !manifest.sites.is_empty()
            || !manifest.devices.is_empty()
            || !manifest.captures.is_empty(),
        "清单至少需要一项作品、地点、设备或拍摄记录"
    );
    let mut sources = Sources::new();
    let mut all = before.clone();
    let mut seen = BTreeSet::new();
    let mut records = Vec::new();
    for entry in manifest.works {
        let id = entry["id"].clone();
        records.push(
            merge_work(dir, entry, before, &mut sources, report)
                .with_context(|| format!("作品 {id}")),
        );
    }
    records.extend(manifest.devices.into_iter().map(device));
    records.extend(manifest.sites.into_iter().map(|value| {
        let id = id_of(&value, "id")?;
        let key = format!("sites/{id}");
        let mut site = capture::new_site(id);
        site.as_object_mut()
            .unwrap()
            .extend(value.as_object().unwrap().clone());
        Ok((key, site))
    }));
    records.extend(manifest.captures.into_iter().map(capture));
    for result in records {
        let (key, value) = match result {
            Err(e) => {
                report.issues.push(format!("{e:#}"));
                continue;
            }
            Ok(row) => row,
        };
        if !seen.insert(key.clone()) || state.conflicts.contains_key(&key) {
            report.conflicts.push(key);
            continue;
        }
        if let Err(e) = sync::validate_entity(&key, &Some(value.clone())) {
            report.issues.push(e);
            continue;
        }
        match before.get(&key) {
            Some(v) if v == &value => continue,
            Some(_) if !key.starts_with("works/") => {
                report.conflicts.push(key);
                continue;
            }
            Some(_) => report.updated.push(key.clone()),
            None => report.added.push(key.clone()),
        }
        all.insert(key, value);
    }
    if let Err(e) = validate_graph(&all) {
        if e.contains("重复") {
            report.conflicts.push(e);
        } else {
            report.issues.push(e);
        }
    }
    for rel in sources.keys() {
        let path = sync::client::local_path(root, &rel[7..]).map_err(anyhow::Error::msg)?;
        if path.try_exists()? {
            read_original(root, rel).with_context(|| format!("已有资产校验失败 {rel}"))?;
        } else {
            report.assets.push(rel.clone());
        }
    }
    if report.issues.is_empty() && report.conflicts.is_empty() {
        let pending = sync::mutations(&all, state);
        sync::client::check_batch(&pending).map_err(anyhow::Error::msg)?;
        for mutation in pending {
            if let Some(value) = mutation.value {
                for name in sync::blob_names(&mutation.key, &value).map_err(anyhow::Error::msg)? {
                    report.sync_files.insert(format!("assets/{name}"));
                }
            }
            report.sync_keys.push(mutation.key);
        }
    }
    Ok((all, sources))
}

// Take the write lock before publishing any file. TempPath guards cover only new,
// previously unreferenced files and stay armed until the SQLite commit succeeds.
fn execute(root: &Path, path: &Path, apply: bool, report: &mut Report) -> Result<()> {
    let path = path.canonicalize()?;
    let raw = std::fs::read(&path)?;
    let mut manifest: Manifest =
        serde_json::from_slice(raw.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&raw))?;
    let index = manifest.local.take();
    let work_count = manifest.works.len() as i64;
    let photo_count: i64 = manifest
        .works
        .iter()
        .map(|w| {
            i64::from(w.get("main").is_some())
                + w["variants"].as_array().map_or(0, |v| v.len() as i64)
        })
        .sum();
    let (before, state) = if root.join("astrolab.sqlite3").try_exists()? {
        let mut c = db(root, true)?;
        let tx = c.transaction()?;
        (entities(&tx)?, exchange::state(&tx)?)
    } else {
        (Entities::new(), sync::ClientState::default())
    };
    let (all, sources) = prepare(
        root,
        path.parent().context("清单路径无效")?,
        manifest,
        &before,
        &state,
        report,
    )?;
    if !apply || !report.issues.is_empty() || !report.conflicts.is_empty() {
        return Ok(());
    }

    let mut c = db(root, false)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    ensure!(
        entities(&tx)? == before && exchange::state(&tx)? == state,
        "预检后图库已改变，请重试"
    );
    let mut installed = Vec::new();
    for (rel, source) in &sources {
        let target = sync::client::local_path(root, &rel[7..]).map_err(anyhow::Error::msg)?;
        if target.try_exists()? {
            read_original(root, rel)?;
            continue;
        }
        let bytes = media::read_bytes(source)?;
        ensure!(hash(&bytes) == rel[7..71], "预检后源文件发生变化 {rel}");
        let referenced = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM images WHERE path=?1)",
            [rel],
            |r| r.get::<_, bool>(0),
        )?;
        let mut tmp = NamedTempFile::new_in(root.join("assets"))?;
        tmp.write_all(&bytes)?;
        tmp.as_file().sync_all()?;
        match tmp.persist_noclobber(&target) {
            Ok(_) if !referenced => installed.push(TempPath::try_from_path(target)?),
            Ok(_) => {}
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
                read_original(root, rel)?;
            }
            Err(e) => return Err(e.into()),
        }
    }
    persist(&tx, &all)?;
    let digest = hash(&raw);
    let added = tx.execute(
        "INSERT OR IGNORE INTO imports(source_hash,work_count,photo_count) VALUES(?1,?2,?3)",
        params![digest, work_count, photo_count],
    )?;
    if added > 0 {
        put_local(
            &tx,
            &format!("imports/{digest}"),
            &json!({"manifest":path,"files":sources,"local":index}),
        )?;
    }
    if !report.added.is_empty() || !report.updated.is_empty() || !installed.is_empty() {
        bump_revision(&tx, "captureRevision")?;
        if report.added.iter().any(|k| k.starts_with("sites/")) {
            bump_revision(&tx, "sitesRevision")?;
        }
        if report
            .added
            .iter()
            .chain(&report.updated)
            .any(|k| k.starts_with("works/"))
        {
            bump_revision(&tx, "worksRevision")?;
        }
    }
    tx.commit()?;
    for mut path in installed {
        path.disable_cleanup(true);
    }
    report.applied = true;
    Ok(())
}

pub fn run(root: &Path, path: &Path, apply: bool) -> Value {
    let mut report = Report::default();
    if let Err(e) = execute(root, path, apply, &mut report) {
        report.issues.push(format!("{e:#}"));
    }
    json!(report)
}
