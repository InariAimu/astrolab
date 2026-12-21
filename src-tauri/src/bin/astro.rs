use anyhow::{bail, Context, Result};
fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let root = astrolab::root()?;
    let command = args.next().unwrap_or_else(|| "stats".into());
    let result = match command.to_str() {
        Some("import") => astrolab::import::atlas(
            &root,
            &std::path::PathBuf::from(args.next().context("astro import <SkyAtlas 目录>")?),
        )?,
        Some(op @ ("verify" | "stats")) => {
            let c = astrolab::db(&root, true)?;
            if op == "verify" {
                astrolab::verify(&root, &c)?
            } else {
                astrolab::stats(&c)?
            }
        }
        _ => bail!("astro [stats | verify | import <SkyAtlas 目录>]"),
    };
    println!("{}", serde_json::to_string_pretty(&result)?);
    if result["issues"].as_array().is_some_and(|v| !v.is_empty()) {
        bail!("图片校验未通过")
    }
    Ok(())
}
