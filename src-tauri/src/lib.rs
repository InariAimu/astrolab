use anyhow::{ensure, Context, Result};
use astrolab_sync::{validate_graph, Entities};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

pub mod agent;
pub mod capture;
pub mod exchange;
pub mod import;
pub mod media;
pub use media::read_original;

pub fn catalog() -> &'static std::collections::BTreeMap<String, Vec<String>> {
    static INDEX: std::sync::OnceLock<std::collections::BTreeMap<String, Vec<String>>> =
        std::sync::OnceLock::new();
    INDEX.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/targets.json"))).unwrap()
    })
}

pub fn root() -> Result<PathBuf> {
    if let Some(p) = std::env::var_os("ASTROLAB_DATA_DIR") {
        let path = PathBuf::from(p);
        ensure!(path.is_absolute(), "测试库须使用绝对路径");
        return Ok(path);
    }
    Ok(std::env::current_exe()?.parent().unwrap().join("data"))
}

static WAIT_NOTICE: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

pub fn on_database_wait(notify: impl Fn() + Send + Sync + 'static) {
    let _ = WAIT_NOTICE.set(Box::new(notify));
}

// Retry lock acquisition inside SQLite, never an entire import or network request.
// 25 + 50 + 100 + 200 ms, then 250 ms per retry, for about 12 seconds total.
fn configure_wait(c: &Connection) -> Result<()> {
    c.busy_handler(Some(|attempt| {
        if attempt >= 50 {
            return false;
        }
        let ms = if attempt < 4 {
            25 << attempt
        } else {
            if let Some(notify) = WAIT_NOTICE.get() {
                notify();
            }
            250
        };
        std::thread::sleep(Duration::from_millis(ms));
        true
    }))?;
    Ok(())
}

pub fn db(root: &Path, read_only: bool) -> Result<Connection> {
    let path = root.join("astrolab.sqlite3");
    let flags = if read_only {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        std::fs::create_dir_all(root.join("assets"))?;
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
    };
    let c = Connection::open_with_flags(path, flags)?;
    configure_wait(&c)?;
    let version = c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))?;
    if matches!(version, 1..=3) && !read_only {
        let tx =
            rusqlite::Transaction::new_unchecked(&c, rusqlite::TransactionBehavior::Immediate)?;
        if tx.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))? == version {
            capture::migrate(&tx, version)?;
        }
        tx.commit()?;
    } else if version == 0 && !read_only {
        ensure!(
            c.query_row("SELECT count(*) FROM sqlite_master", [], |r| r
                .get::<_, i32>(0))?
                == 0,
            "不是空库"
        );
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(include_str!("schema.sql"))?;
        tx.commit()?;
    } else {
        ensure!(
            version == 4 || (matches!(version, 1..=3) && read_only),
            "不支持的数据库版本 {version}"
        )
    }
    // Journal mode persists. Only the writable library connection may switch it,
    // outside transactions and after confirming this is an AstroLab database.
    if !read_only {
        let mode: String = c.pragma_query_value(None, "journal_mode", |r| r.get(0))?;
        if !mode.eq_ignore_ascii_case("wal") {
            let active: String = c.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
            ensure!(active.eq_ignore_ascii_case("wal"), "无法启用图库 WAL 模式");
        }
    }
    Ok(c)
}
pub fn local(c: &Connection, k: &str) -> Result<Value> {
    let raw: Option<String> = c
        .query_row("SELECT body FROM local WHERE key=?1", [k], |r| r.get(0))
        .optional()?;
    Ok(serde_json::from_str(raw.as_deref().unwrap_or("null"))?)
}
pub fn put_local(c: &Connection, k: &str, v: &Value) -> Result<()> {
    c.execute(
        "INSERT INTO local VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
        params![k, v.to_string()],
    )?;
    Ok(())
}
pub fn entities(c: &Connection) -> Result<Entities> {
    let mut s = c.prepare("SELECT key,body FROM entities")?;
    let mut out = Entities::new();
    for r in s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (k, body) = r?;
        out.insert(k, serde_json::from_str(&body)?);
    }
    Ok(out)
}
pub fn persist(c: &Connection, all: &Entities) -> Result<()> {
    validate_graph(all).map_err(anyhow::Error::msg)?;
    capture::reconcile_site_prefs(c, all)?;
    let mut stmt=c.prepare("INSERT INTO entities VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET body=excluded.body WHERE body<>excluded.body")?;
    for (k, v) in all {
        stmt.execute(params![k, v.to_string()])?;
    }
    Ok(())
}
pub fn brief(mut item: Value) -> Value {
    if let Some(obj) = item.as_object_mut() {
        obj.remove("depth");
        if let Some(variants) = obj.get_mut("variants").and_then(Value::as_array_mut) {
            for variant in variants {
                if let Some(im) = variant.as_object_mut() {
                    im.remove("depth");
                }
            }
        }
    }
    item
}

