use super::*;

// A work owns the complete set of its projections. Reconciliation switches
// the work as a whole, never a new image with an old astrometric transform.
pub fn blob_names(key: &str, value: &Value) -> Result<Vec<String>> {
    if !key.starts_with("works/") {
        return Ok(vec![]);
    }
    std::iter::once(value)
        .chain(value["variants"].as_array().ok_or("缺少版本列表")?)
        .map(|im| Ok(blob_name(im["path"].as_str().ok_or("缺少图片")?)?.to_owned()))
        .collect()
}
fn label(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        !s.is_empty() && s.len() < 256 && !s.contains(['<', '>', '&', '"', '\'', '\n', '\r'])
    })
}
fn pair(v: &Value) -> bool {
    v.as_array()
        .is_some_and(|a| a.len() == 2 && a.iter().all(Value::is_number))
}
fn count(v: &Value) -> bool {
    v.as_u64().is_some_and(|n| (1..=10_000_000).contains(&n))
}
fn validate_work(w: &Value) -> bool {
    if !label(&w["name"]) || !label(&w["kind"]) || !count(&w["seconds"]) || !w["order"].is_u64() {
        return false;
    }
    let Some(times) = w["times"].as_array() else {
        return false;
    };
    if times.is_empty()
        || !times.iter().all(|r| {
            label(&r[0])
                && label(&r[1])
                && count(&r[2])
                && count(&r[3])
                && r[2].as_u64() <= r[3].as_u64()
                && label(&r[4])
                && count(&r[5])
                && label(&r[6])
                && r[5].as_u64() == Some(r[2].as_u64().unwrap() * w["seconds"].as_u64().unwrap())
        })
    {
        return false;
    }
    let Some(variants) = w["variants"].as_array() else {
        return false;
    };
    if !variants.iter().all(|v| {
        label(&v["label"]) && v["src"].as_str().is_some_and(valid_id) && count(&v["frames"])
    }) {
        return false;
    }
    for v in std::iter::once(w).chain(variants) {
        if !pair(&v["sky"])
            || !pair(&v["size"])
            || !count(&v["size"][0])
            || !count(&v["size"][1])
            || !v["matrix"]
                .as_array()
                .is_some_and(|a| a.len() == 3 && a.iter().all(pair))
            || !count(&v["bytes"])
            || !label(&v["solution"])
            || ["n", "rms", "seed"]
                .iter()
                .any(|k| !v[*k].is_null() && !v[*k].is_number())
        {
            return false;
        }
        if !v["depth"].is_null()
            && !(v["depth"].is_string() && pair(&v["grid"]) && pair(&v["range"]))
        {
            return false;
        }
    }
    w.get("patches").is_none_or(|p| {
        p.as_array().is_some_and(|a| {
            a.iter().all(|p| {
                label(&p["id"])
                    && label(&p["name"])
                    && p["ra"].is_number()
                    && p["dec"].is_number()
                    && count(&p["goal"])
                    && p["baseline"].is_number()
            })
        })
    })
}
// Session order and the selected image version can change without changing the observation.
pub fn capture_id(work: &str, start: &str, target: &str) -> String {
    hash(&serde_json::to_vec(&(work, start, target)).unwrap())
}

pub fn session_id(work: &str, t: &Value) -> String {
    capture_id(
        work,
        t[0].as_str().unwrap_or_default(),
        t[6].as_str().unwrap_or_default(),
    )
}

