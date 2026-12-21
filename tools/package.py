"""Make a private, offline kit from a fresh import; never include a live profile."""
import argparse
import hashlib
import json
import os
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


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path,help="S50_SkyAtlas source directory")
    cli.add_argument("output",type=Path,help="New, private destination directory")
    args=cli.parse_args()
    dest=args.output.resolve()
    dest.mkdir(parents=True,exist_ok=False)
    binaries=ROOT/"target"/"release"
    (ROOT/".build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/".build",prefix="package-") as tmp:
        data=Path(tmp)
        env=dict(os.environ,ASTROLAB_DATA_DIR=str(data))
        for argv in (["import",args.source.resolve()],["verify"]):
            result=subprocess.run([binaries/"astro.exe",*argv],env=env,check=True,stdout=subprocess.PIPE)
            print(json.loads(result.stdout))
        files={k:binaries/k for k in ["AstroLab.exe","astro.exe","astrolab-mcp.exe"]}
        files["GUIDE.md"]=ROOT/"GUIDE.md"
        for f in (ROOT/"licenses").glob("*.txt"):
            files["licenses/"+f.name]=f
        files["data/astrolab.sqlite3"]=data/"astrolab.sqlite3"
        with closing(sqlite3.connect((data/"astrolab.sqlite3").as_uri()+"?mode=ro",uri=True)) as c:
            for (rel,) in c.execute("SELECT path FROM images"):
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
