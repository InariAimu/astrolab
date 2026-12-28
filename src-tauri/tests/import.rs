use anyhow::Result;
use astrolab::*;
use astrolab_sync::{self as sync, hash};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageFormat};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Cursor, Write},
    path::Path,
    process::{Command, Stdio},
};

fn fixture(dir: &Path) -> Result<Value> {
    let mut png = Cursor::new(Vec::new());
    DynamicImage::new_rgba8(480, 240).write_to(&mut png, ImageFormat::Png)?;
    fs::write(dir.join("main.png"), png.into_inner())?;
    let mut webp = Cursor::new(Vec::new());
    DynamicImage::new_rgba8(400, 220).write_to(&mut webp, ImageFormat::WebP)?;
    fs::write(dir.join("crop.webp"), webp.into_inner())?;
    let main = json!({"file":"main.png","kind":"全景","frames":12,"sky":[20,40],
        "matrix":[[0.002,0],[0,0.002],[-0.48,-0.24]],"solution":"synthetic"});
    let mut crop = main.clone();
    crop["file"] = json!("crop.webp");
    crop["kind"] = json!("调色");
    crop["src"] = json!("crop");
    crop["label"] = json!("局部");
    crop["sky"] = json!([20.1, 40.1]);
    crop["range"] = json!([1, 2]);
    crop["grid"] = json!([2, 1]);
    crop["depth"] = json!(STANDARD.encode([1, 0, 2, 0]));
    Ok(
        json!({"works":[{"id":"T","name":"双夜","order":0,"seconds":10,"main":main,"variants":[crop],
        "times":[["2026-01-01T20:00:00","2026-01-01T20:02:00",12,12,"LP",120,"T","clock"]]}],
        "devices":[{"id":"scope","name":"Test"}],
        "captures":[{"workId":"T","start":"2026-01-01T20:00:00","target":"T","deviceId":"scope","gain":0}],
        "local":{"site":"private-site","fits":"nas/raw.fits","frames":["private-index"],"token":"test-private"}}),
    )
}

fn cli(root: &Path, manifest: &Value, mode: &str, ok: bool) -> Result<Value> {
    let path = root.parent().unwrap().join("manifest.json");
    fs::write(&path, serde_json::to_vec(manifest)?)?;
    let output = Command::new(env!("CARGO_BIN_EXE_astro"))
        .env("ASTROLAB_DATA_DIR", root)
        .arg("import")
        .arg(path)
        .arg(mode)
        .output()?;
    assert_eq!(
        output.status.success(),
        ok,
        "{} {}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(serde_json::from_slice(&output.stdout)?)
}

fn mcp(root: &Path, name: &str, id: &str) -> Result<Value> {
    call(
        root,
        name,
        if id.is_empty() {
            json!({})
        } else {
            json!({"id":id})
        },
    )
}

fn call(root: &Path, name: &str, args: Value) -> Result<Value> {
    let mut p = Command::new(env!("CARGO_BIN_EXE_astrolab-mcp"))
        .env("ASTROLAB_DATA_DIR", root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    writeln!(
        p.stdin.take().unwrap(),
        "{}",
        json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}})
    )?;
    let out = p.wait_with_output()?;
    assert!(out.status.success());
    Ok(serde_json::from_slice::<Value>(&out.stdout)?["result"].take())
}

fn solar_example() -> Value {
    serde_json::from_str(include_str!("../../docs/examples/mount-solar.json")).unwrap()
}

