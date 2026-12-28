use super::*;
use anyhow::{bail, Context};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::Cursor;

pub fn tools() -> Value {
    let mut tools = vec![];
    for (name,description,properties,required) in [
        ("library_stats","统计作品、版本和深空时段与入选曝光。录像段数、已知时长和素材帧数按 recordingId 独立去重。",json!({}),json!([])),
        ("search_works","按图组、类型、架台模式、别名、版本编号、中文名、年份或滤镜查找作品。返回每组的全部版本。",json!({"query":{"type":"string"},"offset":{"type":"integer","minimum":0}}),json!([])),
        ("get_work","按图组或版本 ID 获取解算、哈希、曝光、观测时段、补拍点。坐标为度，几何覆盖上限与实际曝光不同。",json!({"id":{"type":"string"}}),json!(["id"])),
        ("list_devices","列出拍摄设备及说明。active 为 false 的设备仅保留历史关联。",json!({"offset":{"type":"integer","minimum":0}}),json!([])),
        ("list_sites","查询拍摄地点。私密地点只返回摘要，隐藏坐标、海拔和窗口点集。",json!({"offset":{"type":"integer","minimum":0}}),json!([])),
        ("list_observations","获取观测时段及拍摄参数。使用 observationId 更新指定时段，深空时间为北京时间，录像保留原时区或日期。",json!({"mountMode":{"type":"string","enum":["altaz","equatorial","unknown"]},"subjectType":{"type":"string","enum":["deepSky","moon","sun"]},"deviceId":{"type":"string"},"siteId":{"type":"string"},"target":{"type":"string"},"year":{"type":"integer"},"offset":{"type":"integer","minimum":0}}),json!([])),
        ("list_plans","读取作品补拍建议和已加入的拍摄计划。queue 中 completed 为 true 表示已完成，其他为待拍。目标有效时间以秒计。",json!({}),json!([])),
        ("get_thumbnail","按版本 ID 读取不超过 384 像素的 PNG 预览，须在桌面设置单独开启。",json!({"id":{"type":"string"}}),json!(["id"]))
    ]{
        tools.push(json!({"name":name,"description":description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},"annotations":{"readOnlyHint":true,"openWorldHint":false}}));
    }
    let text = json!({"type":["string","null"],"maxLength":100});
    let note = json!({"type":["string","null"],"maxLength":3000});
    let optics = json!({"type":["number","null"],"minimum":0.01,"maximum":1000000});
    let temp = json!({"type":["number","null"],"minimum":-273.15,"maximum":1000});
    for (name,description,fields) in [
        ("save_device","创建或更新拍摄设备。先 list_devices 查询，新增时指定唯一英文数字、横线或下划线 ID，必填 name。仅修改 changes 指定的字段，null 清空可选字段。",json!({
            "name":{"type":"string","minLength":1,"maxLength":100},"manufacturer":text,"kind":text,
            "supportedMountModes":{"type":["array","null"],"items":{"enum":["altaz","equatorial"]},"uniqueItems":true},"apertureMm":optics,"focalLengthMm":optics,"sensor":text,"description":note
        })),
        ("save_site","创建或更新拍摄地点。新建必填 name、lat、lon，默认私密。已有私密地点只能在桌面端公开。仅传修改字段。",json!({
            "name":{"type":"string","minLength":1,"maxLength":100},"kind":text,"timeZone":text,"description":note,
            "private":{"type":"boolean"},"lat":{"type":"number","minimum":-90,"maximum":90},
            "lon":{"type":"number","minimum":-180,"maximum":180},
            "elevationM":{"type":["number","null"],"minimum":-500,"maximum":9000},
            "bortle":{"type":["integer","null"],"minimum":1,"maximum":9},
            "minAltitude":{"type":"number","minimum":0,"maximum":89},
            "twilight":{"type":"number","minimum":-24,"maximum":0},
            "efficiency":{"type":"number","minimum":1,"maximum":100},
            "windows":{"type":"array","maxItems":16,"items":{"type":"object","required":["id","name","kind"],
              "properties":{"id":{"type":"string"},"name":{"type":"string"},"kind":{"enum":["open","horizon","polygon"]},
                "minAltitude":{"type":"number"},"points":{"type":"array","items":{"type":"array","minItems":2,"maxItems":2,"items":{"type":"number"}}}}}}
        })),
        ("update_observation","补写已有观测的拍摄元数据。id 取自 list_observations 的 observationId。deviceId 取自 list_devices，siteId 取自 list_sites。温度为摄氏度，湿度为百分数。未提供的字段保留，null 清空。请勿推测未记录的参数。",json!({
            "mountMode":{"enum":["altaz","equatorial",null]},"deviceId":{"type":["string","null"]},"siteId":{"type":["string","null"]},"ambientC":temp,"sensorC":temp,
            "humidity":{"type":["number","null"],"minimum":0,"maximum":100},
            "gain":{"type":["number","null"],"minimum":0,"maximum":1000000},"note":note
        }))
    ]{
        tools.push(json!({"name":name,"description":description,"inputSchema":{
            "type":"object","required":["id","changes"],"additionalProperties":false,
            "properties":{"id":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,128}$"},
              "changes":{"type":"object","properties":fields,"minProperties":1,"additionalProperties":false}}
        },"annotations":{"readOnlyHint":false,"destructiveHint":true,"openWorldHint":false,"idempotentHint":true}}));
    }
    json!(tools)
}
fn site_summary(site: &Value) -> Value {
    if site["private"] == false {
        return site.clone();
    }
    let mut summary = json!({});
    for field in [
        "id",
        "name",
        "active",
        "private",
        "kind",
        "bortle",
        "timeZone",
        "description",
    ] {
        if let Some(value) = site.get(field) {
            summary[field] = value.clone();
        }
    }
    summary["windows"] = Value::Array(
        site["windows"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|w| json!({"name":w["name"],"kind":w["kind"]}))
            .collect(),
    );
    summary
}

