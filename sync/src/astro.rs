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
        !s.trim().is_empty()
            && !s.chars().any(char::is_control)
            && s.len() < 256
            && !s.contains(['<', '>', '&', '"', '\'', '\n', '\r'])
    })
}
fn pair(v: &Value) -> bool {
    v.as_array()
        .is_some_and(|a| a.len() == 2 && a.iter().all(Value::is_number))
}
fn count(v: &Value) -> bool {
    v.as_u64().is_some_and(|n| (1..=10_000_000).contains(&n))
}
fn byte_count(v: &Value) -> bool {
    v.as_u64()
        .is_some_and(|n| (1..=MAX_BLOB as u64).contains(&n))
}

fn check(id: &str, field: &str, actual: &Value, valid: bool, expected: &str) -> Result<()> {
    if valid {
        return Ok(());
    }
    let value = actual.to_string();
    let brief: String = value.chars().take(160).collect();
    Err(format!("版本 {id} {field}={brief}，要求 {expected}"))
}

const COUNT: &str = "1..=10000000 的整数";
const LABEL: &str = "1..=255 字节且不含 HTML 特殊字符或换行";

mod video;
pub use video::video_capture_id;

fn validate_deep_sky(work: &str, w: &Value) -> Result<()> {
    check(work, "seconds", &w["seconds"], count(&w["seconds"]), COUNT)?;
    let times = w["times"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or_else(|| format!("版本 {work} times={}，要求至少一段观测", w["times"]))?;
    for (i, r) in times.iter().enumerate() {
        let field = |j| format!("times[{i}][{j}]");
        check(
            work,
            &format!("times[{i}]"),
            r,
            r.as_array().is_some_and(|a| (7..=8).contains(&a.len())),
            "7 或 8 项的观测数组",
        )?;
        for j in [0, 1, 4, 6] {
            check(work, &field(j), &r[j], label(&r[j]), LABEL)?;
        }
        check(
            work,
            &field(7),
            &r[7],
            r[7].is_null() || label(&r[7]),
            LABEL,
        )?;
        for j in [2, 3, 5] {
            check(work, &field(j), &r[j], count(&r[j]), COUNT)?;
        }
        check(
            work,
            &field(2),
            &r[2],
            r[2].as_u64() <= r[3].as_u64(),
            &format!("1..={} 收到帧数", r[3]),
        )?;
        let seconds = r[2].as_u64().unwrap() * w["seconds"].as_u64().unwrap();
        check(
            work,
            &field(5),
            &r[5],
            r[5] == seconds,
            &format!("入选帧数 × 单帧秒数 = {seconds}"),
        )?;
    }
    Ok(())
}

fn validate_work(w: &Value) -> Result<()> {
    let work = w["id"].as_str().ok_or("缺少作品 ID")?;
    for key in ["name", "kind"] {
        check(work, key, &w[key], label(&w[key]), LABEL)?;
    }
    check(work, "order", &w["order"], w["order"].is_u64(), "非负整数")?;
    let subject = w.get("subjectType").map_or(Some("deepSky"), Value::as_str);
    let video = match subject {
        Some("deepSky") => {
            validate_deep_sky(work, w)?;
            None
        }
        Some("moon" | "sun") => {
            if !w["times"].as_array().is_some_and(Vec::is_empty) {
                return Err(format!("作品 {work} 的日月录像只能填写 videoSessions"));
            }
            Some(video::recordings(w)?)
        }
        _ => {
            return Err(format!(
                "作品 {work} subjectType 只能是 deepSky、moon 或 sun"
            ))
        }
    };
    let variants = w["variants"]
        .as_array()
        .ok_or_else(|| format!("版本 {work} variants={}，要求数组", w["variants"]))?;
    let mut decoded = 0;
    for (i, v) in std::iter::once(w).chain(variants).enumerate() {
        let id = if i == 0 {
            work
        } else {
            check(
                work,
                &format!("variants[{}].src", i - 1),
                &v["src"],
                v["src"].as_str().is_some_and(valid_id),
                "1..=128 个英数字、下划线或短横线",
            )?;
            v["src"].as_str().unwrap()
        };
        for field in ["targets", "mainTargets"] {
            if let Some(tags) = v.get(field) {
                check(
                    id,
                    field,
                    tags,
                    (field == "targets" || i == 0)
                        && tags
                            .as_array()
                            .is_some_and(|a| (1..=32).contains(&a.len()) && a.iter().all(label)),
                    "1..=32 个非空目标标签",
                )?;
            }
        }
        if let Some(role) = v.get("role") {
            check(
                id,
                "role",
                role,
                matches!(
                    role.as_str(),
                    Some("featured" | "stack" | "variant" | "archive")
                ),
                "featured / stack / variant / archive",
            )?;
        }
        if let Some(group) = v.get("group") {
            check(id, "group", group, label(group), LABEL)?;
        }
        if i > 0 || v.get("label").is_some() {
            check(id, "label", &v["label"], label(&v["label"]), LABEL)?;
        }
        if let Some(records) = &video {
            video::validate_image(id, v, i == 0, records)?;
        } else if [
            "videoSessions",
            "observedAt",
            "orientation",
            "color",
            "imagingMethod",
            "selections",
        ]
        .iter()
        .any(|k| v.get(k).is_some())
        {
            return Err(format!("版本 {id} 的日月元数据需要 moon 或 sun"));
        }
        if video.is_none() && (i > 0 || v.get("frames").is_some()) {
            check(id, "frames", &v["frames"], count(&v["frames"]), COUNT)?;
        }
        if i > 0 && v.get("seconds").is_some() {
            check(id, "seconds", &v["seconds"], count(&v["seconds"]), COUNT)?;
        }
        if i > 0 && v.get("kind").is_some() {
            check(id, "kind", &v["kind"], label(&v["kind"]), LABEL)?;
        }
        check(
            id,
            "path",
            &v["path"],
            v["path"].as_str().is_some_and(|s| blob_name(s).is_ok()),
            "assets/<64 位小写 SHA-256>.png 或 .webp",
        )?;
        check(
            id,
            "bytes",
            &v["bytes"],
            byte_count(&v["bytes"]),
            &format!("1..={MAX_BLOB} 字节"),
        )?;
        let size = &v["size"];
        check(
            id,
            "size",
            size,
            pair(size) && count(&size[0]) && count(&size[1]),
            "宽高各为 1..=10000000 的整数",
        )?;
        check(
            id,
            "size",
            size,
            size[0].as_u64().unwrap() * size[1].as_u64().unwrap() <= MAX_PIXELS,
            &format!("最多 {MAX_PIXELS} 像素"),
        )?;
        if video.is_some() {
            continue;
        }
        check(id, "sky", &v["sky"], pair(&v["sky"]), "两个数值")?;
        check(
            id,
            "matrix",
            &v["matrix"],
            v["matrix"]
                .as_array()
                .is_some_and(|a| a.len() == 3 && a.iter().all(pair)),
            "3×2 数值矩阵",
        )?;
        check(id, "solution", &v["solution"], label(&v["solution"]), LABEL)?;
        for key in ["n", "rms", "seed"] {
            check(
                id,
                key,
                &v[key],
                v[key].is_null() || v[key].is_number(),
                "数值或 null",
            )?;
        }
        if let Some(raw) = depth_bytes(v).map_err(|e| format!("版本 {id} {e}"))? {
            decoded += raw.len();
            if decoded > MAX_WORK_DEPTH {
                return Err(format!(
                    "版本 {id} depth 全组解压后 {decoded} 字节，允许最多 {MAX_WORK_DEPTH} 字节"
                ));
            }
        }
    }
    if let Some(patches) = w.get("patches") {
        let list = patches
            .as_array()
            .ok_or_else(|| format!("版本 {work} patches={patches}，要求数组"))?;
        for (i, p) in list.iter().enumerate() {
            for k in ["id", "name"] {
                check(
                    work,
                    &format!("patches[{i}].{k}"),
                    &p[k],
                    label(&p[k]),
                    LABEL,
                )?;
            }
            for k in ["ra", "dec", "baseline"] {
                check(
                    work,
                    &format!("patches[{i}].{k}"),
                    &p[k],
                    p[k].is_number(),
                    "数值",
                )?;
            }
            check(
                work,
                &format!("patches[{i}].goal"),
                &p["goal"],
                count(&p["goal"]),
                COUNT,
            )?;
        }
    }
    Ok(())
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
pub const SITE_FIELDS: &[&str] = &[
    "name",
    "active",
    "private",
    "kind",
    "lat",
    "lon",
    "elevationM",
    "bortle",
    "timeZone",
    "minAltitude",
    "twilight",
    "efficiency",
    "description",
    "windows",
];

fn short_text(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        !s.trim().is_empty() && s.chars().count() <= 100 && !s.chars().any(char::is_control)
    })
}