#[test]
fn dual_mount_and_solar_manifest_roundtrip() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("a");
    let mut old = fixture(dir.path())?["works"][0].take();
    old["id"] = json!("IC434");
    old["times"][0][6] = json!("IC434");
    let legacy = json!({"works":[old],"captures":[{"workId":"IC434","target":"IC434","start":"2026-01-01T20:00:00","note":"手写 EQ"}]});
    cli(&root, &legacy, "--apply", true)?;
    let c = db(&root, false)?;
    let original = entities(&c)?;
    c.execute_batch("DROP VIEW video_selections; DROP VIEW video_sessions; DROP VIEW video_works; PRAGMA user_version=3;")?;
    drop(c);
    let m = solar_example();
    for name in [
        "ic410.png",
        "ic434.png",
        "sun.png",
        "regions.webp",
        "moon.png",
        "mineral.webp",
    ] {
        let size = if matches!(name, "moon.png" | "mineral.webp") {
            960
        } else {
            32
        };
        DynamicImage::new_rgba8(size, size).save(dir.path().join(name))?;
    }
    cli(&root, &m, "--dry-run", true)?;
    assert_eq!(stats(&db(&root, true)?)?["seconds"], 120);
    assert_eq!(cli(&root, &m, "--apply", true)?["applied"], true);
    let mut c = db(&root, false)?;
    let all = entities(&c)?;
    for (k, v) in original {
        assert_eq!(all[&k], v);
    }
    let stats = stats(&c)?;
    assert_eq!(stats["frames"], 12 + 574);
    assert_eq!(stats["seconds"], 120 + 6500);
    assert_eq!(stats["recordings"], 2);
    assert_eq!(stats["videoFrames"], 3531);
    assert_eq!(stats["videoSeconds"], 931.0);
    let query = |sql: &str| c.query_row(sql, [], |r| r.get::<_, i64>(0));
    assert_eq!(query("SELECT count(*) FROM images WHERE subject_type IN ('moon','sun') AND ra_deg IS NULL AND matrix_json IS NULL AND frame_count IS NULL")?,4);
    assert_eq!(query("SELECT count(*) FROM capture_details WHERE mount_mode='equatorial' AND mount_name='赤道仪'")?,2);
    assert_eq!(query("SELECT count(*) FROM capture_details WHERE mount_mode='altaz' AND device_id='seestar-s50'")?,1);
    assert_eq!(query("SELECT count(*) FROM video_sessions WHERE frame_interval_us=94000 AND frame_exposure_s IS NULL AND duration_s=331 AND qualified_frames=1767")?,1);
    assert_eq!(
        query("SELECT union_frames FROM video_selections WHERE regions=152")?,
        1090
    );
    let retry = cli(&root, &m, "--dry-run", true)?;
    for field in ["added", "updated", "assets"] {
        assert_eq!(retry[field], json!([]));
    }
    let checked = Command::new(env!("CARGO_BIN_EXE_astro"))
        .env("ASTROLAB_DATA_DIR", &root)
        .arg("verify")
        .output()?;
    assert!(checked.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&checked.stdout)?["checked"],
        8
    );
    for (path, bad) in [
        ("/devices/0/supportedMountModes", json!(["altaz", "altaz"])),
        ("/captures/2/mountMode", json!("eq")),
        ("/works/2/videoSessions/0/durationSeconds", json!(332)),
        ("/works/2/main/file", json!("sun.png")),
    ] {
        let mut changed = m.clone();
        *changed.pointer_mut(path).unwrap() = bad;
        cli(&root, &changed, "--apply", false)?;
    }
    assert_eq!(entities(&c)?, all);
    let obs = call(
        &root,
        "list_observations",
        json!({"mountMode":"altaz","target":"月球"}),
    )?;
    let row = &obs["structuredContent"]["items"][0];
    assert_eq!(row["start"], "2026-12-28T22:27:46.649101+08:00");
    assert!(row["frameSeconds"].is_null());
    assert_eq!(
        call(&root, "list_observations", json!({"mountMode":"unknown"}))?["structuredContent"]
            ["total"],
        2
    );
    assert_eq!(
        call(&root, "search_works", json!({"query":"赤道仪"}))?["structuredContent"]["total"],
        2
    );
    assert_eq!(
        mcp(&root, "get_work", "Moon_mineral")?["structuredContent"]["work"]["size"],
        json!([960, 960])
    );
    let mut second = m["works"][3].clone();
    second["id"] = json!("Sun_second");
    second["main"] = json!({"file":"regions.webp","kind":"裁切"});
    second.as_object_mut().unwrap().remove("variants");
    let extra = json!({"works":[second]});
    cli(&root, &extra, "--apply", true)?;
    let shared = capture::observation_ids(&entities(&c)?);
    assert_eq!(shared["Sun_20261221"], shared["Sun_second"]);
    let shared_stats = astrolab::stats(&c)?;
    assert_eq!(shared_stats["recordings"], 2);
    assert_eq!(shared_stats["videoSeconds"], 931.0);
    let sun = call(&root, "list_observations", json!({"subjectType":"sun"}))?;
    assert_eq!(sun["structuredContent"]["total"], 1);
    assert_eq!(
        sun["structuredContent"]["items"][0]["workIds"],
        json!(["Sun_20261221", "Sun_second"])
    );
    let old_id = &capture::observation_ids(&all)["IC434"][0];
    let old_key = format!("captures/{old_id}");
    update(
        &mut c,
        &old_key,
        json!({"changes":{"mountMode":"equatorial"}}),
    )?;
    assert_eq!(entities(&c)?[&old_key]["note"], "手写 EQ");
    let export = Command::new(env!("CARGO_BIN_EXE_astro"))
        .env("ASTROLAB_DATA_DIR", &root)
        .arg("export")
        .output()?;
    assert!(export.status.success());
    let restored = root.join("restored");
    cli(
        &restored,
        &serde_json::from_slice(&export.stdout)?,
        "--apply",
        true,
    )?;
    let copy = db(&restored, true)?;
    assert_eq!(entities(&copy)?, entities(&c)?);
    assert_eq!(verify(&restored, &copy)?["stats"], shared_stats);
    Ok(())
}

