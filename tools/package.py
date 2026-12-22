"""Make a private, offline kit from a local gallery; never include a live profile."""
import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def pack(path, files):
    with zipfile.ZipFile(path, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for rel, src in sorted(files.items()):
            z.write(src, rel)
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None and set(z.namelist())==set(files)
        for rel, src in files.items():
            assert src.read_bytes() == z.read(rel)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    with path.with_suffix(".zip.sha256").open("x",encoding="ascii") as f:
        f.write(f"{digest}  {path.name}\n")
    print(path, path.stat().st_size, len(files), digest)


def snapshot(source, dest):
    """Copy works, their assets, capture metadata, equipment and public sites into a fresh database."""
    uri = (source / "astrolab.sqlite3").as_uri() + "?mode=ro"
    (dest / "assets").mkdir()
    with closing(sqlite3.connect(uri, uri=True)) as src, closing(sqlite3.connect(dest / "astrolab.sqlite3")) as db:
        src.execute("BEGIN")
        db.executescript((ROOT / "src-tauri/src/schema.sql").read_text(encoding="utf8"))
        # Never insert private coordinates, even temporarily (SQLite free pages).
        public = {key: body for key, body in src.execute("SELECT key,body FROM entities WHERE key LIKE 'sites/%'")
                  if json.loads(body).get("private") is False}
        db.executemany("INSERT INTO entities VALUES (?,?)", public.items())
        db.executemany("INSERT INTO entities VALUES (?,?)", src.execute(
            "SELECT key,body FROM entities WHERE key LIKE 'works/%' OR key LIKE 'devices/%'"))
        for key, body in src.execute("SELECT key,body FROM entities WHERE key LIKE 'captures/%'"):
            capture = json.loads(body)
            if "sites/" + (capture.get("siteId") or "") not in public:
                capture.pop("siteId", None)
            db.execute("INSERT INTO entities VALUES (?,?)", (key, json.dumps(capture, ensure_ascii=False)))
        db.commit()
        paths = [rel for rel, in db.execute("SELECT DISTINCT path FROM images")]
    if not paths:
        raise ValueError("The source gallery is empty")
    for rel in paths:
        if not re.fullmatch(r"assets/[0-9a-f]{64}\.(?:png|webp)", rel) or (source / rel).resolve() != source / rel:
            raise ValueError("Invalid image path")
        shutil.copyfile(source / rel, dest / rel)
    return paths


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path,help="AstroLab data directory containing astrolab.sqlite3 and assets")
    cli.add_argument("output",type=Path,help="New, private destination directory")
    args=cli.parse_args()
    dest=args.output.resolve()
    dest.mkdir(parents=True,exist_ok=False)
    binaries=ROOT/"target"/"release"
    (ROOT/".build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/".build",prefix="package-") as tmp:
        data=Path(tmp)
        env=dict(os.environ,ASTROLAB_DATA_DIR=str(data))
        paths = snapshot(args.source.resolve(), data)
        result=subprocess.run([binaries/"astro.exe","verify"],env=env,check=True,stdout=subprocess.PIPE)
        print(json.loads(result.stdout))
        files={k:binaries/k for k in ["AstroLab.exe","astro.exe","astrolab-mcp.exe"]}
        files["GUIDE.md"]=ROOT/"GUIDE.md"
        for f in (ROOT/"licenses").glob("*.txt"):
            files["licenses/"+f.name]=f
        files["data/astrolab.sqlite3"]=data/"astrolab.sqlite3"
        for rel in paths:
            files["data/"+rel]=data/rel
        pack(dest/"AstroLab-0.1.0-win-x64-private.zip",files)
    server="astrolab-sync-server.exe"
    pack(dest/"AstroLab-Sync-0.1.0-win-x64.zip",{
        server:binaries/server,
        "README.md":ROOT/"sync/README.md",
        "GPT-Image-Studio.txt":ROOT/"licenses/GPT-Image-Studio.txt"
    })


if __name__=="__main__":
    main()
