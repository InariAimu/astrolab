use super::*;
use anyhow::{bail, Context};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::Cursor;

pub fn tools() -> Value {
    let mut tools = vec![];
    for (name,description,properties,required) in [
        ("library_stats","统计已入库作品、版本、时段及入选曝光，版本不重复计数。",json!({}),json!([])),
        ("search_works","按图组、别名、版本编号、中文名、年份或滤镜查找作品。返回每组的全部版本。",json!({"query":{"type":"string"},"offset":{"type":"integer","minimum":0}}),json!([])),
        ("get_work","按图组或版本 ID 获取解算、哈希、曝光、观测时段、补拍点。坐标为度，几何覆盖上限与实际曝光不同。",json!({"id":{"type":"string"}}),json!(["id"])),
        ("list_observations","按北京时间和目标筛选真实的拍摄时段，M52 和 NGC7635 分开。",json!({"target":{"type":"string"},"year":{"type":"integer"},"offset":{"type":"integer","minimum":0}}),json!([])),
        ("list_plans","读取补拍点和实际加入的计划。目标有效时间以秒计。",json!({}),json!([])),
        ("get_thumbnail","按版本 ID 读取不超过 384 像素的 PNG 预览，须在桌面设置单独开启。",json!({"id":{"type":"string"}}),json!(["id"]))
    ]{
        tools.push(json!({"name":name,"description":description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},"annotations":{"readOnlyHint":true,"openWorldHint":false}}));
    }
    json!(tools)
}
fn norm(s: &str) -> String {
    s.replace(' ', "").to_uppercase()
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
    let name = astrolab_sync::blob_name(rel).map_err(anyhow::Error::msg)?;
    let path = root.join(rel).canonicalize()?;
    ensure!(
        path.parent() == Some(root.canonicalize()?.join("assets").as_path()),
        "图片路径异常"
    );
    let raw = std::fs::read(path)?;
    ensure!(astrolab_sync::hash(&raw) == name[..64], "图片校验失败");
    let mut buf = Cursor::new(Vec::new());
    image::load_from_memory_with_format(&raw, image::ImageFormat::Png)?
        .thumbnail(384, 384)
        .write_to(&mut buf, image::ImageFormat::Png)?;
    Ok(
        json!({"metadata":{"id":id,"sha256":&name[..64]},"image":{"type":"image","mimeType":"image/png","data":STANDARD.encode(buf.into_inner())}}),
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
    for (k, v) in args.as_object().unwrap() {
        let prop = &schema["inputSchema"]["properties"][k];
        ensure!(
            match prop["type"].as_str() {
                Some("string") => v.is_string(),
                Some("integer") => v.is_u64(),
                _ => false,
            },
            "参数错误 {k}"
        );
    }
    let root = root()?;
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
    if name == "list_observations" {
        let mut stmt=c.prepare("SELECT work_id,target,start_iso,end_iso,selected,received,exposure_s,filter FROM observations ORDER BY start_iso")?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let s = |i| r.get::<_, String>(i);
            if args["target"]
                .as_str()
                .is_some_and(|q| norm(q) != s(1).unwrap_or_default())
            {
                continue;
            }
            let start = s(2)?;
            if args["year"]
                .as_u64()
                .is_some_and(|yr| !start.starts_with(&format!("{yr}-")))
            {
                continue;
            }
            items.push(json!({"work":s(0)?,"target":s(1)?,"start":start,"end":s(3)?,"selected":r.get::<_,u32>(4)?,"received":r.get::<_,u32>(5)?,"exposure_s":r.get::<_,u32>(6)?,"filter":s(7)?}));
        }
        return Ok(page(items, &args));
    }
    let query = norm(args["query"].as_str().unwrap_or(""));
    for w in works() {
        let ids = std::iter::once(&w["id"])
            .chain(w["variants"].as_array().unwrap().iter().map(|v| &v["src"]))
            .collect::<Vec<_>>();
        let times = w["times"].as_array().unwrap();
        let alias = if w["id"] == "NGC281" {
            "NGC281W"
        } else if w["id"] == "M52" {
            "NGC7635 气泡星云"
        } else if w["id"] == "V743" {
            "V743 Cassiopeiae"
        } else {
            ""
        };
        let matches = |s: &str| {
            ids.iter().any(|i| norm(i.as_str().unwrap()) == norm(s))
                || (!s.is_empty()
                    && (norm(alias) == norm(s) || alias.split(' ').any(|a| norm(a) == norm(s))))
        };
        let total: u64 = times.iter().map(|t| t[5].as_u64().unwrap()).sum();
        if name == "get_work" && matches(id) {
            let mut metadata = w.clone();
            metadata.as_object_mut().unwrap().remove("depth");
            let markers = ids
                .iter()
                .filter_map(|i| all.get(&format!("marks/{}", i.as_str()?)))
                .collect::<Vec<_>>();
            return Ok(
                json!({"work":metadata,"annotations":markers,"totalExposureS":total,"timeZone":"Asia/Shanghai","timesFields":["start","end","selected","received","filter","exposure_s","target","source"],"skyFields":["ra_deg","dec_deg"]}),
            );
        }
        let text = norm(&format!(
            "{} {} {} {} {}",
            w["name"],
            json!(ids),
            w["times"],
            w["kind"],
            alias
        ));
        if name == "search_works" && text.contains(&query) {
            items.push(json!({"id":w["id"],"name":w["name"],"images":ids,"exposure_s":total,"coverage":w["kind"]}));
        }
    }
    if name == "search_works" {
        return Ok(page(items, &args));
    }
    bail!("找不到作品 {id}")
}
