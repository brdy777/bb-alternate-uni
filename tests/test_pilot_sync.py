"""All writes go to a disposable local origin. No GitHub account required."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from pilot_room import Room, Problem, SCENES
from pilot_sync import PilotSync, PITCHES, SHEET


def git(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True,
                          encoding="utf8").stdout.strip()


def identity(folder):
    git(folder, "config", "user.name", "Room test")
    git(folder, "config", "user.email", "test@example.invalid")
    git(folder, "config", "commit.gpgsign", "false")


class SyncTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.repo = base / "local"
        self.remote = base / "remote.git"
        self.other = base / "other"
        self.repo.mkdir()
        git(self.repo, "init", "-b", "main")
        identity(self.repo)
        for f in (PITCHES, SHEET, SCENES, "original/continuity.json",
                  "sessions/2026-12-16-pilot-episode-riffs.md",
                  "parody/scripts/walt-jr-switch.fountain"):
            dest = self.repo / f
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / f, dest)
        # Keep the fixture independent of future Pilot pitches.
        (self.repo / PITCHES).write_text("[]\n")
        sheet = self.repo / SHEET
        base_sheet = sheet.read_text(encoding="utf8").split("\n## Reviewed scene draft\n", 1)[0]
        sheet.write_text(base_sheet + "\n", encoding="utf8")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-m", "Initial")
        git(base, "clone", "--bare", str(self.repo), str(self.remote))
        git(self.repo, "remote", "add", "origin", self.remote.as_posix())
        git(base, "clone", str(self.remote), str(self.other))
        identity(self.other)
        target = patch("pilot_sync.TARGET", git(self.repo, "remote", "get-url", "origin"))
        target.start()
        self.addCleanup(target.stop)
        self.room = Room(self.repo)
        self.room.sync = PilotSync(self.room)
        self.pitch = dict(scene="pilot-breakfast", title="Toast", idea="Draft", kind="Gag")

    def act(self, action, **kw):
        revision = self.room.apply({"action": "read"}, "Test", True)["revision"]
        return self.room.apply(dict(action=action, revision=revision, **kw), "Test", True)["changed"]

    def incoming(self):
        (self.other / "incoming").write_text("Incoming")
        git(self.other, "add", "incoming")
        git(self.other, "commit", "-m", "Other writer")
        git(self.other, "push", "origin", "main")

    def check(self, state):
        self.room.sync.check()
        self.assertEqual(self.room.sync.state, state, self.room.sync.report())

    def test_publish_only_room_files_and_recover_offline(self):
        (self.repo / "private").write_text("Local")
        git(self.repo, "add", "private")
        key = self.act("submit", **self.pitch)
        self.assertEqual(git(self.repo, "diff", "--cached", "--name-only"), "private")
        self.check("Synced")
        self.assertEqual(git(self.remote, "ls-tree", "--name-only", "main", "private"), "")
        gone = self.remote.with_name("unavailable.git")
        self.remote.rename(gone)
        self.act("accepted", id=key)
        self.act("incorporate", id=key, beat="Final")
        self.check("Offline")
        self.room.sync = PilotSync(self.room)
        self.assertEqual(len(self.room.sync.pending), 2)
        gone.rename(self.remote)
        self.check("Synced")
        self.assertFalse(self.room.sync.pending)
        self.assertEqual(set(git(self.remote, "diff", "--name-only", "main~1", "main").splitlines()),
                         {PITCHES, SHEET})
        self.assertIn("Final", git(self.remote, "show", "main:" + SHEET))
        self.assertEqual(json.loads(git(self.remote, "show", "main:" + PITCHES))[0]["status"],
                         "incorporated")

    def test_lost_push_acknowledgement(self):
        key = self.act("submit", **self.pitch)
        git(self.repo, "push", "origin", "main")
        self.act("accepted", id=key)
        self.check("Synced")
        self.assertFalse(self.room.sync.pending)
        self.assertEqual(git(self.repo, "rev-parse", "HEAD"), git(self.remote, "rev-parse", "main"))

    def test_wrong_branch_and_push_destination(self):
        git(self.repo, "switch", "-c", "other")
        self.check("Review needed")
        git(self.repo, "switch", "main")
        git(self.repo, "remote", "set-url", "--push", "origin", self.other.as_posix())
        with self.assertRaises(Problem):
            self.act("submit", **self.pitch)
        self.check("Review needed")

    def test_pull_and_hold_on_divergence(self):
        self.incoming()
        self.check("Synced")
        self.assertTrue((self.repo / "incoming").is_file())
        self.act("submit", **self.pitch)
        (self.other / PITCHES).write_text("[ ]\n")
        git(self.other, "commit", "-am", "Remote Pilot")
        git(self.other, "push", "origin", "main")
        local = git(self.repo, "rev-parse", "HEAD")
        remote = git(self.remote, "rev-parse", "main")
        self.check("Review needed")
        self.assertEqual(git(self.repo, "rev-parse", "HEAD"), local)
        self.assertEqual(git(self.remote, "rev-parse", "main"), remote)

    def test_no_publication_of_manual_commits_or_dirty_writing(self):
        initial = git(self.remote, "rev-parse", "main")
        (self.repo / "notes").write_text("Keep local")
        git(self.repo, "add", "notes")
        git(self.repo, "commit", "-m", "Unrelated")
        self.act("submit", **self.pitch)
        self.check("Review needed")
        self.assertEqual(git(self.remote, "rev-parse", "main"), initial)
        (self.repo / SHEET).write_text("Local changes")
        with self.assertRaises(Problem):
            self.act("submit", **self.pitch)
        self.assertEqual((self.repo / SHEET).read_text(), "Local changes")

    def test_same_scene_ids_with_updated_metadata_require_restart(self):
        guide = self.other / SCENES
        scenes = json.loads(guide.read_bytes())
        scenes[0]["title"] = "Revised opening"
        guide.write_text(json.dumps(scenes), encoding="utf8")
        git(self.other, "commit", "-am", "Edit guide")
        git(self.other, "push", "origin", "main")
        self.check("Review needed")
        self.assertIn("Restart", self.room.sync.detail)
        with self.assertRaisesRegex(Problem, "Restart"):
            self.act("submit", **self.pitch)
        self.assertEqual(json.loads((self.repo / PITCHES).read_bytes()), [])

    def test_orphaned_incorporation_marker_requires_review(self):
        sheet = self.other / SHEET
        with sheet.open("a", encoding="utf8") as file:
            file.write("\n<!-- pilot-riff riff-orphan -->\n")
        git(self.other, "commit", "-am", "Interrupted incorporation")
        git(self.other, "push", "origin", "main")
        self.check("Review needed")
        self.assertIn("riff markers", self.room.sync.detail)