#[test]
fn cli_append_retry_privacy_and_rollback() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("a");
    let manifest = fixture(dir.path())?;
    let preview = cli(&root, &manifest, "--dry-run", true)?;
    assert_eq!(preview["added"].as_array().unwrap().len(), 3);
    assert_eq!(preview["syncKeys"].as_array().unwrap().len(), 3);
    assert_eq!(preview["assets"], preview["syncFiles"]);
    assert_eq!(preview["assets"].as_array().unwrap().len(), 2);
    assert!(!root.exists());
    let no_mode = Command::new(env!("CARGO_BIN_EXE_astro"))
        .env("ASTROLAB_DATA_DIR", &root)
        .arg("import")
        .arg(dir.path().join("manifest.json"))
        .output()?;
    assert!(!no_mode.status.success() && !root.exists());

    let mut c = db(&root, false)?;
    c.execute_batch("CREATE TRIGGER fail_import BEFORE INSERT ON imports BEGIN SELECT RAISE(ABORT,'forced rollback'); END;")?;
    let failed = cli(&root, &manifest, "--apply", false)?;
    assert!(failed["issues"].to_string().contains("forced rollback"));
    assert_eq!(fs::read_dir(root.join("assets"))?.count(), 0);
    assert!(entities(&c)?.is_empty() && local(&c, "captureRevision")?.is_null());
    c.execute_batch("DROP TRIGGER fail_import")?;
    assert_eq!(cli(&root, &manifest, "--apply", true)?["applied"], true);
    assert_eq!(stats(&c)?["gridWorks"], 1);
    assert_eq!(stats(&c)?["gridImages"], 1);
    assert_eq!(local(&c, "worksRevision")?, 1);
    let digest = hash(&serde_json::to_vec(&manifest)?);
    assert_eq!(
        local(&c, &format!("imports/{digest}"))?["local"],
        manifest["local"]
    );
    let all = entities(&c)?;
    for excluded in [
        "private",
        "raw.fits",
        "token",
        "main.png",
        "crop.webp",
        "file",
        "site",
    ] {
        assert!(!json!(all).to_string().contains(excluded));
    }
    assert_eq!(
        c.query_row("SELECT gain FROM capture_details", [], |r| r
            .get::<_, i32>(0))?,
        0
    );
    let mark = json!({"id":"crop","note":"test","favorite":true});
    update(&mut c, "marks/crop", mark.clone())?;
    let retry = cli(&root, &manifest, "--apply", true)?;
    for field in ["added", "updated", "assets"] {
        assert_eq!(retry[field], json!([]));
    }
    assert_eq!(local(&c, "captureRevision")?, 1);
    assert_eq!(
        c.query_row("SELECT count(*) FROM imports", [], |r| r.get::<_, i32>(0))?,
        1
    );
    let mut variant = manifest["works"][0]["variants"][0].clone();
    variant["src"] = json!("graded");
    let append = json!({"works":[{"id":"T","variants":[variant],
        "times":[["2026-01-02T20:00:00","2026-01-02T20:03:00",18,19,"LP",180,"T","clock"]]}]});
    assert_eq!(
        cli(&root, &append, "--apply", true)?["updated"],
        json!(["works/T"])
    );
    cli(&root, &append, "--apply", true)?;
    assert_eq!(local(&c, "captureRevision")?, 2);
    assert_eq!(entities(&c)?["marks/crop"], mark);
    assert_eq!(
        stats(&c)?,
        json!({"works":1,"images":3,"sessions":2,"frames":30,"seconds":300,"gridWorks":1,"gridImages":2,"patches":0})
    );
    assert_eq!(
        c.query_row("SELECT frame_count FROM images WHERE id='T'", [], |r| r
            .get::<_, i32>(0))?,
        12
    );
    let saved = entities(&c)?;
    let mut conflict = manifest.clone();
    conflict["works"][0]["variants"][0]["file"] = json!("main.png");
    for mode in ["--dry-run", "--apply"] {
        let out = cli(&root, &conflict, mode, false)?;
        assert!(out["conflicts"].to_string().contains("crop"));
    }
    let mut private = manifest.clone();
    private["works"][0]["main"]["site"] = json!({"lat":1});
    assert!(cli(&root, &private, "--apply", false)?["issues"]
        .to_string()
        .contains("site"));
    assert_eq!(entities(&c)?, saved);
    assert_eq!(fs::read_dir(root.join("assets"))?.count(), 2);
    Ok(())
}

