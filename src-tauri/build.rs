use serde_json::Value;
use std::{collections::BTreeMap, fs, path::PathBuf};

fn main() {
    // Share the DSO cross-identifications and localized names without bundling
    // the entire star catalog into the stdio executable.
    println!("cargo:rerun-if-changed=../public/atlas/CAT.js");
    println!("cargo:rerun-if-changed=src/target_names.json");
    let raw = fs::read_to_string("../public/atlas/CAT.js").unwrap();
    let cat: Value =
        serde_json::from_str(raw.split_once('=').unwrap().1.trim().trim_end_matches(';')).unwrap();
    let names: BTreeMap<String, Value> =
        serde_json::from_str(include_str!("src/target_names.json")).unwrap();
    let mut aliases = BTreeMap::new();
    for row in cat["dso"].as_array().unwrap() {
        let m = row[4].as_str().unwrap();
        if !m.is_empty() {
            aliases.insert(m.to_owned(), row[0].as_str().unwrap().to_owned());
        }
    }
    let mut index = BTreeMap::new();
    for id in names.keys().chain(aliases.keys()) {
        let tags: Vec<_> = std::iter::once(id)
            .chain(aliases.get(id))
            .map(String::as_str)
            .chain(names.get(id).map(|v| v["zh-CN"].as_str().unwrap()))
            .collect();
        for tag in &tags {
            index.insert(tag.to_uppercase(), tags.clone());
        }
    }
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    fs::write(
        out.join("targets.json"),
        serde_json::to_vec(&index).unwrap(),
    )
    .unwrap();
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.png");
    println!("cargo:rerun-if-changed=../dist");
    tauri_build::build()
}
