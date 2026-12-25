use astrolab::*;
use astrolab_sync::{hash, server};
use serde_json::json;

#[test]
fn readers_keep_their_snapshot_and_a_waiting_writer_resumes() -> anyhow::Result<()> {
    let dir = tempfile::tempdir()?;
    let mut writer = db(dir.path(), false)?;
    let mut reader = db(dir.path(), true)?;
    let mode: String = reader.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
    assert_eq!(mode, "wal");
    let snapshot = reader.transaction()?;
    assert!(local(&snapshot, "layers")?.is_null());
    update(&mut writer, "layers", json!({"gridMode":"zenith"}))?;
    assert!(local(&snapshot, "layers")?.is_null());
    snapshot.commit()?;
    assert_eq!(local(&reader, "layers")?["gridMode"], "zenith");

    let (tx, rx) = std::sync::mpsc::channel();
    on_database_wait(move || {
        let _ = tx.send(());
    });
    let lock = writer.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let root = dir.path().to_owned();
    let other = std::thread::spawn(move || {
        update(
            &mut db(&root, false)?,
            "layers",
            json!({"gridMode":"equatorial"}),
        )
    });
    rx.recv_timeout(std::time::Duration::from_secs(4))?;
    assert_eq!(local(&reader, "layers")?["gridMode"], "zenith");
    lock.commit()?;
    other.join().unwrap()?;
    assert_eq!(local(&reader, "layers")?["gridMode"], "equatorial");
    Ok(())
}

#[test]
fn moving_a_plan_preserves_completed_slots_and_recent_edits() -> anyhow::Result<()> {
    let dir = tempfile::tempdir()?;
    let mut c = db(dir.path(), false)?;
    let item = |key| json!({"key":key,"id":key,"name":key,"patch":"","ra":1,"dec":2,"goal":900});
    update(
        &mut c,
        "planEdit",
        json!({"add":[item("a"),item("b"),item("c")]}),
    )?;
    update(&mut c, "planEdit", json!({"key":"b","completed":true}))?;
    update(&mut c, "planEdit", json!({"key":"a","goal":1200}))?;
    update(&mut c, "planEdit", json!({"key":"a","move":1}))?;
    let rows = &entities(&c)?["plans/queue"]["items"];
    assert_eq!(rows[0]["key"], "c");
    assert_eq!(rows[1]["key"], "b");
    assert_eq!(rows[2]["goal"], 1200);
    update(&mut c, "planEdit", json!({"key":"a","move":-1}))?;
    assert_eq!(entities(&c)?["plans/queue"]["items"][0]["key"], "a");
    Ok(())
}