#[test]
fn reject_damaged_or_disguised_assets_and_wrong_dimensions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("a");
    let mut m = fixture(dir.path())?;
    let png = fs::read(dir.path().join("main.png"))?;
    fs::write(dir.path().join("fake.webp"), &png)?;
    fs::write(dir.path().join("truncated.png"), &png[..png.len() - 10])?;
    for file in ["fake.webp", "truncated.png"] {
        m["works"][0]["main"]["file"] = json!(file);
        assert!(!cli(&root, &m, "--apply", false)?["issues"]
            .as_array()
            .unwrap()
            .is_empty());
        assert!(!root.exists());
    }
    m["works"][0]["main"]["file"] = json!("main.png");
    cli(&root, &m, "--apply", true)?;
    let c = db(&root, false)?;
    let mut all = entities(&c)?;
    all.get_mut("works/T").unwrap()["size"] = json!([481, 240]);
    persist(&c, &all)?;
    assert!(verify(&root, &c)?["issues"].to_string().contains("size"));
    let mut bad = png.clone();
    bad[0] = 0;
    let rel = format!("assets/{}.png", hash(&bad));
    fs::write(root.join(&rel), bad)?;
    all.get_mut("works/T").unwrap()["path"] = json!(rel);
    persist(&c, &all)?;
    assert!(verify(&root, &c)?["issues"].to_string().contains("文件头"));
    Ok(())
}

fn cells(index: usize) -> Vec<u8> {
    (0..240 * 240)
        .flat_map(|n| ((n / 240 % 12 + index) as u16).to_le_bytes())
        .collect()
}

