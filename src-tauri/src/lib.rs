use anyhow::{ensure, Result};
use astrolab_sync::{validate_graph, Entities};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub mod agent;
pub mod capture;
pub mod exchange;

pub fn root() -> Result<PathBuf> {
    if let Some(p) = std::env::var_os("ASTROLAB_DATA_DIR") {
        let path = PathBuf::from(p);
        ensure!(path.is_absolute(), "测试库须使用绝对路径");
        return Ok(path);
    }
    Ok(std::env::current_exe()?.parent().unwrap().join("data"))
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
    c.busy_timeout(std::time::Duration::from_secs(5))?;
    let version = c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))?;
    if version == 1 && !read_only {
        let tx =
            rusqlite::Transaction::new_unchecked(&c, rusqlite::TransactionBehavior::Immediate)?;
        if tx.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))? == 1 {
            capture::migrate_v1(&tx)?;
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
            version == 2 || (version == 1 && read_only),
            "不支持的数据库版本 {version}"
        )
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
    let mut stmt=c.prepare("INSERT INTO entities VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET body=excluded.body WHERE body<>excluded.body")?;
    for (k, v) in all {
        stmt.execute(params![k, v.to_string()])?;
    }
    Ok(())
}
pub fn stats(c: &Connection) -> Result<Value> {
    Ok(c.query_row("SELECT (SELECT count(*) FROM works),(SELECT count(*) FROM images),count(*),coalesce(sum(selected),0),coalesce(sum(exposure_s),0),(SELECT count(*) FROM patches),(SELECT count(*) FROM works WHERE json_type(body,'$.depth')='text') FROM observations", [],|r|Ok(json!({
        "works":r.get::<_,u32>(0)?,"images":r.get::<_,u32>(1)?,"sessions":r.get::<_,u32>(2)?,
        "frames":r.get::<_,i64>(3)?,"seconds":r.get::<_,i64>(4)?,"patches":r.get::<_,u32>(5)?,"grids":r.get::<_,u32>(6)?
    })))?)
}
pub fn update(c: &mut Connection, key: &str, value: Value) -> Result<()> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if key.starts_with("devices/") || key.starts_with("captures/") {
        capture::edit(&tx, key, &value["changes"], value.get("expected"), false)?;
        if key.starts_with("devices/")
            && value["makeDefault"] == true
            && value["changes"]["active"] == true
        {
            put_local(&tx, "defaultDevice", &json!(&key[8..]))?;
        }
    } else if key == "defaultDevice" {
        let all = entities(&tx)?;
        ensure!(
            value
                .as_str()
                .and_then(|id| all.get(&format!("devices/{id}")))
                .is_some_and(|v| v["active"] == true),
            "设备不存在或已停用"
        );
        put_local(&tx, key, &value)?;
    } else if key.starts_with("marks/") || key == "plans/queue" {
        let mut all = entities(&tx)?;
        all.insert(key.into(), value);
        persist(&tx, &all)?;
    } else {
        ensure!(
            matches!(
                key,
                "site" | "layers" | "mode" | "mcp" | "thumbnails" | "mcpWrite"
            ),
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
pub fn read_original(root: &Path, rel: &str) -> Result<(Vec<u8>, String)> {
    let name = astrolab_sync::blob_name(rel).map_err(anyhow::Error::msg)?;
    let path = root.join(rel).canonicalize()?;
    ensure!(
        path.parent() == Some(root.canonicalize()?.join("assets").as_path()),
        "图片路径异常"
    );
    let raw = std::fs::read(path)?;
    let hash = astrolab_sync::hash(&raw);
    ensure!(hash == name[..64], "图片校验失败");
    Ok((raw, hash))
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
    let mut stmt = c.prepare("SELECT path,sha256,bytes FROM images")?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let path = root.join(r.get::<_, String>(0)?);
        let expected = r.get::<_, String>(1)?;
        let bytes = r.get::<_, i64>(2)?;
        match std::fs::read(&path) {
            Ok(data) if data.len() as i64 == bytes && astrolab_sync::hash(&data) == expected => {
                checked += 1
            }
            Ok(_) => issues.push(format!("摘要或大小不符 {}", path.display())),
            Err(e) => issues.push(format!("{} {e}", path.display())),
        }
    }
    Ok(json!({"checked":checked,"issues":issues,"stats":stats(c)?}))
}
