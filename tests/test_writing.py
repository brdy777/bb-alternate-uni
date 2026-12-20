import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import build_room
import pilot_transcript
from writing import STAGES, attach_writing


class WritingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "original/scenes").mkdir(parents=True)
        (self.root / "contributions").mkdir()
        (self.root / "session.md").write_text("Source")
        self.scene = {"id": "kitchen", "title": "Kitchen", "summary": "Breakfast"}
        self.riff = {"id": "toast", "scene": "kitchen", "title": "Toast", "idea": "Swap",
                     "status": "accepted", "source": "session.md"}

    def load(self, scenes, riffs, stage="template"):
        (self.root / "original/scenes/pilot.json").write_text(json.dumps(scenes))
        (self.root / "contributions/ideas.json").write_text(json.dumps(riffs))
        episode = {"id": "pilot", "status": stage, "preliminary": True}
        attach_writing(self.root, [episode])
        return episode

    def test_only_writing_stages_count_even_with_accepted_ideas(self):
        for stage in STAGES:
            ep = self.load([self.scene], [self.riff], stage)
            self.assertEqual(ep["started"], stage in {"outlined", "drafting", "locked"})
            self.assertEqual(ep["scenes"][0]["riffs"], [self.riff])

    def test_invalid_links_states_and_duplicate_ids(self):
        for field, value in (("scene", "missing"), ("status", "unknown"), ("source", "missing.md"),
                             ("source", str(self.root / "session.md")), ("author", ""),
                             ("author", 123), ("id", "kitchen"), ("id", "bad id")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.load([self.scene], [{**self.riff, field: value}])
        with self.assertRaises(ValueError):
            self.load([self.scene, self.scene], [])
        with self.assertRaises(ValueError):
            self.load([self.scene], [self.riff, self.riff])

    def test_local_transcript_is_escaped_and_checks_anchors(self):
        text = "===Teaser===\n!Speaker\n|<script>test</script>\n===Credits===\n|credits"
        scene = {"id": "opening", "line": 3, "act": "Teaser"}
        page = pilot_transcript.render(text, 123, [scene])
        self.assertIn('id="L3"', page)
        self.assertIn("&lt;script&gt;", page)
        self.assertNotIn("credits", page)
        for bad in (dict(scene, line=2), dict(scene, act="Act I")):
            with self.assertRaises(ValueError):
                pilot_transcript.render(text, 123, [bad])

    def test_guide_rejects_reversed_scenes(self):
        row = dict(self.scene, line=20, act="Act II", place="Kitchen", thread="Note")
        for changes in (dict(line=10), dict(act="Act I"), dict(thread="")):
            rows = [row, dict(row, id="second", **changes)]
            (self.root / "original/scenes/pilot.json").write_text(json.dumps(rows))
            with self.assertRaisesRegex(ValueError, "Invalid scene metadata"):
                attach_writing(self.root, [{"id": "pilot", "status": "template", "transcript_revision": 1}])

    def test_pilot_guide(self):
        metadata = json.loads((ROOT / "original/continuity.json").read_text(encoding="utf8"))
        episodes = [dict(row, id=key, status="template") for key, row in metadata.items()]
        attach_writing(ROOT, episodes)
        pilot = next(e for e in episodes if e["id"] == "bb-s01e01")
        self.assertEqual(pilot["transcript_revision"], 196965)
        scenes = pilot["scenes"]
        self.assertEqual(len(scenes), 41)
        self.assertEqual([scenes[0]["id"], scenes[-1]["id"]], ["pilot-flight", "pilot-home"])
        self.assertEqual(list(dict.fromkeys(s["act"] for s in scenes)),
                         ["Teaser", "Act I", "Act II", "Act III", "Act IV"])
        # Live submissions can populate any scene. Keep the archive mappings intact.
        attached = {r["id"]: s["id"] for s in scenes for r in s["riffs"]}
        self.assertEqual(attached["riff-pilot-breakfast-switch"], "pilot-breakfast")
        self.assertEqual(attached["riff-pilot-motivation"], "pilot-diagnosis")
        self.assertEqual(attached["riff-pilot-hank"], "pilot-ride-along")
        rows = json.loads((ROOT / "contributions/pilot.json").read_text(encoding="utf8"))
        for row in rows:
            self.assertEqual(attached[row["id"]], row["scene"])

    def test_pilot_references_and_shared_target(self):
        episodes = [{"id": k, "status": "template"} for k in
                    json.loads((ROOT / "original/continuity.json").read_text(encoding="utf8"))]
        attach_writing(ROOT, episodes)
        pilot = next(ep for ep in episodes if ep["id"] == "bb-s01e01")
        breakfast = next(s for s in pilot["scenes"] if s["id"] == "pilot-breakfast")
        self.assertIn("riff-pilot-breakfast-switch", {r["id"] for r in breakfast["riffs"]})
        self.assertEqual(build_room.detect_repo_url(), ("https://github.com/brdy777/bb-alternate-uni", "main"))
