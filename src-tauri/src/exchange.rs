use super::*;
use anyhow::Context;
use astrolab_sync::{
    client::{exchange, normalize_url},
    mutations, reconcile, valid_id, ClientState,
};
use std::time::Duration;

pub(crate) fn state(c: &Connection) -> Result<ClientState> {
    let v = local(c, "baseline")?;
    if v.is_null() {
        Ok(ClientState::default())
    } else {
        Ok(serde_json::from_value(v)?)
    }
}
#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    pub url: String,
    pub device_id: String,
    #[serde(default)]
    pub enabled: bool,
}
#[derive(serde::Deserialize)]
pub struct ConnectionFile {
    pub config: SyncConfig,
    #[serde(default)]
    pub token: String,
}
impl SyncConfig {
    fn normalized(mut self) -> Result<Self> {
        self.url = normalize_url(&self.url).map_err(anyhow::Error::msg)?;
        self.device_id = self.device_id.trim().to_owned();
        ensure!(
            valid_id(&self.device_id),
            "设备 ID 请使用英文字母、数字、横线或下划线"
        );
        Ok(self)
    }
}

fn saved_config(c: &Connection) -> Result<SyncConfig> {
    let config = local(c, "syncConfig")?;
    if !config.is_null() {
        return Ok(serde_json::from_value(config)?);
    }
    let last = local(c, "last")?;
    Ok(SyncConfig {
        url: last["url"].as_str().unwrap_or_default().to_owned(),
        device_id: last["device"].as_str().unwrap_or_default().to_owned(),
        enabled: false,
    })
}

pub fn save_config(root: &Path, config: SyncConfig, token: &str) -> Result<()> {
    let config = config.normalized()?;
    let entry = credential(&config.url, &config.device_id)?;
    let token = token.trim();
    if !token.is_empty() {
        ensure!(
            token.len() >= 32 && token.len() <= 1024 && token.bytes().all(|b| b.is_ascii_graphic()),
            "设备令牌格式有误"
        );
        entry
            .set_password(token)
            .context("无法将同步令牌保存到系统凭据管理器")?;
    } else if config.enabled {
        ensure!(entry.get_password().is_ok(), "自动同步需要已保存的设备令牌");
    }
    put_local(
        &db(root, false)?,
        "syncConfig",
        &serde_json::to_value(config)?,
    )
}

pub fn info(c: &Connection, all: &Entities) -> Result<Value> {
    let s = state(c)?;
    let keys = s.conflicts.keys().collect::<Vec<_>>();
    let config = saved_config(c)?;
    let has_token = !config.url.is_empty()
        && credential(&config.url, &config.device_id)
            .is_ok_and(|entry| entry.get_password().is_ok());
    Ok(
        json!({"pending":mutations(all,&s).len(),"conflicts":keys,"last":local(c,"last")?,"config":config,"hasToken":has_token}),
    )
}
fn credential(url: &str, device: &str) -> Result<keyring::Entry> {
    Ok(keyring::Entry::new(
        "dev.inariaimu.astrolab.sync",
        &astrolab_sync::hash(format!("{url}/{device}").as_bytes()),
    )?)
}

// Only local, successful syncs populate this cache. The Settings/CLI integrity
// check deliberately bypasses it and still hashes and decodes every original.
const CHECKS: &str = "syncImageChecksV1";

fn image_stamp(root: &Path, im: &Value) -> Result<Value> {
    let rel = im["path"].as_str().context("缺少原图路径")?;
    let name = astrolab_sync::blob_name(rel).map_err(anyhow::Error::msg)?;
    let path = astrolab_sync::client::local_path(root, name).map_err(anyhow::Error::msg)?;
    let meta = path.metadata()?;
    ensure!(
        meta.is_file() && im["bytes"] == meta.len(),
        "原图文件大小不符"
    );
    let Ok(time) = meta.modified()?.duration_since(std::time::UNIX_EPOCH) else {
        return Ok(Value::Null);
    };
    Ok(json!([
        meta.len(),
        time.as_secs(),
        time.subsec_nanos(),
        im["size"]
    ]))
}

fn check_work(root: &Path, work: &Value, previous: &Value, verified: &mut Value) -> Result<usize> {
    let mut decoded = 0;
    for im in std::iter::once(work).chain(work["variants"].as_array().into_iter().flatten()) {
        let path = im["path"].as_str().context("缺少原图路径")?;
        let stamp = image_stamp(root, im)?;
        // The path includes the content SHA-256. Do not reuse a result for
        // different declared dimensions, even when two versions share a file.
        if stamp.is_null() || (verified[path] != stamp && previous[path] != stamp) {
            media::check(root, im)?;
            decoded += 1;
        }
        verified[path] = stamp;
    }
    Ok(decoded)
}

