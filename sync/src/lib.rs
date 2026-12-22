//! Shared, versioned sync contract. Local settings, credentials and usage never enter it.
use serde::{Deserialize, Serialize};
#[cfg(feature = "server")]
use serde_json::json;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub mod client;
#[cfg(feature = "server")]
pub mod server;
pub type Result<T> = std::result::Result<T, String>;
pub const PROTOCOL: u32 = 4;
pub const MAX_PIXELS: u64 = 64 * 1024 * 1024;
pub const MAX_BLOB: usize = 128 * 1024 * 1024;
mod depth;
pub use depth::*;
mod astro;
pub use astro::*;
pub type Entities = BTreeMap<String, Value>;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub key: String,
    pub revision: u64,
    pub value: Option<Value>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mutation {
    pub key: String,
    pub base_revision: u64,
    pub value: Option<Value>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Push {
    pub protocol: u32,
    pub server_id: String,
    pub device_id: String,
    pub mutations: Vec<Mutation>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub accepted: Vec<Record>,
    pub conflicts: Vec<Record>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    pub server_id: String,
    pub cursor: u64,
    pub more: bool,
    pub records: Vec<Record>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Conflict {
    pub key: String,
    pub local: Option<Value>,
    pub remote: Option<Value>,
}
#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ClientState {
    pub server_id: String,
    pub cursor: u64,
    pub baseline: BTreeMap<String, Record>,
    pub conflicts: BTreeMap<String, Conflict>,
}
pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
pub fn valid_hash(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub fn blob_name(path: &str) -> Result<&str> {
    let name = path
        .strip_prefix("assets/")
        .ok_or("图片路径必须位于 assets/")?;
    let (digest, ext) = name.split_once('.').ok_or("图片路径缺少扩展名")?;
    if !valid_hash(digest) || !matches!(ext, "png" | "webp") {
        return Err("无效的图片哈希路径".into());
    }
    Ok(name)
}
pub fn mutations(local: &Entities, state: &ClientState) -> Vec<Mutation> {
    let keys: BTreeSet<_> = local.keys().chain(state.baseline.keys()).cloned().collect();
    keys.into_iter()
        .filter_map(|key| {
            if state.conflicts.contains_key(&key) {
                return None;
            }
            let old = state.baseline.get(&key);
            let value = local.get(&key).cloned();
            if old.and_then(|r| r.value.as_ref()) == value.as_ref() {
                return None;
            }
            Some(Mutation {
                key,
                base_revision: old.map_or(0, |r| r.revision),
                value,
            })
        })
        .collect()
}
/// Three-way reconciliation also handles edits made while the HTTP request was in flight.
pub fn reconcile(
    current: &Entities,
    mut state: ClientState,
    sent: &[Mutation],
    accepted: &[Record],
    remote: &[Record],
) -> (Entities, ClientState) {
    let mut output = current.clone();
    let accepted: BTreeMap<_, _> = accepted.iter().map(|r| (r.key.clone(), r)).collect();
    let sent: BTreeMap<_, _> = sent.iter().map(|r| (r.key.clone(), r)).collect();
    for r in remote {
        let prior = state.baseline.get(&r.key).and_then(|v| v.value.clone());
        let local = output.get(&r.key).cloned();
        let own = accepted
            .get(&r.key)
            .filter(|a| a.revision <= r.revision)
            .and_then(|_| sent.get(&r.key));
        let compared = own.map(|s| s.value.clone()).unwrap_or(prior);
        if local == r.value || local == compared {
            set(&mut output, &r.key, r.value.clone());
            state.conflicts.remove(&r.key);
        } else if compared != r.value {
            state.conflicts.insert(
                r.key.clone(),
                Conflict {
                    key: r.key.clone(),
                    local,
                    remote: r.value.clone(),
                },
            );
        }
        state.baseline.insert(r.key.clone(), r.clone());
    }
    (output, state)
}
pub fn set(items: &mut Entities, key: &str, value: Option<Value>) {
    if let Some(v) = value {
        items.insert(key.into(), v);
    } else {
        items.remove(key);
    }
}
