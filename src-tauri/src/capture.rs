use super::*;
use anyhow::{bail, Context};
use astrolab_sync::{
    session_id, valid_id, video_capture_id, CAPTURE_FIELDS, DEVICE_FIELDS, SITE_FIELDS,
};
use std::collections::BTreeMap;

pub fn observation_ids(all: &Entities) -> BTreeMap<String, Vec<String>> {
    all.iter()
        .filter_map(|(k, w)| {
            let id = k.strip_prefix("works/")?;
            Some((
                id.to_owned(),
                w["times"]
                    .as_array()?
                    .iter()
                    .map(|t| session_id(id, t))
                    .chain(
                        w["videoSessions"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|r| r["recordingId"].as_str().map(video_capture_id)),
                    )
                    .collect(),
            ))
        })
        .collect()
}

fn identity(work: &str, t: &Value) -> Value {
    json!({"id":session_id(work,t),"workId":work,"start":t[0],"target":t[6]})
}

// Only the original S50 snapshot is known to have a single instrument.
pub fn migrate(tx: &Connection, version: u32) -> Result<()> {
    tx.execute_batch(
        "DROP VIEW IF EXISTS capture_details; DROP VIEW images; DROP VIEW observations; DROP VIEW patches; DROP VIEW works;",
    )?;
    if version == 3 {
        // Only the views change. Leave entity JSON, local settings and sync baselines intact.
        tx.execute_batch(include_str!("schema.sql"))?;
        return Ok(());
    }
    tx.execute_batch("ALTER TABLE entities RENAME TO previous_entities;")?;
    tx.execute_batch(include_str!("schema.sql"))?;
    tx.execute_batch("INSERT INTO entities SELECT key,body FROM previous_entities; DROP TABLE previous_entities;")?;
    let mut all = entities(tx)?;
    let stats = stats(tx)?;
    if version == 1
        && stats["works"] == 16
        && stats["images"] == 21
        && stats["sessions"] == 26
        && stats["frames"] == 3910
        && stats["seconds"] == 39100
        && [
            "IC1805", "IC434", "M20", "M31", "M33", "M42", "M52", "NGC1502", "NGC2013", "NGC2403",
            "NGC2768", "NGC281", "NGC6888", "NGC6946", "NGC7293", "V743",
        ]
        .iter()
        .all(|id| all.contains_key(&format!("works/{id}")))
    {
        let mut additions = Entities::new();
        additions.insert(
            "devices/seestar-s50".into(),
            json!({"id":"seestar-s50","name":"Seestar S50","kind":"智能望远镜","active":true}),
        );
        for (k, w) in &all {
            let Some(work) = k.strip_prefix("works/") else {
                continue;
            };
            for t in w["times"].as_array().context("无观测记录")? {
                let mut capture = identity(work, t);
                capture["deviceId"] = json!("seestar-s50");
                additions.insert(format!("captures/{}", session_id(work, t)), capture);
            }
        }
        all.extend(additions.clone());
        put_local(tx, "defaultDevice", &json!("seestar-s50"))?;
        validate_graph(&all).map_err(anyhow::Error::msg)?;
        for (key, v) in additions {
            tx.execute(
                "INSERT INTO entities VALUES (?1,?2)",
                params![key, v.to_string()],
            )?;
        }
    } else {
        validate_graph(&all).map_err(anyhow::Error::msg)?;
    }
    Ok(())
}

fn new_capture(all: &Entities, id: &str) -> Result<Value> {
    for (k, w) in all {
        let Some(work) = k.strip_prefix("works/") else {
            continue;
        };
        for r in w["videoSessions"].as_array().into_iter().flatten() {
            let recording = r["recordingId"].as_str().context("缺少 recordingId")?;
            if video_capture_id(recording) == id {
                return Ok(json!({"id":id,"recordingId":recording}));
            }
        }
        if let Some(t) = w["times"]
            .as_array()
            .context("无观测记录")?
            .iter()
            .find(|t| session_id(work, t) == id)
        {
            return Ok(identity(work, t));
        }
    }
    bail!("未找到观测时段，请先查询 list_observations")
}