fn valid_window(v: &Value) -> bool {
    if !short_text(&v["name"]) || !v["id"].as_str().is_some_and(valid_id) {
        return false;
    }
    let (count, az_min, alt_max) = match v["kind"].as_str() {
        Some("open") => {
            return fields(v, &["name", "kind", "minAltitude"])
                && number(&v["minAltitude"], 0., 89.)
        }
        Some("horizon") => (2..=360, 0., 89.),
        Some("polygon") => (3..=128, -180., 90.),
        _ => return false,
    };
    let Some(points) = v["points"].as_array() else {
        return false;
    };
    if !fields(v, &["name", "kind", "points"])
        || !count.contains(&points.len())
        || !points
            .iter()
            .all(|p| pair(p) && number(&p[0], az_min, 360.) && number(&p[1], 0., alt_max))
    {
        return false;
    }
    if v["kind"] == "horizon" {
        // Both ends may describe north in a closed .hrz profile.
        let mut samples = points
            .iter()
            .map(|p| (p[0].as_f64().unwrap(), p[1].as_f64().unwrap()))
            .collect::<Vec<_>>();
        samples.sort_by(|a, b| a.0.total_cmp(&b.0));
        let first = samples[0];
        let last = samples[samples.len() - 1];
        return !samples.windows(2).any(|p| p[0].0 == p[1].0)
            && (first.0 != 0. || last.0 != 360. || first.1 == last.1);
    }
    true
}

