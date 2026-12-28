use astrolab_sync::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

fn work() -> Value {
    let mut im = json!({"sky":[15,50],"size":[30,40],"matrix":[[1,0],[0,1],[0,0]],"solution":"test",
        "bytes":12,"path":format!("assets/{}.png","c".repeat(64))});
    let mut w = im.clone();
    im["src"] = json!("crop");
    im["label"] = json!("裁切");
    im["frames"] = json!(8);
    w.as_object_mut().unwrap().extend(
        json!({"id":"T","name":"Test","kind":"全景","order":0,
        "seconds":10,"times":[["2026-01-01","2026-01-02",10,10,"LP",100,"T"]],"variants":[im]})
        .as_object()
        .unwrap()
        .clone(),
    );
    w
}

#[test]
fn recording_references_and_subject_boundaries() {
    let mut legacy = work();
    legacy.as_object_mut().unwrap().remove("sky");
    assert!(validate_entity("works/T", &Some(legacy)).is_err());
    let sun = json!({"id":"s","name":"Sun","kind":"disk","order":1,"subjectType":"sun",
        "size":[30,40],"bytes":12,"path":format!("assets/{}.png","c".repeat(64)),
        "variants":[],"times":[],"videoSessions":[{"recordingId":"day","exposureSeconds":0.001,
            "start":"2026-12-21T12:00:00Z","totalFrames":1200,"qualifiedFrames":700}],
        "selections":[{"recordingId":"day","globalFrames":654}]});
    let mut other = sun.clone();
    other["id"] = json!("s2");
    other["selections"][0] = json!({"recordingId":"day","regions":177,"framesPerRegion":196});
    let mut graph = Entities::from([("works/s".into(), sun.clone()), ("works/s2".into(), other)]);
    validate_graph(&graph).unwrap();
    graph.get_mut("works/s2").unwrap()["videoSessions"][0]["totalFrames"] = json!(1250);
    assert!(validate_graph(&graph).is_err());
    let mut still = sun.clone();
    still.as_object_mut().unwrap().remove("videoSessions");
    still.as_object_mut().unwrap().remove("selections");
    validate_entity("works/s", &Some(still)).unwrap();
    for (path, bad) in [
        ("/subjectType", json!("planet")),
        ("/times", work()["times"].clone()),
        ("/videoSessions/0/start", json!("2026-12-21T12:00:00")),
        ("/videoSessions/0/totalFrames", json!(600)),
        ("/videoSessions/0/exposureSeconds", json!(-1)),
        (
            "/videoSessions/0",
            json!({"recordingId":"day","source":"private.avi"}),
        ),
        ("/selections/0/recordingId", json!("missing")),
        ("/selections/0/globalFrames", json!(701)),
        (
            "/selections/0",
            json!({"recordingId":"day","regions":5,"framesPerRegion":10,"unionFrames":90}),
        ),
    ] {
        let mut invalid = sun.clone();
        *invalid.pointer_mut(path).unwrap() = bad;
        assert!(
            validate_entity("works/s", &Some(invalid)).is_err(),
            "{path}"
        );
    }
}

#[test]
fn paths_limits_and_diagnostics() {
    assert_eq!(PROTOCOL, 5);
    for ext in ["png", "webp"] {
        assert!(blob_name(&format!("assets/{}.{ext}", "b".repeat(64))).is_ok());
    }
    for name in [
        "../x.webp".to_owned(),
        format!("{}.png", "A".repeat(64)),
        format!("{}.webp.png", "a".repeat(64)),
        format!("{}.webp", "0".repeat(63)),
    ] {
        assert!(blob_name(&format!("assets/{name}")).is_err());
    }
    for n in [1, 10_000_000, 10_000_001, 134_217_728, 134_217_729, 0] {
        let mut w = work();
        w["variants"][0]["bytes"] = json!(n);
        let result = validate_entity("works/T", &Some(w));
        if n == 0 || n > 134_217_728 {
            let error = result.unwrap_err();
            for part in ["crop", "bytes", &n.to_string(), "1..=134217728"] {
                assert!(error.contains(part), "{error}");
            }
        } else {
            result.unwrap();
        }
    }
    for (key, val) in [
        ("frames", json!(10_000_001)),
        ("seconds", json!(0)),
        ("kind", json!("<script>")),
        ("size", json!([8192, 8193])),
    ] {
        let mut w = work();
        w["variants"][0][key] = val;
        let e = validate_entity("works/T", &Some(w)).unwrap_err();
        assert!(e.contains(key) && e.contains("crop"), "{e}");
    }
    let mut w = work();
    w["frames"] = json!(0);
    assert!(validate_entity("works/T", &Some(w))
        .unwrap_err()
        .contains("frames=0"));
}