#[tokio::test]
async fn mixed_formats_and_sixteen_grids_over_loopback() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let a = dir.path().join("a");
    let b = dir.path().join("b");
    let mut m = fixture(dir.path())?;
    m["sites"] = json!([{"id":"home","name":"测试台","lat":21.456,"lon":102.123,"elevationM":159,
        "windows":[{"id":"west","name":"西窗","kind":"polygon","points":[[220,40],[250,40],[245,60]]}]}]);
    m["captures"][0]["siteId"] = json!("home");
    let w = &mut m["works"][0];
    w["targets"] = json!(["M42", "M43"]);
    w["main"]["targets"] = json!(["M43"]);
    w["main"]["role"] = json!("featured");
    w["main"]["group"] = json!("v4");
    let variant = w["variants"][0].clone();
    let grid = |mut im: Value, i: usize| {
        im["grid"] = json!([240, 240]);
        im["range"] = json!([i, i + 11]);
        im["depth"] = json!(STANDARD.encode(cells(i)));
        im
    };
    w["main"] = grid(w["main"].clone(), 0);
    w["variants"] = json!((1..16)
        .map(|i| {
            let mut v = grid(variant.clone(), i);
            v["src"] = json!(format!("crop{i}"));
            v["role"] = json!(["featured", "stack", "archive", "variant"][i % 4]);
            v["group"] = json!(format!("v{}", 4 - i / 4));
            v["targets"] = json!(["M42"]);
            v
        })
        .collect::<Vec<_>>());
    let mut example = solar_example();
    for index in [2, 3] {
        let mut work = example["works"][index].take();
        work["main"]["file"] = json!("main.png");
        work["variants"][0]["file"] = json!("crop.webp");
        m["works"].as_array_mut().unwrap().push(work);
        m["captures"]
            .as_array_mut()
            .unwrap()
            .push(example["captures"][index].take());
    }
    m["devices"]
        .as_array_mut()
        .unwrap()
        .push(example["devices"][0].take());
    cli(&a, &m, "--apply", true)?;
    let ca = db(&a, true)?;
    let all = entities(&ca)?;
    assert!(all["works/T"].to_string().len() < 100_000);
    assert_eq!(verify(&a, &ca)?["checked"], 20);
    let auth = dir.path().join("tokens.json");
    let ta = hash(b"test-1");
    let tb = hash(b"test-2");
    fs::write(
        &auth,
        json!({"a":hash(ta.as_bytes()),"b":hash(tb.as_bytes())}).to_string(),
    )?;
    let service = sync::server::Service::open(dir.path().join("server"), auth).unwrap();
    let server_id = service.server_id.clone();
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let url = format!("http://{}", socket.local_addr()?);
    let task = tokio::spawn(async move {
        axum::serve(socket, sync::server::router(service))
            .await
            .unwrap()
    });
    assert_eq!(
        exchange::run(&a, &url, "a", ta, false).await?["uploaded"],
        2
    );
    assert_eq!(
        exchange::run(&b, &url, "b", tb, false).await?["downloaded"],
        2
    );
    let http = reqwest::Client::builder().no_proxy().build()?;
    let mut invalid = all["works/T"].clone();
    invalid["variants"][0]["bytes"] = json!(1);
    for (protocol, code) in [(4, 409), (sync::PROTOCOL, 400)] {
        let response = http
            .post(format!("{url}/v1/push"))
            .bearer_auth(hash(b"test-1"))
            .json(
                &json!({"serverId":server_id,"deviceId":"a","protocol":protocol,
            "mutations":[{"key":"works/T","baseRevision":1,"value":invalid}]}),
            )
            .send()
            .await?;
        assert_eq!(response.status().as_u16(), code);
        if protocol == sync::PROTOCOL {
            assert!(response.text().await?.contains("crop1 bytes=1"));
        }
    }
    let cb = db(&b, false)?;
    let remote = entities(&cb)?;
    assert_eq!(remote, all);
    assert_eq!(remote["works/T"]["targets"], json!(["M42", "M43"]));
    assert_eq!(remote["works/T"]["mainTargets"], json!(["M43"]));
    assert_eq!(
        cb.query_row(
            "SELECT site_name FROM capture_details WHERE site_id='home'",
            [],
            |r| r.get::<_, String>(0)
        )?,
        "测试台"
    );
    assert_eq!(
        cb.query_row(
            "SELECT image_group FROM images WHERE image_role='stack' and ordinal=13",
            [],
            |r| r.get::<_, String>(0)
        )?,
        "v1"
    );
    assert_eq!(stats(&cb)?["seconds"], 120);
    assert_eq!(stats(&cb)?["recordings"], 2);
    assert_eq!(stats(&cb)?["videoSeconds"], 931.0);
    let public_manifest = import::export_manifest(&cb)?;
    assert_eq!(public_manifest["sites"], json!([]));
    assert!(!public_manifest.to_string().contains("siteId"));
    assert_eq!(
        call(&b, "search_works", json!({"query":"NGC 1976"}))?["structuredContent"]["total"],
        1
    );
    let save = json!({"id":"home","changes":{"description":"庭院"}});
    assert_eq!(call(&b, "save_site", save.clone())?["isError"], true);
    put_local(&cb, "mcpWrite", &json!(true))?;
    for result in [
        call(&b, "save_site", save)?,
        call(&b, "list_sites", json!({}))?,
    ] {
        let text = result.to_string();
        assert!(text.contains("西窗") && text.contains("庭院"));
        for field in [
            "lat",
            "lon",
            "elevationM",
            "points",
            "21.456",
            "102.123",
            "west",
        ] {
            assert!(!text.contains(field), "{text}");
        }
    }
    assert_eq!(
        call(
            &b,
            "save_site",
            json!({"id":"home","changes":{"private":false}})
        )?["isError"],
        true
    );
    assert_eq!(
        call(
            &b,
            "save_site",
            json!({"id":"public","changes":{"name":"山顶","private":false,"lat":1,"lon":2}})
        )?["structuredContent"]["lat"],
        1
    );
    let obs = &capture::observation_ids(&remote)["T"][0];
    assert_eq!(
        call(
            &b,
            "update_observation",
            json!({"id":obs,"changes":{"siteId":"public"}})
        )?["structuredContent"]["siteId"],
        "public"
    );
    put_local(&cb, "mcp", &json!(false))?;
    assert_eq!(call(&b, "list_sites", json!({}))?["isError"], true);
    put_local(&cb, "mcp", &json!(true))?;
    assert_eq!(verify(&b, &cb)?["issues"], json!([]));
    assert_eq!(
        cb.query_row(
            "SELECT count(*) FROM local WHERE key LIKE 'imports/%'",
            [],
            |r| r.get::<_, i32>(0)
        )?,
        0
    );
    assert_eq!(cli(&a, &m, "--dry-run", true)?["syncKeys"], json!([]));
    let mut view = remote["works/T"].clone();
    assert!(view["depth"].as_str().unwrap().starts_with("z1:"));
    sync::expand_depth(&mut view).unwrap();
    for (i, im) in std::iter::once(&view)
        .chain(view["variants"].as_array().unwrap())
        .enumerate()
    {
        assert_eq!(STANDARD.decode(im["depth"].as_str().unwrap())?, cells(i));
    }
    assert_eq!(
        mcp(&b, "library_stats", "")?["structuredContent"]["gridImages"],
        16
    );
    let meta = mcp(&b, "get_work", "crop1")?;
    assert_eq!(
        meta["structuredContent"]["work"]["variants"]
            .as_array()
            .unwrap()
            .len(),
        15
    );
    assert!(!meta.to_string().contains("\"depth\""));
    assert_eq!(mcp(&b, "get_thumbnail", "crop1")?["isError"], true);
    put_local(&cb, "thumbnails", &json!(true))?;
    for (id, source, ext) in [("T", "main.png", "png"), ("crop1", "crop.webp", "webp")] {
        let thumb = mcp(&b, "get_thumbnail", id)?;
        let data = STANDARD.decode(thumb["content"][1]["data"].as_str().unwrap())?;
        assert_eq!(image::guess_format(&data)?, ImageFormat::Png);
        let decoded = image::load_from_memory(&data)?;
        assert_eq!(decoded.width().max(decoded.height()), 384);
        let rel: String =
            cb.query_row("SELECT path FROM images WHERE id=?1", [id], |r| r.get(0))?;
        let dest = dir.path().join(format!("export.{ext}"));
        assert!(media::export(&b, &rel, &dir.path().join("other.jpg")).is_err());
        media::export(&b, &rel, &dest)?;
        assert_eq!(fs::read(dest)?, fs::read(dir.path().join(source))?);
    }
    let mut baseline = local(&cb, "baseline")?;
    baseline["conflicts"]["works/T"] =
        json!({"key":"works/T","local":all["works/T"],"remote":remote["works/T"]});
    put_local(&cb, "baseline", &baseline)?;
    let diff = exchange::compare(&cb, "works/T")?;
    assert!(!diff.to_string().contains("\"depth\""));
    assert_eq!(diff["remote"]["variants"][0]["grid"], json!([240, 240]));
    task.abort();
    let _ = task.await;
    Ok(())
}