fn preflight(root: &Path) -> Result<(Entities, ClientState, Value, usize)> {
    let (before, initial, previous) = {
        let mut c = db(root, false)?;
        ensure!(
            c.pragma_query_value(None, "integrity_check", |r| r.get::<_, String>(0))? == "ok",
            "SQLite integrity_check"
        );
        let t = c.transaction()?;
        (entities(&t)?, state(&t)?, local(&t, CHECKS)?)
    };
    // No open SQLite connection during file IO, image decoding or HTTP.
    let mut verified = json!({});
    let mut decoded = 0;
    for (key, work) in before.iter().filter(|(key, _)| key.starts_with("works/")) {
        let unchanged = initial.baseline.get(key).and_then(|r| r.value.as_ref()) == Some(work);
        let cached = if unchanged { &previous } else { &Value::Null };
        decoded += check_work(root, work, cached, &mut verified)
            .with_context(|| format!("{key} 本地图像校验失败，请在图库设置中检查"))?;
    }
    Ok((before, initial, verified, decoded))
}

pub async fn run(
    root: &Path,
    url: &str,
    device: &str,
    token: String,
    remember: bool,
) -> Result<Value> {
    let url = normalize_url(url).map_err(anyhow::Error::msg)?;
    ensure!(valid_id(device), "设备名请使用英文字母、数字、横线或下划线");
    let dir = root.to_owned();
    let (before, initial, mut verified, mut decoded) =
        tokio::task::spawn_blocking(move || preflight(&dir)).await??;
    let token = if token.is_empty() {
        credential(&url, device)?
            .get_password()
            .context("请填写此设备的令牌")?
    } else {
        token
    };
    ensure!(token.len() >= 32, "同步令牌长度不足");
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(90))
        .timeout(Duration::from_secs(900))
        .build()?;
    let e = exchange(&client, &url, &token, device, root, &before, &initial)
        .await
        .map_err(anyhow::Error::msg)?;
    let root = root.to_owned();
    let device = device.to_owned();
    tokio::task::spawn_blocking(move || {
        let root = root.as_path();
        for record in &e.remote {
            if !record.key.starts_with("works/") {
                continue;
            }
            if let Some(work) = &record.value {
                decoded += check_work(root, work, &Value::Null, &mut verified)
                    .with_context(|| format!("{} 图片校验失败", record.key))?;
            }
        }
        let mut c = db(root, false)?;
        let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let current = state(&tx)?;
        ensure!(current == initial, "本机同步基线已更改，请重试");
        let local_items = entities(&tx)?;
        let (merged, mut next) = reconcile(&local_items, current, &e.sent, &e.accepted, &e.remote);
        let sky_changed = merged.iter().any(|(key, v)| {
            (key.starts_with("works/") || key.starts_with("sites/"))
                && local_items.get(key) != Some(v)
        });
        next.server_id = e.server_id;
        next.cursor = e.cursor;
        if merged != local_items {
            persist(&tx, &merged)?;
        }
        if next != initial {
            put_local(&tx, "baseline", &serde_json::to_value(&next)?)?;
        }
        if local(&tx, CHECKS)? != verified {
            put_local(&tx, CHECKS, &verified)?;
        }
        let result = json!({
            "url": url, "device": device, "time": chrono::Utc::now().to_rfc3339(),
            "cursor": next.cursor, "records": e.accepted.len(), "skyChanged": sky_changed,
            "uploaded": e.uploaded, "downloaded": e.downloaded,
            "conflicts": next.conflicts.len(), "decoded": decoded
        });
        put_local(&tx, "last", &result)?;
        tx.commit()?;
        if remember {
            let previous = saved_config(&c)?;
            let config = SyncConfig {
                enabled: previous.enabled && previous.url == url && previous.device_id == device,
                url: url.clone(),
                device_id: device,
            };
            save_config(root, config, &token).context("已同步，但连接设置保存失败")?;
        }
        Ok(result)
    })
    .await?
}
pub fn resolve(root: &Path, key: &str, remote: bool) -> Result<()> {
    let mut c = db(root, false)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut s = state(&tx)?;
    let conflict = s.conflicts.remove(key).context("没有此冲突")?;
    let mut all = entities(&tx)?;
    if remote {
        let v = conflict.remote.context("服务端记录已不存在")?;
        all.insert(key.into(), v);
        persist(&tx, &all)?;
    }
    put_local(&tx, "baseline", &serde_json::to_value(s)?)?;
    tx.commit()?;
    Ok(())
}
pub fn compare(c: &Connection, key: &str) -> Result<Value> {
    let s = state(c)?;
    let cf = s.conflicts.get(key).context("没有此冲突")?;
    let all = entities(c)?;
    Ok(
        json!({"local":brief(all.get(key).cloned().unwrap_or(Value::Null)),"remote":brief(cf.remote.clone().unwrap_or(Value::Null))}),
    )
}