pub fn new_site(id: &str) -> Value {
    json!({"id":id,"active":true,"private":true,"minAltitude":30,"twilight":-18,"efficiency":70,"windows":[]})
}

// Covers local edits, remote deactivation and conflict resolution.
pub fn reconcile_site_prefs(tx: &Connection, all: &Entities) -> Result<()> {
    for key in ["defaultSite", "selectedSiteId"] {
        let saved = local(tx, key)?;
        let Some(id) = saved.as_str() else { continue };
        let site = all
            .get(&format!("sites/{id}"))
            .filter(|s| s["active"] == true);
        if site.is_none() {
            put_local(tx, key, &Value::Null)?;
        }
        if key == "selectedSiteId" {
            let window = local(tx, "selectedWindowId")?;
            if !window.is_null()
                && !site
                    .and_then(|s| s["windows"].as_array())
                    .is_some_and(|ws| ws.iter().any(|w| w["id"] == window))
            {
                put_local(tx, "selectedWindowId", &Value::Null)?;
            }
        }
    }
    Ok(())
}

// Both UI and stdio callers merge a bounded set of fields inside the same write lock.
pub fn edit(
    tx: &Connection,
    key: &str,
    changes: &Value,
    expected: Option<&Value>,
    agent: bool,
) -> Result<Value> {
    let (kind, id) = key.split_once('/').context("缺少记录编号")?;
    ensure!(valid_id(id), "无效的记录编号");
    let patch = changes.as_object().context("请提供要修改的字段")?;
    ensure!(!patch.is_empty(), "没有提供变更");
    let mut all = entities(tx)?;
    let old = all.get(key);
    if let Some(expected) = expected {
        ensure!(
            old.unwrap_or(&Value::Null) == expected,
            "记录已被其他操作更新，请重新打开后编辑"
        );
    }
    let allowed = match kind {
        "devices" => DEVICE_FIELDS,
        "sites" => SITE_FIELDS,
        "captures" => CAPTURE_FIELDS,
        _ => bail!("不支持的记录类型"),
    };
    let mut value = match old {
        Some(v) => v.clone(),
        None if kind == "devices" => json!({"id":id,"active":true}),
        None if kind == "sites" => new_site(id),
        None => new_capture(&all, id)?,
    };
    for (k, v) in patch {
        ensure!(
            allowed.contains(&k.as_str()) && !(agent && k == "active"),
            "不允许写入字段 {k}"
        );
        if agent && kind == "sites" && k == "private" && old.is_some_and(|s| s["private"] != false)
        {
            ensure!(v == true, "私密地点只能在桌面端设为公开");
        }
        if k == "siteId" && !v.is_null() && v != &value[k] {
            let site = v.as_str().context("地点编号错误")?;
            ensure!(
                all.get(&format!("sites/{site}"))
                    .is_some_and(|s| s["active"] == true),
                "地点不存在或已停用"
            );
        }
        if k == "deviceId" && !v.is_null() && v != &value[k] {
            let device = v.as_str().context("设备编号错误")?;
            ensure!(
                all.get(&format!("devices/{device}"))
                    .is_some_and(|d| d["active"] == true),
                "设备不存在或已停用"
            );
        }
        if v.is_null() {
            value.as_object_mut().unwrap().remove(k);
        } else {
            value[k] = v.clone();
        }
    }
    all.insert(key.to_owned(), value.clone());
    validate_graph(&all).map_err(anyhow::Error::msg)?;
    tx.execute(
        "INSERT INTO entities VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
        params![key, value.to_string()],
    )?;
    if kind == "devices" && value["active"] == false && local(tx, "defaultDevice")? == id {
        put_local(tx, "defaultDevice", &Value::Null)?;
    }
    if kind == "sites" {
        reconcile_site_prefs(tx, &all)?;
        bump_revision(tx, "sitesRevision")?;
    }
    if agent {
        bump_revision(tx, "captureRevision")?;
    }
    Ok(value)
}