fn valid_site(v: &Value) -> bool {
    let mut ids = BTreeSet::new();
    fields(v, SITE_FIELDS)
        && short_text(&v["name"])
        && v["active"].is_boolean()
        && v["private"].is_boolean()
        && ["kind", "timeZone"]
            .iter()
            .all(|k| v[*k].is_null() || short_text(&v[*k]))
        && [
            ("lat", -90., 90.),
            ("lon", -180., 180.),
            ("minAltitude", 0., 89.),
            ("twilight", -24., 0.),
            ("efficiency", 1., 100.),
        ]
        .iter()
        .all(|(k, min, max)| v[*k].is_number() && number(&v[*k], *min, *max))
        && number(&v["elevationM"], -500., 9000.)
        && (v["bortle"].is_null() || v["bortle"].as_u64().is_some_and(|n| (1..=9).contains(&n)))
        && optional_text(&v["description"], 3000)
        && v.get("windows").is_none_or(|ws| {
            ws.as_array().is_some_and(|a| {
                a.len() <= 16
                    && a.iter()
                        .all(|w| valid_window(w) && ids.insert(w["id"].as_str().unwrap()))
            })
        })
}

fn mount_mode(v: &Value) -> bool {
    matches!(v.as_str(), Some("altaz" | "equatorial"))
}