pub fn bump_revision(c: &Connection, key: &str) -> Result<()> {
    let revision = local(c, key)?.as_u64().unwrap_or(0);
    put_local(c, key, &json!(revision + 1))
}

pub fn stats(c: &Connection) -> Result<Value> {
    let mut result = c.query_row("WITH covered AS (
       SELECT id FROM works WHERE json_type(body,'$.depth')='text'
       UNION ALL
       SELECT w.id FROM works w, json_each(w.body,'$.variants') v WHERE json_type(v.value,'$.depth')='text'
    )
    SELECT (SELECT count(*) FROM works),(SELECT count(*) FROM images),count(*),
           coalesce(sum(selected),0),coalesce(sum(exposure_s),0),(SELECT count(*) FROM patches),
           (SELECT count(DISTINCT id) FROM covered),(SELECT count(*) FROM covered)
    FROM observations", [],|r|Ok(json!({
        "works":r.get::<_,u32>(0)?,"images":r.get::<_,u32>(1)?,"sessions":r.get::<_,u32>(2)?,
        "frames":r.get::<_,i64>(3)?,"seconds":r.get::<_,i64>(4)?,"patches":r.get::<_,u32>(5)?,"gridWorks":r.get::<_,u32>(6)?,"gridImages":r.get::<_,u32>(7)?
    })))?;
    // Read-only verify/stats must still work before a v3 library is upgraded.
    if c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))? >= 4 {
        let (recordings, seconds, frames) = c.query_row(
            "SELECT count(*),sum(duration_s),sum(total_frames) FROM video_sessions",
            [],
            |r| {
                Ok((
                    r.get::<_, u32>(0)?,
                    r.get::<_, Option<f64>>(1)?,
                    r.get::<_, Option<i64>>(2)?,
                ))
            },
        )?;
        if recordings > 0 {
            result["recordings"] = json!(recordings);
            result["videoSeconds"] = json!(seconds);
            result["videoFrames"] = json!(frames);
        }
    }
    Ok(result)
}
// Read the latest list inside the write transaction, so a second click or a
// just-finished sync cannot overwrite unrelated changes with an old UI snapshot.
fn edit_plan(tx: &Connection, change: Value) -> Result<()> {
    let raw: Option<String> = tx
        .query_row(
            "SELECT body FROM entities WHERE key='plans/queue'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let mut plan = match raw {
        Some(s) => serde_json::from_str(&s)?,
        None => json!({"id":"queue","items":[]}),
    };
    let items = plan["items"].as_array_mut().context("拍摄计划格式错误")?;
    if let Some(add) = change["add"].as_array() {
        ensure!(
            !add.is_empty() && add.len() <= 1000,
            "一次可加入 1 至 1000 项"
        );
        for q in add {
            // A patch belongs to its work, even when viewed from another version or target.
            if items.iter().any(|p| {
                p["key"] == q["key"]
                    || (q["patch"].as_str().is_some_and(|s| !s.is_empty())
                        && p["id"] == q["id"]
                        && p["patch"] == q["patch"])
            }) {
                continue;
            }
            ensure!(items.len() < 1000, "拍摄计划最多保存 1000 项（含已完成）");
            ensure!(q["goal"].as_u64().is_some_and(|n| n > 0), "目标曝光无效");
            items.push(q.clone());
        }
    } else {
        let key = change["key"].as_str().context("缺少计划编号")?;
        let i = items
            .iter()
            .position(|p| p["key"] == key)
            .context("计划已变更，请刷新后重试")?;
        if change["remove"] == true {
            items.remove(i);
        } else if let Some(done) = change["completed"].as_bool() {
            items[i]["completed"] = json!(done);
        } else if let Some(step) = change["move"].as_i64() {
            // Keep completed entries in place and reorder the latest pending queue.
            let pending = |&j: &usize| items[j]["completed"] != true;
            ensure!(pending(&i), "计划已变更，请刷新后重试");
            let neighbor = match step {
                -1 => (0..i).rev().find(pending),
                1 => (i + 1..items.len()).find(pending),
                _ => None,
            };
            if let Some(j) = neighbor {
                items.swap(i, j);
            }
        } else {
            let seconds = change["goal"].as_u64().context("目标曝光无效")?;
            ensure!(
                (60..=360000).contains(&seconds) && seconds % 60 == 0,
                "请输入 1 至 6000 的整数分钟"
            );
            items[i]["goal"] = json!(seconds);
        }
    }
    let body = plan.to_string();
    astrolab_sync::validate_entity("plans/queue", &Some(plan)).map_err(anyhow::Error::msg)?;
    tx.execute("INSERT INTO entities VALUES('plans/queue',?1) ON CONFLICT(key) DO UPDATE SET body=excluded.body WHERE body<>excluded.body", [body])?;
    Ok(())
}

