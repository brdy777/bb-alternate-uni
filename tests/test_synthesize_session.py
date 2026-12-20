import subprocess
from unittest.mock import patch
import tempfile
import unittest
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import synthesize_session


class SynthesizeSessionTests(unittest.TestCase):
    def test_synthesizes_chat_dump_and_infers_metadata(self):
        raw = """[6:50 AM]Ged: Hank eats a mushroom
[6:51 AM]Bradymac: Dr. Phil theme plays
Maybe use this in S03E12."""
        markdown = synthesize_session.synthesize(
            raw,
            date_value="2026-12-16",
            source_label="chat.txt",
        )
        self.assertIn("title:", markdown)
        self.assertIn('  - "Ged"', markdown)
        self.assertIn('  - "Bradymac"', markdown)
        self.assertIn("  - S03E12", markdown)
        self.assertIn("## Synthesized Takeaways", markdown)
        self.assertIn("- Ged: Hank eats a mushroom", markdown)

    def test_synthesizes_json(self):
        plain, title = synthesize_session.to_plain_text(
            '{"title":"Cousins riff","episode":"S03E01","ideas":["silent boots","Nicolas Cage"]}'
        )
        self.assertIsNone(title)
        self.assertIn("Cousins riff", plain)
        self.assertIn("- silent boots", plain)
        self.assertEqual(synthesize_session.infer_writers(plain), [])

    def test_html_keeps_inline_text_together_and_ignores_non_content(self):
        raw = """<html><head><title>Jesse’s pitch</title><style>Style: placeholder</style></head>
<body><p>Ged: Jamie<b> Foxx</b> riff<br>Use in S1E1.</p>
<script>Script: hidden</script><template><p>Template: hidden</p></template></body></html>"""
        plain, title = synthesize_session.to_plain_text(raw)
        self.assertEqual(title, "Jesse’s pitch")
        self.assertEqual(plain, "Ged: Jamie Foxx riff\nUse in S1E1.")
        result = synthesize_session.synthesize(raw, date_value="2026-12-16")
        self.assertIn("- Ged: Jamie Foxx riff", result)
        self.assertIn("  - S01E01", result)
        self.assertIn(raw, result)

    def test_chat_attribution_legacy_prefix_and_episode_range(self):
        raw = "M]Ged: Try S1E6 or S1E7.\n[6:45 AM]<ged> Try S05E16 too.\nNotes: S06E01."
        result = synthesize_session.synthesize(raw, date_value="2026-12-16")
        self.assertIn('writers:\n  - "Ged"\nepisodes:\n  - S01E06\n  - S05E16\nstatus: raw', result)
        self.assertIn("- ged: Try S05E16 too.", result)
        for raw_code in ("xS01E02x", "S01E07", "S00E01", "S05E17"):
            with self.subTest(raw_code=raw_code), self.assertRaises(ValueError):
                synthesize_session.parse_csv_episodes(raw_code)

    def test_embedded_title_keeps_apostrophe_and_original_fence(self):
        raw = "title: Walt's scene\n\n~~~~\n## Original heading\n~~~~"
        result = synthesize_session.synthesize(raw, date_value="2026-12-16")
        self.assertIn('# 2026-12-16 · Walt\'s scene', result)
        self.assertIn(f"~~~~~\n{raw}\n~~~~~", result)

    def test_slug_and_episode_parsing(self):
        self.assertEqual(synthesize_session.slug("Cousins & Lore"), "cousins-lore")
        self.assertEqual(
            synthesize_session.parse_csv_episodes("s03e01, S03E12"),
            ["S03E01", "S03E12"],
        )

    def test_writes_explicit_output(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "session.md"
            command = [sys.executable, synthesize_session.__file__, "-", "--output", str(output)]
            result = subprocess.run(command, input="first", text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            again = subprocess.run(command, input="second", text=True, capture_output=True)
            self.assertNotEqual(again.returncode, 0)
            self.assertIn("first", output.read_text(encoding="utf-8"))

    def test_repeated_import_preserves_both_originals(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            argv = ["import", "-", "--write", "--topic", "Pilot", "--date", "2026-12-16"]
            with patch.object(synthesize_session, "ROOT", root), patch.object(sys, "argv", argv):
                for line in ["[6:45 AM]<Ged> idea", "second"]:
                    with patch("sys.stdin.read", return_value=line):
                        self.assertEqual(synthesize_session.main(), 0)
            base = root / "sessions" / "2026-12-16-pilot.md"
            self.assertIn("[6:45 AM]<Ged> idea", base.read_text(encoding="utf-8"))
            self.assertIn("second", base.with_name("2026-12-16-pilot-2.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
