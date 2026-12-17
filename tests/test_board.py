import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from import_live import append_discussion
from board import build
import build_room


class BoardTests(unittest.TestCase):
    def test_breakfast_to_session(self):
        pilot = dict(id="bb-s01e01",scenes=json.loads((ROOT / "original/scenes/bb-s01e01.json").read_bytes()))
        for scene in pilot["scenes"]:
            scene["riffs"] = []
        data = dict(episodes=[pilot],gags=build_room.parse_running_gags(), sessions=build_room.parse_sessions(),
                    casting=[],scripts=[],decisions=[],lore={"bible":"","world":""})
        board = build(data)
        swap = board["records"]["gag:walt-jr-swap"]
        self.assertEqual(swap["slots"], ["at:pilot-breakfast"])
        source = board["passages"][swap["source"]]
        self.assertIn("silent actor swap", source["text"])
        self.assertIn(source["text"], (ROOT/source["path"]).read_text(encoding="utf8"))
        for scene in pilot["scenes"]:
            for mode in ["before","at","after"]:
                self.assertIn(mode+":"+scene["id"],board["slots"])

    def test_public_board_replay(self):
        record=dict(title="Toast",body="A pause",characters="Junior",alternatives="",gaps="",
                    slots=["before:pilot-arrival"],source="a"*20)
        entry=dict(seq=1,action="suggest",record=record,by="Sam",label="Toast",
                   at="2026-12-17T00:00:00Z",target="gag:toast",note="Move",quote="")
        rows=[]
        append_discussion(rows,[entry,dict(entry,seq=2,action="accept",proposal=1),
                                dict(entry,seq=3,action="archive"),dict(entry,seq=4,action="restore")])
        self.assertEqual(rows[-1]["record"],record)
        for invalid in [dict(record,pin="secret"),dict(record,slots=["at:foreign-scene"]),dict(record,source="secret")]:
            with self.assertRaises(ValueError):
                append_discussion(rows,[dict(entry,seq=5,record=invalid)])
