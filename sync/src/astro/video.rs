use super::*;
use chrono::{DateTime, NaiveDate};

// The empty work ID is outside the namespace of legacy observations. Sharing a
// recording between works must also share its editable device, site and notes.
pub fn video_capture_id(recording: &str) -> String {
    capture_id("", recording, "")
}

fn valid_start(s: &str) -> bool {
    (s.len() == 10 && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok())
        || DateTime::parse_from_rfc3339(s).is_ok()
}

fn validate_recording(r: &Value) -> Result<&str> {
    let id = r["recordingId"]
        .as_str()
        .filter(|s| valid_id(s))
        .ok_or("无效的 recordingId")?;
    if !fields(
        r,
        &[
            "recordingId",
            "start",
            "end",
            "durationSeconds",
            "frameIntervalUs",
            "totalFrames",
            "qualifiedFrames",
            "exposureSeconds",
            "filter",
            "format",
            "frameSize",
        ],
    ) || r.get("id").is_some()
    {
        return Err(format!("录像 {id} 只接受拍摄元数据，请检查未知字段"));
    }
    if !r["start"].is_null() && !r["start"].as_str().is_some_and(valid_start) {
        return Err(format!("录像 {id} start 需要日期或带时区时间"));
    }
    if !r["end"].is_null() {
        let instant = |k: &str| {
            r[k].as_str()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        };
        if !matches!((instant("start"),instant("end")), (Some(a),Some(b)) if b >= a) {
            return Err(format!(
                "录像 {id} 需要带时区的起止时间，end 不得早于 start"
            ));
        }
    }
    for key in ["durationSeconds", "frameIntervalUs", "exposureSeconds"] {
        check(
            id,
            key,
            &r[key],
            r[key].is_null() || r[key].as_f64().is_some_and(|n| n > 0. && n <= 1e12),
            "正数或省略",
        )?;
    }
    for key in ["filter", "format"] {
        check(id, key, &r[key], r[key].is_null() || label(&r[key]), LABEL)?;
    }
    let size = &r["frameSize"];
    check(
        id,
        "frameSize",
        size,
        size.is_null() || (pair(size) && count(&size[0]) && count(&size[1])),
        "正整数宽高",
    )?;
    for key in ["totalFrames", "qualifiedFrames"] {
        check(id, key, &r[key], r[key].is_null() || count(&r[key]), COUNT)?;
    }
    if matches!((r["qualifiedFrames"].as_u64(),r["totalFrames"].as_u64()), (Some(q),Some(t)) if q>t)
    {
        return Err(format!("录像 {id} 初筛帧数超过总帧数"));
    }
    Ok(id)
}

pub(super) fn recordings(w: &Value) -> Result<BTreeMap<&str, &Value>> {
    let mut map = BTreeMap::new();
    if let Some(rows) = w.get("videoSessions") {
        for r in rows.as_array().ok_or("videoSessions 要求数组")? {
            let id = validate_recording(r)?;
            if map.insert(id, r).is_some() {
                return Err(format!("重复的 recordingId {id}"));
            }
        }
    }
    if !w["observedAt"].is_null()
        && (!map.is_empty() || !w["observedAt"].as_str().is_some_and(valid_start))
    {
        return Err("observedAt 只用于无录像的成品，填写日期或带时区时间".into());
    }
    Ok(map)
}

pub(super) fn validate_image(
    id: &str,
    im: &Value,
    main: bool,
    records: &BTreeMap<&str, &Value>,
) -> Result<()> {
    for key in im.as_object().ok_or("图片需要对象")?.keys() {
        let allowed = matches!(
            key.as_str(),
            "path"
                | "bytes"
                | "size"
                | "kind"
                | "label"
                | "targets"
                | "role"
                | "group"
                | "orientation"
                | "color"
                | "imagingMethod"
                | "selections"
        ) || if main {
            matches!(
                key.as_str(),
                "id" | "name"
                    | "order"
                    | "subjectType"
                    | "videoSessions"
                    | "observedAt"
                    | "times"
                    | "variants"
                    | "mainTargets"
            )
        } else {
            key == "src"
        };
        if !allowed {
            return Err(format!("日月版本 {id} 不支持字段 {key}"));
        }
    }
    for key in ["orientation", "color", "imagingMethod"] {
        check(
            id,
            key,
            &im[key],
            im[key].is_null() || label(&im[key]),
            LABEL,
        )?;
    }
    let Some(rows) = im.get("selections") else {
        return Ok(());
    };
    let mut seen = BTreeSet::new();
    for s in rows.as_array().ok_or("selections 要求数组")? {
        let recording = s["recordingId"].as_str().ok_or("选帧缺少 recordingId")?;
        let r = records
            .get(recording)
            .ok_or_else(|| format!("版本 {id} 找不到录像 {recording}"))?;
        if !seen.insert(recording)
            || s.get("id").is_some()
            || !fields(
                s,
                &[
                    "recordingId",
                    "globalFrames",
                    "regions",
                    "framesPerRegion",
                    "unionFrames",
                ],
            )
        {
            return Err(format!("版本 {id} 选帧字段无效或重复引用录像 {recording}"));
        }
        let available = r["qualifiedFrames"].as_u64().or(r["totalFrames"].as_u64());
        for key in ["globalFrames", "regions", "framesPerRegion", "unionFrames"] {
            if s[key].is_null() {
                continue;
            }
            check(
                id,
                key,
                &s[key],
                count(&s[key])
                    && (key == "regions"
                        || available.is_none_or(|n| s[key].as_u64().unwrap() <= n)),
                "正整数，选片数不能超过可用帧数",
            )?;
        }
        if let (Some(each), Some(union)) =
            (s["framesPerRegion"].as_u64(), s["unionFrames"].as_u64())
        {
            if union < each || s["regions"].as_u64().is_some_and(|n| union > n * each) {
                return Err(format!("版本 {id} unionFrames 与分区选片数不符"));
            }
        }
    }
    Ok(())
}