pub fn update(c: &mut Connection, key: &str, value: Value) -> Result<()> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if key.starts_with("devices/") || key.starts_with("sites/") || key.starts_with("captures/") {
        let saved = capture::edit(&tx, key, &value["changes"], value.get("expected"), false)?;
        if key.starts_with("sites/") && saved["active"] == true {
            if value["makeDefault"] == true {
                put_local(&tx, "defaultSite", &saved["id"])?;
            } else if value["makeDefault"] == false && local(&tx, "defaultSite")? == saved["id"] {
                put_local(&tx, "defaultSite", &Value::Null)?;
            }
        } else if key.starts_with("devices/")
            && value["makeDefault"] == true
            && saved["active"] == true
        {
            put_local(&tx, "defaultDevice", &saved["id"])?;
        }
    } else if matches!(key, "defaultDevice" | "defaultSite") {
        let all = entities(&tx)?;
        let collection = if key == "defaultSite" {
            "sites"
        } else {
            "devices"
        };
        ensure!(
            value.is_null()
                || value
                    .as_str()
                    .and_then(|id| all.get(&format!("{collection}/{id}")))
                    .is_some_and(|v| v["active"] == true),
            "记录不存在或已停用"
        );
        put_local(&tx, key, &value)?;
    } else if key == "skySelection" {
        let all = entities(&tx)?;
        let id = value["siteId"].as_str().unwrap_or_default();
        let site = all
            .get(&format!("sites/{id}"))
            .filter(|s| s["active"] == true);
        ensure!(site.is_some(), "拍摄地点不存在或已停用");
        put_local(&tx, "selectedSiteId", &value["siteId"])?;
        put_local(&tx, "selectedWindowId", &value["windowId"])?;
        capture::reconcile_site_prefs(&tx, &all)?;
    } else if key == "planEdit" {
        edit_plan(&tx, value)?;
    } else if key.starts_with("marks/") || key == "plans/queue" {
        let mut all = entities(&tx)?;
        all.insert(key.into(), value);
        persist(&tx, &all)?;
    } else {
        ensure!(
            matches!(key, "layers" | "mcp" | "thumbnails" | "mcpWrite"),
            "未知设置"
        );
        if matches!(key, "mcp" | "thumbnails" | "mcpWrite") {
            ensure!(value.is_boolean(), "开关值无效");
        }
        put_local(&tx, key, &value)?;
    }
    tx.commit()?;
    Ok(())
}
pub fn verify(root: &Path, c: &Connection) -> Result<Value> {
    ensure!(
        c.pragma_query_value(None, "integrity_check", |r| r.get::<_, String>(0))? == "ok",
        "SQLite integrity_check"
    );
    let all = entities(c)?;
    validate_graph(&all).map_err(anyhow::Error::msg)?;
    let mut checked = 0;
    let mut issues = vec![];
    for (key, w) in all.iter().filter(|(key, _)| key.starts_with("works/")) {
        for im in std::iter::once(w).chain(w["variants"].as_array().unwrap()) {
            match media::check(root, im) {
                Ok(()) => checked += 1,
                Err(e) => issues.push(format!(
                    "{key} 版本 {}: {e:#}",
                    im["src"].as_str().unwrap_or(&key[6..])
                )),
            }
        }
    }
    Ok(json!({"checked":checked,"issues":issues,"stats":stats(c)?}))
}