#[tokio::test]
async fn offline_changes_conflict_and_resume() -> anyhow::Result<()> {
    let dir = tempfile::tempdir()?;
    let tokens = dir.path().join("auth.json");
    let a = dir.path().join("a");
    let b = dir.path().join("b");
    let token_a = hash(b"a:test only");
    let token_b = hash(b"b:test only");
    std::fs::write(
        &tokens,
        json!({"a":hash(token_a.as_bytes()),"b":hash(token_b.as_bytes())}).to_string(),
    )?;
    let service = server::Service::open(dir.path().join("server"), tokens).unwrap();
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let url = format!("http://{}", socket.local_addr()?);
    let task =
        tokio::spawn(async move { axum::serve(socket, server::router(service)).await.unwrap() });
    let mut ca = db(&a, false)?;
    let mut cb = db(&b, false)?;
    let mut f = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(2, 2).write_to(&mut f, image::ImageFormat::Png)?;
    let data = f.into_inner();
    let path = format!("assets/{}.png", hash(&data));
    std::fs::write(a.join(&path), &data)?;
    let mut items = entities(&ca)?;
    items.insert("works/T1".into(),json!({"id":"T1","name":"test","size":[2,2],"path":path,"order":0,"solution":"synthetic","bytes":data.len(),"seconds":1,"times":[["2020-01-01","2020-01-02",1,1,"LP",1,"T1","test"]],"kind":"test","variants":[],"sky":[1,1],"matrix":[[1,0],[0,1],[0,0]]}));
    items.get_mut("works/T1").unwrap()["patches"] = json!([
        {"id":"A","name":"arc","ra":2.5,"dec":1,"goal":900,"baseline":20}
    ]);
    persist(&ca, &items)?;
    put_local(&ca, "site", &json!({"private":true}))?;
    let capture_key = format!(
        "captures/{}",
        astrolab::capture::observation_ids(&items)["T1"][0]
    );
    update(
        &mut ca,
        "devices/scope",
        json!({"changes":{"name":"Telescope","description":"A\nB"}}),
    )?;
    update(
        &mut ca,
        "sites/hill",
        json!({"changes":{"name":"Hill","lat":1,"lon":2},"makeDefault":true}),
    )?;
    update(
        &mut ca,
        "skySelection",
        json!({"siteId":"hill","windowId":null}),
    )?;
    update(
        &mut ca,
        &capture_key,
        json!({"changes":{"deviceId":"scope","siteId":"hill","ambientC":-4.5,"gain":0}}),
    )?;
    put_local(&ca, "mcpWrite", &json!(true))?;
    let run_a = || exchange::run(&a, &url, "a", token_a.clone(), false);
    let run_b = || exchange::run(&b, &url, "b", token_b.clone(), false);
    assert!(exchange::run(&b, &url, "b", "x".repeat(36), false)
        .await
        .is_err());
    let first = run_a().await?;
    assert_eq!(first["uploaded"], 1);
    assert_eq!(first["decoded"], 1);
    assert_eq!(run_b().await?["downloaded"], 1);
    assert_eq!(std::fs::read(b.join(&path))?, data);
    assert_eq!(run_b().await?["decoded"], 0);
    // A changed file of identical length must not be accepted by the warm cache.
    let mut damaged = data.clone();
    damaged[0] ^= 1;
    std::fs::write(b.join(&path), damaged)?;
    std::fs::File::options()
        .write(true)
        .open(b.join(&path))?
        .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(100))?;
    assert!(run_b().await.is_err());
    assert_eq!(verify(&b, &cb)?["issues"].as_array().unwrap().len(), 1);
    std::fs::write(b.join(&path), &data)?;
    assert!(local(&cb, "site")?.is_null());
    assert!(local(&cb, "mcpWrite")?.is_null());
    assert_eq!(entities(&cb)?[&capture_key]["ambientC"], -4.5);
    assert_eq!(entities(&cb)?["devices/scope"]["description"], "A\nB");
    assert_eq!(entities(&cb)?["sites/hill"]["private"], true);
    assert_eq!(entities(&cb)?[&capture_key]["siteId"], "hill");
    assert!(local(&cb, "defaultSite")?.is_null() && local(&cb, "selectedSiteId")?.is_null());
    update(
        &mut cb,
        "sites/hill",
        json!({"changes":{"active":false,"lon":20}}),
    )?;
    let previous = entities(&cb)?[&capture_key].clone();
    update(
        &mut cb,
        &capture_key,
        json!({"expected":previous,"changes":{"humidity":0}}),
    )?;
    assert!(update(
        &mut cb,
        &capture_key,
        json!({"expected":previous,"changes":{"humidity":34}})
    )
    .is_err());
    assert!(update(
        &mut cb,
        &capture_key,
        json!({"changes":{"deviceId":"missing"}})
    )
    .is_err());
    assert!(update(&mut cb, &capture_key, json!({"changes":{"humidity":102}})).is_err());
    assert_eq!(entities(&cb)?[&capture_key]["humidity"], 0);
    run_b().await?;
    assert_eq!(run_a().await?["uploaded"], 0);
    assert_eq!(entities(&ca)?["sites/hill"]["lon"], 20);
    assert!(local(&ca, "defaultSite")?.is_null() && local(&ca, "selectedSiteId")?.is_null());
    let key = "marks/T1";
    update(&mut ca, key, json!({"id":"T1","favorite":true,"note":"a"}))?;
    update(&mut cb, key, json!({"id":"T1","favorite":false,"note":"b"}))?;
    run_a().await?;
    assert_eq!(run_b().await?["conflicts"], 1);
    let diff = exchange::compare(&cb, key)?;
    assert_eq!(diff["local"]["note"], "b");
    assert_eq!(diff["remote"]["note"], "a");
    exchange::resolve(&b, key, false)?;
    run_b().await?;
    run_a().await?;
    assert_eq!(entities(&ca)?[key]["note"], "b");
    // A suggestion is synced with its work, but only accepting it creates a plan.
    let plan_key = "plans/queue";
    assert_eq!(entities(&cb)?["works/T1"]["patches"][0]["goal"], 900);
    assert!(!entities(&cb)?.contains_key(plan_key));
    let patch =
        json!({"key":"a","id":"T1","patch":"A","name":"T1 A arc","ra":2.5,"dec":1,"goal":900});
    let custom = json!({"key":"custom","id":"自选坐标","custom":true,"patch":"","name":"自选坐标","ra":3,"dec":10,"goal":1800});
    update(&mut ca, "planEdit", json!({"add":[patch,custom]}))?;
    run_a().await?;
    assert_eq!(run_b().await?["skyChanged"], false);
    let edit = |c: &mut rusqlite::Connection, v| update(c, "planEdit", v);
    edit(&mut cb, json!({"key":"a","goal":1200}))?;
    edit(&mut cb, json!({"key":"a","completed":true}))?;
    let mut alias = patch.clone();
    alias["key"] = json!("a-from-another-version");
    edit(&mut cb, json!({"add":[alias]}))?;
    assert!(edit(&mut cb, json!({"key":"a","goal":0})).is_err());
    run_b().await?;
    let result = run_a().await?;
    assert_eq!(result["decoded"], 0);
    assert_eq!(result["uploaded"], 0);
    let plans = entities(&ca)?[plan_key]["items"].clone();
    assert_eq!(plans.as_array().unwrap().len(), 2);
    assert_eq!(plans[0]["goal"], 1200);
    assert_eq!(plans[0]["completed"], true);
    assert_eq!(plans[1], custom);
    edit(&mut ca, json!({"key":"a","completed":false}))?;
    edit(&mut ca, json!({"key":"a","remove":true}))?;
    run_a().await?;
    run_b().await?;
    assert_eq!(entities(&cb)?[plan_key]["items"], json!([custom]));
    assert_eq!(entities(&cb)?["works/T1"]["patches"][0]["goal"], 900);
    assert_eq!(entities(&ca)?, entities(&cb)?);
    task.abort();
    Ok(())
}
