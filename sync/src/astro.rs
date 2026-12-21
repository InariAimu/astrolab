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
pub fn validate_entity(key: &str, value: &Option<Value>) -> Result<()> {
    let (collection, id) = key.split_once('/').ok_or("无效的同步记录")?;
    if !valid_id(id) || !matches!(collection, "works" | "marks" | "plans") {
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
    for (k, v) in items {
        validate_entity(k, &Some(v.clone()))?;
        if k.starts_with("works/") {
            for id in std::iter::once(&v["id"])
                .chain(v["variants"].as_array().unwrap().iter().map(|x| &x["src"]))
            {
                if !images.insert(id.as_str().unwrap()) {
                    return Err("版本编号重复".into());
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