fn targets(w: &Value) -> Vec<&str> {
    let mut tags: Vec<_> = match w["targets"].as_array() {
        Some(a) => a.iter().filter_map(Value::as_str).collect(),
        None => w["times"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t[6].as_str())
            .collect(),
    };
    for list in std::iter::once(&w["mainTargets"]).chain(
        w["variants"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|v| &v["targets"]),
    ) {
        tags.extend(
            list.as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str),
        );
    }
    match w["subjectType"].as_str() {
        Some("moon") => tags.extend(["moon", "月球"]),
        Some("sun") => tags.extend(["sun", "太阳"]),
        _ => {}
    }
    tags.sort_unstable();
    tags.dedup();
    tags
}

fn norm(s: &str) -> String {
    s.replace(char::is_whitespace, "").to_uppercase()
}
fn target_key(tag: &str) -> String {
    let key = norm(tag);
    catalog()
        .get(&key)
        .map_or(key, |aliases| aliases[0].clone())
}
fn page(mut items: Vec<Value>, args: &Value) -> Value {
    let offset = args["offset"].as_u64().unwrap_or(0) as usize;
    let count = items.len();
    let end = offset.saturating_add(50).min(count);
    json!({"total":count,"items":items.drain(offset.min(count)..end).collect::<Vec<_>>(),"nextOffset":(end<count).then_some(end)})
}
fn thumbnail(root: &Path, id: &str, items: &Entities, c: &Connection) -> Result<Value> {
    ensure!(
        local(c, "thumbnails")? == true,
        "请先在 AstroLab 设置中开启缩略图读取"
    );
    let img = items
        .iter()
        .filter(|(k, _)| k.starts_with("works/"))
        .flat_map(|(_, w)| std::iter::once(w).chain(w["variants"].as_array().into_iter().flatten()))
        .find(|v| v["id"] == id || v["src"] == id)
        .context("未找到版本 ID")?;
    let rel = img["path"].as_str().context("无图片")?;
    let (raw, hash) = read_original(root, rel)?;
    let mut buf = Cursor::new(Vec::new());
    media::decode(&raw, media::extension(rel)?)?
        .thumbnail(384, 384)
        .write_to(&mut buf, image::ImageFormat::Png)?;
    Ok(
        json!({"metadata":{"id":id,"sha256":hash},"image":{"type":"image","mimeType":"image/png","data":STANDARD.encode(buf.into_inner())}}),
    )
}
pub fn forward(name: &str, args: Value) -> Result<Value> {
    let schema = tools()
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["name"] == name)
        .cloned()
        .context("未知工具")?;
    ensure!(args.is_object(), "参数需要对象");
    for required in schema["inputSchema"]["required"].as_array().unwrap() {
        let field = required.as_str().unwrap();
        ensure!(args.get(field).is_some(), "缺少参数 {field}");
    }
    for (k, v) in args.as_object().unwrap() {
        let prop = &schema["inputSchema"]["properties"][k];
        ensure!(
            match prop["type"].as_str() {
                Some("string") => v.is_string(),
                Some("integer") => v.is_u64(),
                Some("object") => v.is_object(),
                _ => false,
            },
            "参数错误 {k}"
        );
    }
    let root = root()?;
    if matches!(name, "update_observation" | "save_device" | "save_site") {
        // Only the desktop upgrades/creates libraries. MCP never changes permissions or schema.
        let mut connection = Connection::open_with_flags(
            root.join("astrolab.sqlite3"),
            OpenFlags::SQLITE_OPEN_READ_WRITE,
        )?;
        configure_wait(&connection)?;
        let tx = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        ensure!(
            tx.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))? == 4,
            "请先启动新版 AstroLab 升级图库"
        );
        ensure!(local(&tx, "mcp")? != false, "本地 MCP 已关闭");
        ensure!(
            local(&tx, "mcpWrite")? == true,
            "本地 MCP 为只读，请在 Agent 访问中开启元数据写入"
        );
        let collection = match name {
            "save_device" => "devices",
            "save_site" => "sites",
            _ => "captures",
        };
        let key = format!("{collection}/{}", args["id"].as_str().unwrap());
        let updated = capture::edit(&tx, &key, &args["changes"], None, true)?;
        tx.commit()?;
        return Ok(if collection == "sites" {
            site_summary(&updated)
        } else {
            updated
        });
    }
    let mut c = db(&root, true)?;
    let c = c.transaction()?;
    ensure!(local(&c, "mcp")? != false, "本地 MCP 已关闭");
    if name == "library_stats" {
        return stats(&c);
    }
    let all = entities(&c)?;
    let id = args["id"].as_str().unwrap_or("");
    if name == "get_thumbnail" {
        return thumbnail(&root, id, &all, &c);
    }
    let works = || {
        all.iter()
            .filter(|(k, _)| k.starts_with("works/"))
            .map(|(_, v)| v)
    };
    let mut items = Vec::new();
    if name == "list_sites" {
        return Ok(page(
            all.iter()
                .filter(|(k, _)| k.starts_with("sites/"))
                .map(|(_, s)| site_summary(s))
                .collect(),
            &args,
        ));
    }
    if name == "list_devices" {
        return Ok(page(
            all.iter()
                .filter(|(k, _)| k.starts_with("devices/"))
                .map(|(_, v)| v.clone())
                .collect(),
            &args,
        ));
    }
    if name == "list_plans" {
        for w in works() {
            if w.get("patches").is_some() {
                items.push(json!({"work":w["id"],"patches":w["patches"]}))
            }
        }
        return Ok(
            json!({"suggested":items,"queue":all.get("plans/queue").map(|p|p["items"].clone()).unwrap_or(json!([]))}),
        );
    }
    let ids_by_work = capture::observation_ids(&all);
    if name == "list_observations" {
        let mut by_time = Vec::new();
        let mut video_works: std::collections::BTreeMap<&str, Vec<&str>> =
            std::collections::BTreeMap::new();
        for (work, ids) in &ids_by_work {
            if all[&format!("works/{work}")]["videoSessions"].is_array() {
                for id in ids {
                    video_works.entry(id).or_default().push(work);
                }
            }
        }
        for w in works() {
            let work = w["id"].as_str().context("缺少作品 ID")?;
            let subject = w["subjectType"].as_str().unwrap_or("deepSky");
            if args["subjectType"].as_str().is_some_and(|q| q != subject) {
                continue;
            }
            for (slot, observation) in ids_by_work[work].iter().enumerate() {
                let related = video_works.get(observation.as_str());
                if related.is_some_and(|ids| ids[0] != work) {
                    continue;
                }
                let capture = all.get(&format!("captures/{observation}"));
                if ["siteId", "deviceId", "mountMode"].iter().any(|&k| {
                    args[k].as_str().is_some_and(|q| {
                        q != capture
                            .and_then(|c| c[k].as_str())
                            .unwrap_or(if k == "mountMode" { "unknown" } else { "" })
                    })
                }) {
                    continue;
                }
                let (mut row, local) = if subject == "deepSky" {
                    let t = &w["times"][slot];
                    let start = t[0].as_str().context("无开始时间")?;
                    let end = t[1].as_str().context("无结束时间")?;
                    (
                        json!({"work":work,"target":t[6],"start":format!("{start}+08:00"),"end":format!("{end}+08:00"),
                        "selected":t[2],"received":t[3],"exposure_s":t[5],"filter":t[4],"frameSeconds":w["seconds"]}),
                        start.to_owned(),
                    )
                } else {
                    let r = &w["videoSessions"][slot];
                    let start = r["start"].as_str().unwrap_or_default();
                    let local = chrono::DateTime::parse_from_rfc3339(start)
                        .map(|d| {
                            d.with_timezone(&chrono::FixedOffset::east_opt(8 * 3600).unwrap())
                                .format("%Y-%m-%dT%H:%M:%S%.f")
                                .to_string()
                        })
                        .unwrap_or_else(|_| start.to_owned());
                    (
                        json!({"work":work,"workIds":related,"target":subject,"videoSession":r,"start":r["start"],"end":r["end"],
                        "filter":r["filter"],"frameSeconds":r["exposureSeconds"]}),
                        local,
                    )
                };
                if args["year"]
                    .as_u64()
                    .is_some_and(|y| !local.starts_with(&format!("{y}-")))
                    || args["target"].as_str().is_some_and(|q| {
                        target_key(q) != target_key(row["target"].as_str().unwrap_or_default())
                            && !matches!((q, subject), ("月球", "moon") | ("太阳", "sun"))
                    })
                {
                    continue;
                }
                row["observationId"] = json!(observation);
                row["capture"] = json!(capture);
                row["subjectType"] = json!(subject);
                by_time.push((local, row));
            }
        }
        by_time.sort_by(|a, b| a.0.cmp(&b.0));
        items.extend(by_time.into_iter().map(|(_, row)| row));
        return Ok(page(items, &args));
    }
    let query = norm(args["query"].as_str().unwrap_or(""));
    let exact = name == "get_work"
        && works().any(|w| {
            w["id"] == id
                || w["variants"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|v| v["src"] == id)
        });
    for w in works() {
        let ids = std::iter::once(&w["id"])
            .chain(w["variants"].as_array().unwrap().iter().map(|v| &v["src"]))
            .collect::<Vec<_>>();
        let times = w["times"].as_array().unwrap();
        let subject = w["subjectType"].as_str().unwrap_or("deepSky");
        let tags = targets(w);
        let mut aliases = tags.clone();
        for tag in &tags {
            if let Some(set) = catalog().get(&norm(tag)) {
                aliases.extend(set.iter().map(String::as_str));
            }
        }
        let matches = |s: &str| {
            if exact {
                ids.iter().any(|i| **i == s)
            } else {
                ids.iter().any(|i| norm(i.as_str().unwrap()) == norm(s))
                    || aliases.iter().any(|tag| norm(tag) == norm(s))
            }
        };
        let total: u64 = times.iter().map(|t| t[5].as_u64().unwrap()).sum();
        if name == "get_work" && matches(id) {
            let observations = ids_by_work[w["id"].as_str().unwrap()]
                .iter()
                .map(|id| json!({"observationId":id,"capture":all.get(&format!("captures/{id}"))}))
                .collect::<Vec<_>>();
            let metadata = brief(w.clone());
            let markers = ids
                .iter()
                .filter_map(|i| all.get(&format!("marks/{}", i.as_str()?)))
                .collect::<Vec<_>>();
            if subject != "deepSky" {
                return Ok(
                    json!({"work":metadata,"observations":observations,"annotations":markers}),
                );
            }
            return Ok(
                json!({"work":metadata,"observations":observations,"annotations":markers,"totalExposureS":total,"timeZone":"Asia/Shanghai","timesFields":["start","end","selected","received","filter","exposure_s","target","source"],"skyFields":["ra_deg","dec_deg"]}),
            );
        }
        if name != "search_works" {
            continue;
        }
        let modes = ids_by_work[w["id"].as_str().unwrap()]
            .iter()
            .map(|id| {
                match all
                    .get(&format!("captures/{id}"))
                    .and_then(|c| c["mountMode"].as_str())
                {
                    Some("equatorial") => "equatorial 赤道仪",
                    Some("altaz") => "altaz 经纬仪",
                    _ => "unknown 未记录",
                }
            })
            .collect::<Vec<_>>();
        let text = norm(&format!(
            "{} {} {} {} {} {} {} {} {} {}",
            w["name"],
            json!(ids),
            w["times"],
            w["kind"],
            aliases.join(" "),
            subject,
            w["videoSessions"],
            w["observedAt"],
            modes.join(" "),
            std::iter::once(w)
                .chain(w["variants"].as_array().unwrap())
                .flat_map(|im| ["label", "color", "orientation", "imagingMethod"]
                    .into_iter()
                    .filter_map(|k| im[k].as_str()))
                .collect::<Vec<_>>()
                .join(" ")
        ));
        if text.contains(&query) {
            items.push(json!({"id":w["id"],"name":w["name"],"targets":tags,"images":ids,"subjectType":subject,"exposure_s":(subject=="deepSky").then_some(total),"coverage":w["kind"]}));
        }
    }
    if name == "search_works" {
        return Ok(page(items, &args));
    }
    bail!("找不到作品 {id}")
}