fn fields(v: &Value, allowed: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|o| o.keys().all(|k| k == "id" || allowed.contains(&k.as_str())))
}
fn optional_text(v: &Value, limit: usize) -> bool {
    v.is_null()
        || v.as_str()
            .is_some_and(|s| s.chars().count() <= limit && !s.contains('\0'))
}
fn number(v: &Value, min: f64, max: f64) -> bool {
    v.is_null() || v.as_f64().is_some_and(|n| (min..=max).contains(&n))
}
pub const DEVICE_FIELDS: &[&str] = &[
    "name",
    "manufacturer",
    "kind",
    "apertureMm",
    "focalLengthMm",
    "sensor",
    "description",
    "active",
];
pub const CAPTURE_FIELDS: &[&str] = &[
    "deviceId", "ambientC", "sensorC", "humidity", "gain", "note",
];
fn valid_device(v: &Value) -> bool {
    fields(v, DEVICE_FIELDS)
        && v["name"].as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.chars().count() <= 100 && !s.chars().any(char::is_control)
        })
        && v["active"].is_boolean()
        && ["manufacturer", "kind", "sensor"]
            .iter()
            .all(|k| optional_text(&v[*k], 100))
        && ["apertureMm", "focalLengthMm"]
            .iter()
            .all(|k| number(&v[*k], 0.01, 1_000_000.))
        && optional_text(&v["description"], 3000)
}
fn valid_capture(v: &Value) -> bool {
    let (Some(work), Some(start), Some(target)) = (
        v["workId"].as_str(),
        v["start"].as_str(),
        v["target"].as_str(),
    ) else {
        return false;
    };
    v.as_object().is_some_and(|o| {
        o.keys().all(|k| {
            matches!(k.as_str(), "id" | "workId" | "start" | "target")
                || CAPTURE_FIELDS.contains(&k.as_str())
        })
    }) && v["id"] == capture_id(work, start, target)
        && (v["deviceId"].is_null() || v["deviceId"].as_str().is_some_and(valid_id))
        && ["ambientC", "sensorC"]
            .iter()
            .all(|k| number(&v[*k], -273.15, 1000.))
        && number(&v["humidity"], 0., 100.)
        && number(&v["gain"], 0., 1_000_000.)
        && optional_text(&v["note"], 3000)
}

pub fn validate_entity(key: &str, value: &Option<Value>) -> Result<()> {
    let (collection, id) = key.split_once('/').ok_or("无效的同步记录")?;
    if !valid_id(id)
        || !matches!(
            collection,
            "works" | "marks" | "plans" | "devices" | "captures"
        )
    {
        return Err("无效的记录 ID".into());
    }
    let Some(v) = value else {
        return Err("本版本不接受同步删除".into());
    };
    if v["id"] != id || v.to_string().len() > 1024 * 1024 {
        return Err("记录标识不符或过大".into());
    }
    let ok = match collection {
        "works" => validate_work(v) && !blob_names(key, v)?.is_empty(),
        "devices" => valid_device(v),
        "captures" => valid_capture(v),
        "marks" => {
            v["favorite"].is_boolean() && v["note"].as_str().is_some_and(|s| s.len() <= 16000)
        }
        "plans" => {
            id == "queue"
                && v["items"].as_array().is_some_and(|a| {
                    a.len() <= 1000
                        && a.iter().all(|p| {
                            label(&p["id"])
                                && label(&p["name"])
                                && p["key"].is_string()
                                && p["goal"].is_number()
                                && p["ra"].is_number()
                                && p["dec"].is_number()
                                && p["patch"].is_string()
                        })
                })
        }
        _ => false,
    };
    if !ok {
        return Err(format!("无效的天文记录 {key}"));
    }
    Ok(())
}
pub fn validate_graph(items: &Entities) -> Result<()> {
    let mut images = BTreeSet::new();
    let mut sessions = BTreeSet::new();
    for (k, v) in items {
        validate_entity(k, &Some(v.clone()))?;
        if let Some(work) = k.strip_prefix("works/") {
            for t in v["times"].as_array().unwrap() {
                if !sessions.insert(session_id(work, t)) {
                    return Err(format!("同一目标的观测开始时间重复 {work}"));
                }
            }
            for id in std::iter::once(&v["id"])
                .chain(v["variants"].as_array().unwrap().iter().map(|x| &x["src"]))
            {
                if !images.insert(id.as_str().unwrap()) {
                    return Err("版本编号重复".into());
                }
            }
        }
    }
    for (k, v) in items {
        if let Some(id) = k.strip_prefix("captures/") {
            if !sessions.contains(id) {
                return Err("找不到对应的观测时段".into());
            }
            if let Some(device) = v["deviceId"].as_str() {
                if !items.contains_key(&format!("devices/{device}")) {
                    return Err("找不到拍摄设备".into());
                }
            }
        }
    }
    for k in items.keys().filter_map(|k| k.strip_prefix("marks/")) {
        if !images.contains(k) {
            return Err(format!("找不到作品 {k}"));
        }
    }
    Ok(())
}
