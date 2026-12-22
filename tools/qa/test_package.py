"""Run with python -B -m unittest tools.qa.test_package."""
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from tools.package import ROOT, snapshot


class PrivateKit(unittest.TestCase):
    def test_private_sites_and_links_never_enter_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp).resolve()
            dest = source / "kit"
            dest.mkdir()
            (source / "assets").mkdir()
            path = "assets/" + "1" * 64 + ".png"
            (source / path).write_bytes(b"test")
            with closing(sqlite3.connect(source / "astrolab.sqlite3")) as db:
                db.executescript((ROOT / "src-tauri/src/schema.sql").read_text(encoding="utf8"))
                for key, row in {
                    "works/a": dict(id="a", path=path),
                    "sites/a": dict(id="a", private=True, lat=31.123456, windows=[{"points": [[0, 45]]}]),
                    "sites/b": dict(id="b", private=False, lat=20),
                    "captures/first": dict(id="first", siteId="a", gain=0),
                    "captures/second": dict(id="second", siteId="b"),
                }.items():
                    db.execute("INSERT INTO entities VALUES (?,?)", (key, json.dumps(row)))
                db.execute("INSERT INTO local VALUES ('origin',?)", (json.dumps({"lat": 31.123456}),))
                db.commit()
            snapshot(source, dest)
            path = dest / "astrolab.sqlite3"
            self.assertNotIn(b"31.123456", path.read_bytes())
            with closing(sqlite3.connect(path)) as db:
                rows = {k: json.loads(v) for k, v in db.execute("SELECT key,body FROM entities")}
                self.assertEqual(db.execute("SELECT count(*) FROM local").fetchone(), (0,))
            self.assertNotIn("sites/a", rows)
            self.assertEqual(rows["captures/first"], {"id": "first", "gain": 0})
            self.assertEqual(rows["captures/second"]["siteId"], "b")
            self.assertEqual(rows["sites/b"]["lat"], 20)