#[test]
fn migrate_v2_and_import_sites_only() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("a");
    fs::create_dir(&root)?;
    let old = rusqlite::Connection::open(root.join("astrolab.sqlite3"))?;
    old.execute_batch("CREATE TABLE entities(key TEXT PRIMARY KEY,body TEXT CHECK(key NOT LIKE 'sites/%')) WITHOUT ROWID;
        CREATE TABLE local(key TEXT PRIMARY KEY, body TEXT);
        INSERT INTO local VALUES('mcp','false');
        INSERT INTO entities VALUES('devices/one','{\"id\":\"one\",\"name\":\"Scope\",\"active\":true}');
        CREATE VIEW works AS SELECT * FROM entities;
        CREATE VIEW observations AS SELECT * FROM works;
        CREATE VIEW images AS SELECT * FROM works;
        CREATE VIEW patches AS SELECT * FROM works;
        CREATE VIEW capture_details AS SELECT * FROM observations;
        PRAGMA user_version=2;")?;
    drop(old);
    let manifest = json!({"sites":[{"id":"porch","name":"测试","lat":0,"lon":0}]});
    cli(&root, &manifest, "--dry-run", true)?;
    let version = |c: &rusqlite::Connection| {
        c.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
    };
    assert_eq!(version(&db(&root, true)?)?, 2);
    cli(&root, &manifest, "--apply", true)?;
    let mut c = db(&root, false)?;
    assert_eq!(version(&c)?, 4);
    assert_eq!(local(&c, "mcp")?, false);
    assert_eq!(entities(&c)?["devices/one"]["name"], "Scope");
    assert_eq!(entities(&c)?["sites/porch"]["minAltitude"], 30);
    update(&mut c, "defaultSite", json!("porch"))?;
    update(&mut c, "sites/porch", json!({"changes":{"active":false}}))?;
    assert!(local(&c, "defaultSite")?.is_null());
    assert!(update(&mut c, "defaultSite", json!("porch")).is_err());
    Ok(())
}
