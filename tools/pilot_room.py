"""Pilot-only writing service. Single process, same origin, no dependencies."""
import argparse
import hashlib
import json
import os
import secrets
import tempfile
import threading
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from build_room import ROOT, LOCAL_CAST
from pilot_sync import Hold, PilotSync, PITCHES, SCENES, SHEET

STEPS = {"accepted", "changes-requested", "declined", "alternate", "saved", "discussing"}
KINDS = {"Premise", "Dialogue", "Gag", "Rewrite", "Continuity"}
# Match the hosted Worker's String.trim() so imported writing keeps its whitespace.
FIELD_WHITESPACE = (
    "\t\n\v\f\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
    "\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def field(data, key, limit, required=True):
    value = data.get(key, "")
    if (not isinstance(value, str) or len(value) > limit
            or (required and not value.strip(FIELD_WHITESPACE + "\x85"))):
        raise Problem(f"Check the {key} field (maximum {limit} characters).")
    if any(ord(c) < 32 and c not in "\n\r\t" for c in value):
        raise Problem("Remove control characters.")
    return value.strip(FIELD_WHITESPACE)


def replace(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = Path(tmp.name)
    try:
        name.write_bytes(content)
        os.replace(name, path)
    finally:
        name.unlink(missing_ok=True)


def encode_rows(rows):
    return (json.dumps(rows, ensure_ascii=False, indent=2) + "\n").encode("utf8")


def save_changes(changes):
    """Check all original bytes and restore earlier writes if a later one fails."""
    if any(path.read_bytes() != before for path, (before, _) in changes.items()):
        raise Problem("Files changed. Refresh and retry.", 409)
    written = []
    try:
        for path, (before, after) in changes.items():
            if before != after:
                replace(path, after)
                written.append((path, before, after))
    except OSError:
        for path, before, after in reversed(written):
            if path.read_bytes() == after:
                replace(path, before)
        raise


def append_beat(sheet, scene, riff):
    # Indented plain text keeps a pitch from becoming active Markdown or a heading.
    marker = f"<!-- pilot-riff {riff['id']} -->"
    if marker.encode() in sheet.splitlines():
        raise Problem("This beat already appears in the episode.", 409)
    if b"\nstatus: locked" in sheet:
        raise Problem("The episode is locked.", 409)
    heading = "## Reviewed scene draft"
    text = sheet.decode("utf8")
    if heading in text.splitlines() and any(line.startswith("## ") for line in text.split(heading, 1)[1].splitlines()):
        raise Problem("Move the reviewed scene draft to the end of the Pilot sheet first.", 409)
    if heading not in text.splitlines():
        text += "\n\n" + heading
    author = riff.get("author", "Room archive")
    credit = f"{riff['title']} — {author} · edited by {riff['editor']}"
    body = "\n".join("    " + line for line in (credit + "\n" + riff["beat"]).splitlines())
    block = f"\n\n{marker}\n\n### {scene['act']} · {scene['title']}\n\n{body}\n"
    if b"\r\n" in sheet:
        text = text.replace("\r\n", "\n")
        return (text + block).replace("\n", "\r\n").encode()
    return (text + block).encode()


class Room:
    def __init__(self, root=ROOT):
        self.root = root
        self.scenes = {s["id"]: s for s in json.loads((root / SCENES).read_bytes())}
        self.lock = threading.Lock()
        self.sync = None

    def apply(self, data, name, editor, *, live_seq=None, live_at=None):
        with self.lock:
            pitches, sheet = self.root / PITCHES, self.root / SHEET
            raw, old = pitches.read_bytes(), sheet.read_bytes()
            revision = hashlib.sha256(raw + old).hexdigest()
            rows = json.loads(raw)
            action = data.get("action")
            if action in ("status", "sync"):
                if self.sync and action == "sync":
                    self.sync.wake.set()
                return dict(sync=self.sync.report() if self.sync else None, revision=revision)
            if action == "read":
                return dict(rows=rows, revision=revision, name=name, editor=editor,
                            sync=self.sync.report() if self.sync else None)
            if data.get("revision") != revision:
                raise Problem("Someone changed the Pilot. Refresh the room to review their changes.", 409)
            row, updated = self.update(rows, old, data, name, editor,
                                       live_seq=live_seq, live_at=live_at)
            encoded = encode_rows(rows)
            if self.sync:
                try:
                    self.sync.guard()
                    before = self.sync.git("rev-parse", "HEAD")
                except Hold as error:
                    raise Problem(str(error), 409)
            changes = {sheet: (old, updated), pitches: (raw, encoded)}
            save_changes(changes)
            if self.sync:
                expected = {PITCHES: encoded}
                if updated != old:
                    expected[SHEET] = updated
                self.sync.record(action, row, name, before, expected)
            return dict(rows=rows, sync=self.sync.report() if self.sync else None,
                        revision=hashlib.sha256(encoded + updated).hexdigest(),
                        name=name, editor=editor, changed=row["id"])

    def update(self, rows, old, data, name, editor, *, live_seq=None, live_at=None):
        """Apply one action to staged rows and return the resulting sheet bytes."""
        action = data.get("action")
        stamp = live_at or datetime.now(timezone.utc).isoformat(timespec="seconds")
        updated = old
        if not isinstance(action, str):
            raise Problem("Choose an action.")
        if action == "submit":
            scene = field(data, "scene", 100)
            kind = field(data, "kind", 30)
            if scene not in self.scenes or kind not in KINDS:
                raise Problem("Select a Pilot scene and pitch type.")
            rid = f"riff-live-{live_seq}" if live_seq else "riff-" + secrets.token_hex(12)
            if any(existing["id"] == rid for existing in rows):
                raise Problem("Duplicate Pilot riff.", 409)
            row = dict(id=rid, scene=scene, kind=kind,
                       title=field(data, "title", 100), idea=field(data, "idea", 4000),
                       later=field(data, "later", 240, False), author=name,
                       status="proposed", source=PITCHES, created=stamp)
            rows.append(row)
        else:
            row = next((r for r in rows if r["id"] == data.get("id")), None)
            if not row or row["scene"] not in self.scenes:
                raise Problem("Unknown Pilot riff.")
            state = row["status"]
            if action == "comment":
                pass
            elif action == "revise":
                if state != "changes-requested" or row.get("author") != name:
                    raise Problem("Only the writer can revise a returned pitch.", 403)
                row["revisionText"] = field(data, "idea", 4000)
                row["status"] = "proposed"
            elif not editor:
                raise Problem("Editor access required.", 403)
            elif action == "incorporate" and state == "accepted":
                row.update(beat=field(data, "beat", 4000), editor=name, status="incorporated")
                updated = append_beat(old, self.scenes[row["scene"]], row)
            elif action in STEPS and state != "incorporated" and action != state:
                row["status"] = action
            else:
                raise Problem("That decision is unavailable. Accept a riff before incorporating it.")
        note = field(data, "note", 1200, action in ("changes-requested", "comment"))
        entry = dict(by=name, at=stamp, action=action, note=note)
        if live_seq:
            entry["live"] = live_seq
        if action == "revise":
            entry["idea"] = row["revisionText"]
        row.setdefault("history", []).append(entry)
        return row, updated


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/favicon.ico":
            return self.reply(204, b"")
        if not self.server.members and path == "/wiki/local/pilot-transcript.html":
            local = self.server.room.root / path[1:]
            if local.is_file():
                return self.reply(200, local.read_bytes(), "text/html")
        if not self.server.members and path in {"/media/local/cast/" + file for file in LOCAL_CAST.values()}:
            photo = self.server.room.root / path[1:]
            if photo.is_file():
                return self.reply(200, photo.read_bytes(), "image/jpeg")
        allowed = {"/", "/index.html", "/review.html", "/continuity.html"}
        if not self.server.members:
            allowed.update(("/catalog.html", "/wiki-index.html"))
        if path not in allowed:
            return self.send_error(404)
        path = "index.html" if path == "/" else path[1:]
        file = self.server.room.root / "build" / path
        if not file.is_file():
            return self.send_error(404)
        body = file.read_bytes()
        if path == "index.html":
            mode = b"shared" if self.server.members else b"local"
            body = body.replace(b'const ROOM_MODE = "static";', b'const ROOM_MODE = "' + mode + b'";', 1)
        self.reply(200, body, "text/html")

    def do_POST(self):
        server = self.server
        if (self.path != "/api/pilot" or self.headers.get("Origin") != server.origin
                or self.headers.get("Host") != urlsplit(server.origin).netloc
                or self.headers.get_content_type() != "application/json"):
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 32000:
                raise Problem("Request too large.")
            data = json.loads(self.rfile.read(length).decode("utf8"))
            if not isinstance(data, dict):
                raise Problem("Expected an object.")
            token = self.headers.get("Authorization", "").removeprefix("Bearer ")
            if server.members:
                if token not in server.members:
                    raise Problem("Enter your room access code.", 401)
                name, role = server.members[token]
                editor = role == "editor"
            else:
                editor = secrets.compare_digest(token.encode(), server.key.encode())
                if server.room.sync:
                    if not editor and not secrets.compare_digest(token.encode(), server.writer_key.encode()):
                        raise Problem("Use the private link from the running launcher to enter the synced room.", 401)
                    editor = editor and not data.get("writerView")
                name = field(data, "writer", 60)
            self.reply(200, server.room.apply(data, name, editor))
        except Problem as error:
            self.reply(error.status, dict(error=str(error)))
        except (ValueError, TypeError, RecursionError):
            self.reply(400, dict(error="Invalid request or room data."))
        except OSError:
            self.reply(500, dict(error="Could not save or read the room files. Check permissions."))


def serve(port, origin="", members=None, root=ROOT):
    if origin or members:
        url = urlsplit(origin)
        if (url.scheme != "https" or not url.netloc or origin != "https://" + url.netloc
                or not isinstance(members, dict) or not members
                or any(len(key) < 32 or not isinstance(pair, list) or len(pair) != 2
                       or not isinstance(pair[0], str) or not pair[0].strip()
                       or pair[1] not in ("writer", "editor") for key, pair in members.items())):
            raise ValueError("Set ROOM_ORIGIN and ROOM_MEMBERS with long individual access codes.")
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.origin = origin or f"http://127.0.0.1:{server.server_port}"
    server.members = members
    server.room = Room(root)
    server.key = secrets.token_urlsafe(32)
    server.writer_key = secrets.token_urlsafe(32)
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--sync", action="store_true", help="Publish Pilot actions to GitHub main")
    args = parser.parse_args()
    origin = os.environ.get("ROOM_ORIGIN", "")
    members = json.loads(os.environ.get("ROOM_MEMBERS", "{}"))
    with serve(args.port, origin, members) as server:
        if args.sync:
            try:
                server.room.sync = PilotSync(server.room)
            except (Hold, OSError, ValueError) as error:
                raise SystemExit(f"Could not start sync: {error}")
            print("Pilot actions publish to brdy777/bb-alternate-uni on main.")
            server.room.sync.worker.start()
        link = server.origin + "/#episode/bb-s01e01"
        if not origin:
            print("Local writer view", link + ("?writer=" + server.writer_key if args.sync else ""))
            link += "?editor=" + server.key
            print("Private editor link", link)
            if not args.no_browser:
                webbrowser.open(link)
        print("Press Ctrl+C to close the room.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if server.room.sync:
                server.room.sync.close()