pub const DEVICE_FIELDS: &[&str] = &[
    "supportedMountModes",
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
    "deviceId",
    "mountMode",
    "siteId",
    "ambientC",
    "sensorC",
    "humidity",
    "gain",
    "note",
];
fn valid_device(v: &Value) -> bool {
    fields(v, DEVICE_FIELDS)
        && v.get("supportedMountModes").is_none_or(|m| {
            m.as_array().is_some_and(|a| {
                a.len() <= 2 && a.iter().all(mount_mode) && (a.len() < 2 || a[0] != a[1])
            })
        })
        && short_text(&v["name"])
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
    let identity: &[&str] = if let Some(recording) = v.get("recordingId") {
        let Some(id) = recording.as_str().filter(|id| valid_id(id)) else {
            return false;
        };
        if v["id"] != video_capture_id(id) {
            return false;
        }
        &["id", "recordingId"]
    } else {
        let (Some(work), Some(start), Some(target)) = (
            v["workId"].as_str(),
            v["start"].as_str(),
            v["target"].as_str(),
        ) else {
            return false;
        };
        if !valid_id(work) || v["id"] != capture_id(work, start, target) {
            return false;
        }
        &["id", "workId", "start", "target"]
    };
    v.as_object().is_some_and(|o| {
        o.keys()
            .all(|k| identity.contains(&k.as_str()) || CAPTURE_FIELDS.contains(&k.as_str()))
    }) && ["deviceId", "siteId"]
        .iter()
        .all(|k| v[*k].is_null() || v[*k].as_str().is_some_and(valid_id))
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
            "works" | "marks" | "plans" | "devices" | "sites" | "captures"
        )
    {
        return Err("无效的记录 ID".into());
    }
    let Some(v) = value else {
        return Err("本版本不接受同步删除".into());
    };
    check(id, "id", &v["id"], v["id"] == id, id)?;
    let limit = if collection == "works" {
        4 * 1024 * 1024
    } else {
        1024 * 1024
    };
    let len = v.to_string().len();
    if len > limit {
        return Err(format!("{key} JSON={len} 字节，允许最多 {limit} 字节"));
    }
    let ok = match collection {
        "works" => return validate_work(v),
        "devices" => valid_device(v),
        "sites" => valid_site(v),
        "captures" => {
            if let Some(mode) = v.get("mountMode") {
                check(
                    id,
                    "mountMode",
                    mode,
                    mount_mode(mode),
                    "altaz / equatorial 或省略",
                )?;
            }
            valid_capture(v)
        }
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
    let mut recordings = BTreeMap::new();
    for (k, v) in items {
        validate_entity(k, &Some(v.clone()))?;
        if let Some(work) = k.strip_prefix("works/") {
            for t in v["times"].as_array().unwrap() {
                if !sessions.insert(session_id(work, t)) {
                    return Err(format!("同一目标的观测开始时间重复 {work}"));
                }
            }
            for row in v["videoSessions"].as_array().into_iter().flatten() {
                let id = row["recordingId"].as_str().unwrap();
                let data = (&v["subjectType"], row);
                if recordings
                    .insert(id, data)
                    .is_some_and(|other| other != data)
                {
                    return Err(format!("重复的 recordingId {id} 对应不同录像数据"));
                }
                sessions.insert(video_capture_id(id));
            }
            for id in std::iter::once(&v["id"])
                .chain(v["variants"].as_array().unwrap().iter().map(|x| &x["src"]))
            {
                if !images.insert(id.as_str().unwrap()) {
                    return Err(format!("版本编号重复 {id}"));
                }
            }
        }
    }
    for (k, v) in items {
        if let Some(id) = k.strip_prefix("captures/") {
            if !sessions.contains(id) {
                return Err("找不到对应的观测时段".into());
            }
            if let Some(site) = v["siteId"].as_str() {
                if !items.contains_key(&format!("sites/{site}")) {
                    return Err("找不到拍摄地点".into());
                }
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
