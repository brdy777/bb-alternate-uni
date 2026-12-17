"""Single-checkout Pilot sync. Only commits recorded by this room can leave main."""
import json
import os
import re
import subprocess
import threading
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from writing import attach_writing, STAGES
from build_room import parse_frontmatter

TARGET = "https://github.com/brdy777/bb-alternate-uni.git"
PITCHES = "contributions/pilot.json"
SHEET = "episodes/s01/s01e01-pilot.md"
SCENES = "original/scenes/bb-s01e01.json"
FILES = (PITCHES, SHEET)


class Hold(Exception):
    """Human review is needed before continuing."""


class Offline(Exception):
    """Network or remote unavailable."""


class PilotSync:
    def __init__(self, room):
        self.room = room
        self.root = room.root
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.worker = threading.Thread(target=self.run, daemon=True)
        self.state = "Checking"
        self.detail = ""
        self.last = ""
        self.directory = Path(self.git("rev-parse", "--absolute-git-dir"))
        self.queue = self.directory / "pilot-sync.json"
        self.pending = json.loads(self.queue.read_bytes()) if self.queue.exists() else []
        self.guard()

    def git(self, *args, network=False, binary=False):
        try:
            result = subprocess.run(["git", *args], cwd=self.root, capture_output=True,
                                    env=dict(os.environ, GIT_TERMINAL_PROMPT="0",
                                             GCM_INTERACTIVE="Never"),
                                    timeout=35 if network else 12)
        except subprocess.TimeoutExpired:
            if network:
                raise Offline("Connection timed out. Retrying automatically.")
            raise Hold("Git timed out. Check the local checkout.")
        if result.returncode:
            error = result.stderr.lower()
            if network and not any(s in error for s in (
                    b"rejected", b"authentication", b"permission", b"denied", b"protected",
                    b"not found", b"403", b"401", b"non-fast-forward")):
                raise Offline("Cannot reach GitHub. Saved commits will retry automatically.")
            raise Hold(f"Git {args[0]} failed. Check access and branch history. No forced updates.")
        return result.stdout if binary else result.stdout.decode("utf8").strip()

    def guard(self):
        if self.git("branch", "--show-current") != "main":
            raise Hold("Automatic sync requires main.")
        if any((self.directory / name).exists() for name in (
                "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply",
                "sequencer", "index.lock")) or self.git("ls-files", "-u"):
            raise Hold("Finish the Git operation before syncing.")
        if self.git("status", "--porcelain", "--", *FILES):
            raise Hold("Pilot files contain uncommitted edits. Review them before syncing.")
        if any((self.root / p).is_symlink() for p in FILES):
            raise Hold("Unexpected Pilot file link.")
        for options in [[], ["--push"]]:
            if self.git("remote", "get-url", "--all", *options, "origin") != TARGET:
                raise Hold("Expected brdy777/bb-alternate-uni as the only origin.")
        self.check_scene_guide()

    def check_scene_guide(self):
        try:
            scenes = json.loads((self.root / SCENES).read_bytes())
        except (OSError, ValueError) as error:
            raise Hold("Check the Pilot scene guide.") from error
        if scenes != list(self.room.scenes.values()):
            raise Hold("The scene guide changed. Restart the room.")

    def validate(self):
        self.check_scene_guide()
        sheet = (self.root / SHEET).read_text(encoding="utf8")
        meta, _ = parse_frontmatter(sheet)
        if meta["id"] != "bb-s01e01" or meta["status"] not in STAGES:
            raise Hold("Check the Pilot episode metadata.")
        continuity = json.loads((self.root / "original/continuity.json").read_bytes())
        episodes = [dict(item, id=key, status="template") for key, item in continuity.items()]
        attach_writing(self.root, episodes)
        scenes = next(ep["scenes"] for ep in episodes if ep["id"] == "bb-s01e01")
        expected = Counter(riff["id"] for scene in scenes for riff in scene["riffs"]
                           if riff["status"] == "incorporated")
        markers = Counter(re.findall(r"^<!-- pilot-riff ([a-z0-9-]+) -->$", sheet, re.MULTILINE))
        if markers != expected:
            raise Hold("Review the incorporated riff markers on the Pilot sheet.")

    def save_queue(self, commits):
        tmp = self.queue.with_suffix(".tmp")
        tmp.write_text(json.dumps(commits), encoding="utf8")
        tmp.replace(self.queue)
        self.pending = commits

    def record(self, action, row, name, before, expected):
        # Called under Room.lock. Never stage or commit an unrelated path.
        try:
            self.validate()
            if self.git("rev-parse", "HEAD") != before or self.git("branch", "--show-current") != "main":
                raise Hold("Checkout changed during save.")
            title = " ".join(row["title"].split())
            author = " ".join(name.split())
            self.git("commit", "--only", "-m", f"Pilot · {action} · {title}",
                     "-m", f"Scene: {row['scene']}\nRoom credit: {author}\nRiff: {row['id']}",
                     "--", *expected)
            tip = self.git("rev-parse", "HEAD")
            if (self.git("show", "-s", "--format=%P", tip) != before or
                    set(self.git("diff", "--name-only", before, tip).splitlines()) != set(expected)):
                raise Hold("Unexpected commit contents.")
            for path, body in expected.items():
                committed = self.git("show", f"{tip}:{path}", binary=True)
                if committed.replace(b"\r\n", b"\n") != body.replace(b"\r\n", b"\n"):
                    raise Hold("Pilot file changed while committing.")
            self.save_queue(self.pending + [tip])
            self.state, self.detail = "Pending", "Saved locally."
            self.wake.set()
        except (OSError, ValueError, Hold, KeyError, TypeError, StopIteration):
            self.state, self.detail = "Review needed", "Saved on disk. Check validation and Git status before publishing."

    def report(self):
        return dict(state=self.state, detail=self.detail, pending=len(self.pending), last=self.last)

    def cycle(self):
        # Network waits never hold the room write lock.
        with self.room.lock:
            self.state, self.detail = "Syncing", "Checking GitHub…"
            self.guard()
        self.git("fetch", "--no-tags", "--no-recurse-submodules", "origin",
                 "refs/heads/main:refs/remotes/origin/main", network=True)
        with self.room.lock:
            self.guard()
            tip = self.git("rev-parse", "HEAD")
            remote = self.git("rev-parse", "refs/remotes/origin/main")
            ahead = self.git("rev-list", "--reverse", remote + ".." + tip).splitlines()
            behind = self.git("rev-list", "--count", tip + ".." + remote) != "0"
            # GitHub can accept a push just before the connection drops.
            # Drop only the confirmed prefix, retaining any newer offline work.
            if self.pending and self.pending != ahead:
                confirmed = 0
                for sha in self.pending:
                    if self.git("rev-list", "--count", remote + ".." + sha) != "0":
                        break
                    confirmed += 1
                if confirmed:
                    self.save_queue(self.pending[confirmed:])
            if ahead and behind:
                raise Hold("Both copies changed. Preserve both histories and reconcile main before syncing.")
            if behind:
                if self.git("status", "--porcelain"):
                    raise Hold("Incoming changes waiting. Save local edits before updating.")
                self.git("merge", "--ff-only", "--no-overwrite-ignore", remote)
            self.validate()
            if ahead:
                if ahead != self.pending:
                    raise Hold("Unrecognized local commits. Review main before publishing.")
                self.state, self.detail = "Syncing", "Publishing Pilot changes…"
            else:
                if self.pending:
                    raise Hold("Pending history moved. Review the local branch.")
                self.complete(behind)
                return
        self.git("push", "--no-follow-tags", "--recurse-submodules=no", "origin",
                 tip + ":refs/heads/main", network=True)
        with self.room.lock:
            self.save_queue(self.pending[len(ahead):])
            self.complete(False)

    def complete(self, pulled):
        self.last = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.state = "Pending" if self.pending else "Synced"
        self.detail = "Updated from GitHub. Refresh for new writing." if pulled else "Pilot · GitHub main"

    def check(self):
        try:
            self.cycle()
        except Offline as error:
            self.state, self.detail = "Offline", str(error)
        except Hold as error:
            self.state, self.detail = "Review needed", str(error)
        except (OSError, ValueError, KeyError, TypeError, StopIteration):
            self.state, self.detail = "Review needed", "Check the Pilot data and local Git files."

    def run(self):
        while not self.stop.is_set():
            self.wake.clear()
            self.check()
            self.wake.wait(60)

    def close(self):
        self.stop.set()
        self.wake.set()
        self.worker.join()
