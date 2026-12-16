import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import build_room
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
                             ("id", "kitchen"), ("id", "bad id")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.load([self.scene], [{**self.riff, field: value}])
        with self.assertRaises(ValueError):
            self.load([self.scene, self.scene], [])
        with self.assertRaises(ValueError):
            self.load([self.scene], [self.riff, self.riff])

    def test_pilot_references_and_shared_target(self):
        episodes = [{"id": k, "status": "template"} for k in
                    json.loads((ROOT / "original/continuity.json").read_text(encoding="utf8"))]
        attach_writing(ROOT, episodes)
        pilot = next(ep for ep in episodes if ep["id"] == "bb-s01e01")
        breakfast = next(s for s in pilot["scenes"] if s["id"] == "pilot-breakfast")
        self.assertIn("riff-pilot-breakfast-switch", {r["id"] for r in breakfast["riffs"]})
        self.assertEqual(build_room.detect_repo_url(), ("https://github.com/brdy777/bb-alternate-uni", "main"))
