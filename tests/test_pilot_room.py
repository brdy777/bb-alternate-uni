import json
import shutil
import sys
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import pilot_room as api


class PilotTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for path in (api.SCENES, api.PITCHES, api.SHEET):
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / path, self.root / path)
        self.room = api.Room(self.root)
        self.revision = self.room.apply({"action": "read"}, "Guest", False)["revision"]
        self.pitch = dict(scene="pilot-breakfast", title="Test", idea="Original", kind="Gag")
        self.sheet = self.root / api.SHEET
        self.before = self.sheet.read_bytes()

    def act(self, action, editor=False, **data):
        result = self.room.apply(dict(action=action, revision=self.revision, **data),
                                 "Editor" if editor else "Writer", editor)
        self.revision = result["revision"]
        return result["rows"][-1]

    def test_import_hosted_riff_once(self):
        from import_live import build_feed_request, cursor, replay
        request = build_feed_request(0)
        self.assertEqual(request.get_header("Accept"), "application/json")
        self.assertIn("bb-alternate-uni-room/", request.get_header("User-agent") or "")
        first = cursor(self.room.apply({"action": "read"}, "", False)["rows"]) + 1
        key = f"riff-live-{first}"
        actions = [dict(action="submit", **self.pitch), dict(action="accepted", id=key),
                   dict(action="incorporate", id=key, beat="Live final")]
        events = [dict(data=data, by="Guest Writer" if i == first else "Review Team", at="2026-12-16T01:00:00+00:00",
                       seq=i) for i, data in enumerate(actions, first)]
        self.assertEqual(replay(self.room, events), first + 2)
        with self.assertRaises(ValueError):
            replay(self.room, events)
        self.assertEqual(self.sheet.read_bytes().count(f"<!-- pilot-riff {key} -->".encode()), 1)

    def test_invalid_late_event_keeps_entire_live_batch_off_disk(self):
        from import_live import cursor, replay
        pitch_path = self.root / api.PITCHES
        before = pitch_path.read_bytes()
        first = cursor(json.loads(before)) + 1
        key = f"riff-live-{first}"
        actions = [dict(action="submit", **self.pitch), dict(action="accepted", id=key),
                   dict(action="incorporate", id=key, beat="Live final"),
                   dict(action="comment", id=key)]
        events = [dict(seq=i, data=data, by="Reviewer", at="2026-12-17T01:00:00Z")
                  for i, data in enumerate(actions, first)]
        with self.assertRaises(api.Problem):
            replay(self.room, events)
        self.assertEqual(pitch_path.read_bytes(), before)
        self.assertEqual(self.sheet.read_bytes(), self.before)
        self.assertEqual(replay(self.room, events[:-1]), first + 2)

    def test_notes_failure_keeps_both_feeds_off_disk(self):
        from import_live import DISCUSSION, cursor, replay
        pitch_path = self.root / api.PITCHES
        before = pitch_path.read_bytes()
        note_path = self.root / DISCUSSION
        note_path.parent.mkdir()
        note_path.write_bytes(b"[]\n")
        first = cursor(json.loads(before)) + 1
        event = dict(seq=first, data=dict(action="submit", **self.pitch), by="Writer",
                     at="2026-12-17T01:00:00Z")
        note = dict(seq=2, at=event["at"], by="Writer", action="note", target="scene:pilot-breakfast",
                    label="Breakfast", quote="", note="A note")
        with self.assertRaises(ValueError):
            replay(self.room, [event], [note, dict(note, seq=3, receipt="private")])
        self.assertEqual(pitch_path.read_bytes(), before)
        self.assertEqual(note_path.read_bytes(), b"[]\n")
        self.assertEqual(replay(self.room, [event], [note]), first)
        self.assertEqual(json.loads(note_path.read_bytes()), [note])

    def test_cursor_rejects_noninteger_sequences(self):
        from import_live import cursor
        for number in (True, 1.0, "1"):
            with self.subTest(number=number), self.assertRaises(ValueError):
                cursor([dict(history=[dict(live=number)])])

    def test_round_trip(self):
        riff = self.act("submit", **self.pitch)
        key = riff["id"]
        self.act("comment", id=key, note="One thought")
        self.act("changes-requested", True, id=key, note="Tighter")
        self.act("revise", id=key, idea="Second take")
        self.act("accepted", True, id=key)
        self.assertEqual(self.before, self.sheet.read_bytes())
        result = self.act("incorporate", True, id=key, beat="Final take")
        self.assertEqual(result["idea"], "Original")
        self.assertEqual(result["revisionText"], "Second take")
        self.assertEqual(len(result["history"]), 6)
        self.assertTrue(self.sheet.read_bytes().startswith(self.before))
        self.assertIn("Writer · edited by Editor", self.sheet.read_text(encoding="utf8"))
        with self.assertRaises(api.Problem):
            self.act("incorporate", True, id=key, beat="Final take")
        self.assertEqual(self.sheet.read_bytes().count(b"Final take"), 1)

    def test_guards(self):
        revision = self.revision
        for change in [dict(scene="s02"), dict(kind="other"), dict(idea=" ")]:
            with self.assertRaises(api.Problem):
                self.act("submit", **(self.pitch | change))
        key = self.act("submit", **self.pitch)["id"]
        with self.assertRaises(api.Problem):
            self.act("accepted", id=key)
        with self.assertRaises(api.Problem):
            self.act("incorporate", True, id=key, beat="Skip")
        with self.assertRaises(api.Problem):
            self.act("changes-requested", True, id=key)
        with self.assertRaises(api.Problem) as error:
            self.room.apply(dict(action="accepted", revision=revision, id=key), "Editor", True)
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.before, self.sheet.read_bytes())

    def test_restore_when_second_write_fails(self):
        key = self.act("submit", **self.pitch)["id"]
        self.act("accepted", True, id=key)
        save = api.replace

        def fail(path, body):
            if path == self.root / api.PITCHES:
                raise OSError()
            save(path, body)

        with patch.object(api, "replace", fail), self.assertRaises(OSError):
            self.act("incorporate", True, id=key, beat="Fail")
        self.assertEqual(self.before, self.sheet.read_bytes())

    def test_shared_access(self):
        origin = "https://room.example"
        members = {"w"*32: ["Writer", "writer"], "e"*32: ["Editor", "editor"]}
        with api.serve(0, origin, members, self.root) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                for key, status in [("x", 401), ("w", 403), ("e", 200)]:
                    client = HTTPConnection(*server.server_address, timeout=3)
                    body = dict(action="accepted", id="riff-pilot-breakfast-switch",
                                revision=self.revision, writer="Editor", editor=True)
                    client.request("POST", "/api/pilot", json.dumps(body),
                                   {"Host": "room.example", "Origin": origin,
                                    "Authorization": "Bearer " + key*32,
                                    "Content-Type": "application/json"})
                    response = client.getresponse()
                    self.assertEqual(response.status, status)
                    response.read()
                    client.close()
            finally:
                server.shutdown()
                thread.join()
