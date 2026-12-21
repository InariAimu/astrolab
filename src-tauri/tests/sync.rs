use astrolab::*;
use astrolab_sync::{hash, server};
use serde_json::json;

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
        &capture_key,
        json!({"changes":{"deviceId":"scope","ambientC":-4.5,"gain":0}}),
    )?;
    put_local(&ca, "mcpWrite", &json!(true))?;
    let run_a = || exchange::run(&a, &url, "a", token_a.clone(), false);
    let run_b = || exchange::run(&b, &url, "b", token_b.clone(), false);
    assert!(exchange::run(&b, &url, "b", "x".repeat(36), false)
        .await
        .is_err());
    assert_eq!(run_a().await?["uploaded"], 1);
    assert_eq!(run_b().await?["downloaded"], 1);
    assert_eq!(std::fs::read(b.join(path))?, data);
    assert!(local(&cb, "site")?.is_null());
    assert!(local(&cb, "mcpWrite")?.is_null());
    assert_eq!(entities(&cb)?[&capture_key]["ambientC"], -4.5);
    assert_eq!(entities(&cb)?["devices/scope"]["description"], "A\nB");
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
    assert_eq!(entities(&ca)?, entities(&cb)?);
    task.abort();
    Ok(())
}
