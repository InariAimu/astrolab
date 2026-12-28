use anyhow::{bail, Result};
fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let root = astrolab::root()?;
    let command = args.next().unwrap_or_else(|| "stats".into());
    let result = match command.to_str() {
        Some("export") => {
            let c = astrolab::db(&root, true)?;
            astrolab::import::export_manifest(&c)?
        }
        Some(op @ ("verify" | "stats")) => {
            let c = astrolab::db(&root, true)?;
            if op == "verify" {
                astrolab::verify(&root, &c)?
            } else {
                astrolab::stats(&c)?
            }
        }
        Some("import") => {
            let (Some(path),Some(mode),None)=(args.next(),args.next(),args.next()) else {
                bail!("astro import <manifest.json> --dry-run | --apply");
            };
            let apply=match mode.to_str() {
                Some("--dry-run")=>false,
                Some("--apply")=>true,
                _=>bail!("astro import <manifest.json> --dry-run | --apply"),
            };
            let report=astrolab::import::run(&root,path.as_ref(),apply);
            println!("{}", serde_json::to_string_pretty(&report)?);
            if report["issues"] != serde_json::json!([]) || report["conflicts"] != serde_json::json!([]) {
                bail!("导入未通过，详见 JSON");
            }
            return Ok(());
        }
        Some("sync") => {
            use std::io::{self, Read};
            let remember = match args.next().as_deref().and_then(|a| a.to_str()) {
                None => false,
                Some("--remember") => true,
                _ => bail!("astro sync [--remember] < connection.json"),
            };
            let file: astrolab::exchange::ConnectionFile =
                serde_json::from_reader(io::stdin().lock().take(16384))
                    .map_err(|_| anyhow::anyhow!("请从标准输入提供有效的同步连接 JSON"))?;
            let config = file.config;
            let runtime = tokio::runtime::Runtime::new()?;
            let result = runtime.block_on(astrolab::exchange::run(
                &root,
                &config.url,
                &config.device_id,
                file.token.clone(),
                false,
            ))?;
            if remember {
                astrolab::exchange::save_config(&root, config, &file.token)?
            }
            result
        }
        _ => bail!("astro [stats | verify | export | import <manifest.json> (--dry-run | --apply) | sync [--remember]]"),
    };
    println!("{}", serde_json::to_string_pretty(&result)?);
    if result["issues"].as_array().is_some_and(|v| !v.is_empty()) {
        bail!("图片校验未通过")
    }
    Ok(())
}
