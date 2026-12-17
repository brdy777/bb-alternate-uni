import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from import_live import append_discussion


class Discussion(unittest.TestCase):
    def test_only_ordered_public_changes(self):
        rows = []
        note = dict(seq=1, at='2026-12-17T02:03:04Z', by='Guest', action='note',
                    target='scene:pilot-breakfast', label='Breakfast', quote='', note='Timing')
        append_discussion(rows, [note])
        for invalid in [note, dict(note,seq=2,reader='private'), dict(note,seq=2,action='ack')]:
            with self.assertRaises(ValueError):
                append_discussion(rows, [invalid])
        self.assertEqual(len(rows), 1)
        append_discussion(rows,[dict(note, seq=2,action='cast',target='cast:walter-white',before='A',after='B')])
        self.assertEqual(rows[-1]['before'], 'A')

    def test_inventory(self):
        index=json.loads((ROOT/'original/reference-index.json').read_bytes())
        self.assertEqual(len(index['episodes']),62)
        scenes=json.loads((ROOT/'original/scenes/bb-s01e01.json').read_bytes())
        ranges=index['episodes']['bb-s01e01']['ranges']
        self.assertEqual(len(ranges),41)
        for s in scenes:
            self.assertEqual(ranges[s['id']][0],s['line'])
        self.assertEqual(len(index['photos']),9)
