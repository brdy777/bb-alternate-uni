import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from import_live import append_discussion, discussion_cursor
from pack_pilot import scene_ranges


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

    def test_discussion_cursor_uses_actual_ordered_ids(self):
        rows = []
        note = dict(seq=4, at='2026-12-17T02:03:04Z', by='Guest', action='note',
                    target='scene:pilot-breakfast', label='Breakfast', quote='', note='Timing')
        append_discussion(rows, [note, dict(note, seq=6)])
        self.assertEqual(discussion_cursor(rows), 6)
        with self.assertRaises(ValueError):
            append_discussion(rows, [dict(note, seq=8), dict(note, seq=7)])
        self.assertEqual([row['seq'] for row in rows], [4, 6])

    def test_inventory(self):
        index=json.loads((ROOT/'original/reference-index.json').read_bytes())
        self.assertEqual(len(index['episodes']),62)
        scenes=json.loads((ROOT/'original/scenes/bb-s01e01.json').read_bytes())
        ranges=index['episodes']['bb-s01e01']['ranges']
        self.assertEqual(len(ranges),41)
        last_line = ranges[scenes[-1]['id']][1]
        self.assertEqual(ranges, scene_ranges(scenes, last_line))
        self.assertEqual(ranges['pilot-dawn'], ranges['pilot-breakfast'])
        self.assertEqual(ranges['pilot-supplies'], ranges['pilot-trunk'])
        self.assertTrue(all(start <= end for start, end in ranges.values()))
        self.assertEqual(len(index['photos']),9)