#[test]
fn strict_depth_lengths_ranges_and_complete_zlib_streams() {
    let mut img = json!({"depth":STANDARD.encode([0,0,8,0]),"grid":[1,2],"range":[0,8]});
    compress_depth(&mut img).unwrap();
    assert_eq!(depth_bytes(&img).unwrap().unwrap(), [0, 0, 8, 0]);
    let raw = STANDARD
        .decode(&img["depth"].as_str().unwrap()[3..])
        .unwrap();
    for (key, value) in [
        ("depth", json!("AA==")),
        ("depth", json!("!")),
        ("depth", json!("z1:AAAA")),
        (
            "depth",
            json!(format!("z1:{}", STANDARD.encode(&raw[..raw.len() - 1]))),
        ),
        (
            "depth",
            json!(format!(
                "z1:{}",
                STANDARD.encode([raw.as_slice(), &[0]].concat())
            )),
        ),
        ("range", json!([1, 0])),
        ("range", json!([-1, 3])),
        ("range", json!([0, 65536])),
        ("range", json!([0, null])),
        ("grid", json!([1.5, 2])),
        ("grid", json!([0, 2])),
        ("grid", json!([1025, 1])),
        ("grid", json!([1, 1])),
        ("grid", json!([2, 2])),
    ] {
        let mut bad = img.clone();
        bad[key] = value;
        let mut w = work();
        w["variants"][0]
            .as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        let msg = validate_entity("works/T", &Some(w)).unwrap_err();
        assert!(
            msg.contains("crop") && (msg.contains(key) || msg.contains("depth")),
            "{msg}"
        );
    }
    let mut bomb =
        json!({"depth":STANDARD.encode(vec![0;2*1024*1024]),"grid":[1024,1024],"range":[0,0]});
    compress_depth(&mut bomb).unwrap();
    bomb["grid"] = json!([1, 1]);
    assert!(depth_bytes(&bomb).is_err());
}

#[test]
fn site_limits_windows_and_references() {
    let site = json!({"id":"site","name":"北侧","active":true,"private":true,"lat":-90,"lon":180,
        "elevationM":-500,"bortle":9,"timeZone":"Asia/Shanghai","minAltitude":89,"twilight":-24,"efficiency":1,
        "windows":[{"id":"o","kind":"open","name":"开阔地","minAltitude":0},
          {"id":"h","kind":"horizon","name":"山","points":[[0,89],[160,0],[360,89]]},
          {"id":"p","kind":"polygon","name":"北","points":[[-180,0],[0,90],[360,0]]}]});
    validate_entity("sites/site", &Some(site.clone())).unwrap();
    for (key, bad) in [
        ("name", json!(" ")),
        ("lat", json!(90.01)),
        ("lon", json!(-181)),
        ("active", json!(1)),
        ("minAltitude", json!(90)),
        ("private", json!(null)),
        ("bortle", json!(2.5)),
        ("timeZone", json!("")),
        ("elevationM", json!(9001)),
        ("efficiency", json!(0)),
        ("twilight", json!(1)),
        ("description", json!("A".repeat(3001))),
        ("windows", json!(vec![site["windows"][0].clone(); 17])),
    ] {
        let mut invalid = site.clone();
        invalid[key] = bad;
        assert!(
            validate_entity("sites/site", &Some(invalid)).is_err(),
            "{key}"
        );
    }
    for (i, k, v) in [
        (0, "minAltitude", json!(89.1)),
        (1, "points", json!([[0, 1]])),
        (1, "points", json!([[0, 90], [1, 0]])),
        (1, "points", json!([[0, 0], [360, 4]])),
        (1, "points", json!([[0, 0], [361, 4]])),
        (2, "points", json!([[0, 0], [2, 4]])),
        (2, "points", json!([[-181, 0], [1, 1], [2, 2]])),
        (2, "points", json!([[0, 0], [2, 4], [1, 91]])),
        (2, "id", json!("h")),
        (2, "kind", json!("bad")),
        (1, "points", json!(vec![[1, 2]; 361])),
        (2, "points", json!(vec![[1, 2]; 129])),
    ] {
        let mut invalid = site.clone();
        invalid["windows"][i][k] = v;
        assert!(validate_entity("sites/site", &Some(invalid)).is_err());
    }
    let id = capture_id("T", "2026-01-01", "T");
    let mut graph = Entities::from([
        ("works/T".into(), work()),
        (
            format!("captures/{id}"),
            json!({"id":id,"workId":"T","start":"2026-01-01","target":"T","siteId":"site"}),
        ),
    ]);
    assert!(validate_graph(&graph).unwrap_err().contains("地点"));
    graph.insert("sites/site".into(), site);
    validate_graph(&graph).unwrap();
}

#[test]
fn image_labels_and_roles() {
    let mut w = work();
    w["targets"] = json!(["M 42", "M43"]);
    w["mainTargets"] = json!(["M43"]);
    w["variants"][0]["targets"] = json!(["M42"]);
    w["role"] = json!("featured");
    w["variants"][0]["role"] = json!("stack");
    w["group"] = json!("v4");
    validate_entity("works/T", &Some(w.clone())).unwrap();
    for (key, bad) in [
        ("targets", json!([])),
        ("targets", json!([" "])),
        ("targets", json!(vec!["a"; 33])),
        ("role", json!("unknown")),
        ("group", json!("<b>")),
    ] {
        for variant in [false, true] {
            let mut invalid = w.clone();
            let im = if variant {
                &mut invalid["variants"][0]
            } else {
                &mut invalid
            };
            im[key] = bad.clone();
            assert!(validate_entity("works/T", &Some(invalid))
                .unwrap_err()
                .contains(key));
        }
    }
}
