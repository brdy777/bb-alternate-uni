"""Regression coverage for metadata emitted by the browser and session compiler."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from build_room import parse_frontmatter, split_sections


class RoomBuildTests(unittest.TestCase):
    def test_quoted_scalars_and_list_members_round_trip(self):
        title = 'A "quoted" riff: C:\\notes'
        writer = 'Ada: "Ace"'
        text = (
            f'---\ntitle: {json.dumps(title)}\nwriters:\n'
            f'  - {json.dumps(writer)}\n  - 007\n  - O\'Brien\n'
            "season: 5\nstatus: raw\n---\n\nNotes"
        )
        meta, body = parse_frontmatter(text)
        self.assertEqual(meta["title"], title)
        self.assertEqual(meta["writers"], [writer, "007", "O'Brien"])
        self.assertEqual(meta["season"], 5)
        self.assertEqual(body, "Notes")

    def test_raw_fenced_source_does_not_create_headings(self):
        sections = split_sections("## Source\n````md\n## embedded\n```\n## still inside\n````\n## Real\nbody")
        self.assertEqual(set(sections), {"Source", "Real"})
        self.assertIn("## still inside", sections["Source"])
        self.assertEqual(sections["Real"], "body")
