"""Replay public Pilot actions on a disposable GitHub Actions checkout."""
import json
import re
from datetime import datetime
from urllib.request import Request, urlopen

from pilot_room import FIELD_WHITESPACE, PITCHES, SHEET, STEPS, Room, encode_rows, save_changes

FEED = "https://bb-alternate-uni-room.mikale-3406.chatgpt.site/events"
HEADERS = {
    "User-Agent": "bb-alternate-uni-room/1.0 (+https://github.com/brdy777/bb-alternate-uni)",
    "Accept": "application/json",
}
DISCUSSION = "contributions/discussion/events.json"
PILOT_ACTIONS = STEPS | {"comment", "submit", "revise", "incorporate"}
PILOT_FIELDS = {"action", "scene", "kind", "title", "idea", "later", "id", "beat", "note"}
DISCUSSION_ACTIONS = {
    "note", "proposal", "cast", "suggest", "accept", "decline",
    "archive", "restore", "publish", "origin",
}


def build_feed_request(after):
    return Request(f"{FEED}?after={after}", headers=HEADERS)


def cursor(rows):
    numbers = [h["live"] for row in rows for h in row.get("history", []) if "live" in h]
    if any(type(n) is not int for n in numbers) or sorted(numbers) != list(range(1, len(numbers) + 1)):
        raise ValueError("Missing or duplicate live history")
    return len(numbers)


def has_timezone(value):
    if not isinstance(value, str):
        return False
    try:
        return datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value).utcoffset() is not None
    except ValueError:
        return False


def replay(room, events, discussion=None):
    if not isinstance(events, list) or len(events) > 100:
        raise ValueError("Invalid live batch")
    if room.sync:
        raise ValueError("Replay requires an offline checkout")
    with room.lock:
        pitches, sheet = room.root / PITCHES, room.root / SHEET
        raw, original = pitches.read_bytes(), sheet.read_bytes()
        rows = json.loads(raw)
        after = cursor(rows)
        updated = original
        for event in events:
            if (not isinstance(event, dict) or set(event) != {"seq", "data", "by", "at"}
                    or type(event["seq"]) is not int or event["seq"] != after + 1):
                raise ValueError("Unexpected live sequence or event")
            data, by, at = event["data"], event["by"], event["at"]
            if (not isinstance(by, str) or not 1 <= len(by) <= 60 or by != by.strip(FIELD_WHITESPACE)
                    or re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]", by)
                    or not has_timezone(at)):
                raise ValueError("Invalid live credit or time")
            if (not isinstance(data, dict) or set(data) - PILOT_FIELDS
                    or not all(isinstance(value, str) for value in data.values())
                    or data.get("action") not in PILOT_ACTIONS):
                raise ValueError("Invalid live action")
            after = event["seq"]
            _, updated = room.update(rows, updated, data, by, True, live_seq=after, live_at=at)
        changes = {
            sheet: (original, updated),
            pitches: (raw, encode_rows(rows) if events else raw),
        }
        if discussion is not None:
            path = room.root / DISCUSSION
            previous = path.read_bytes()
            notes = json.loads(previous)
            append_discussion(notes, discussion)
            changes[path] = (previous, encode_rows(notes) if discussion else previous)
        save_changes(changes)
        return after


def editorial_fields(row):
    """Only accept the public board snapshot. Never import arbitrary request fields."""
    action = row["action"]
    extra = set()
    if action in {"accept", "decline"}:
        if type(row.get("proposal")) is not int or not 0 < row["proposal"] < row["seq"]:
            raise ValueError("Invalid proposal reference")
        extra.add("proposal")
    if action in {"suggest", "publish", "accept", "archive", "restore"}:
        record = row.get("record")
        fields = dict(title=140, body=4000, characters=600, gaps=1200, alternatives=1200)
        if (not isinstance(record, dict) or set(record) != set(fields) | {"slots", "source"}
                or not all(isinstance(record[k], str) and len(record[k]) <= limit
                           for k,limit in fields.items())
                or not record["title"].strip(FIELD_WHITESPACE) or not record["body"].strip(FIELD_WHITESPACE)
                or not isinstance(record["slots"],list) or len(record["slots"])>129
                or not all(isinstance(slot,str) and re.fullmatch(
                    r"episode|act:[a-z-]+|(?:before|at|after):pilot-[a-z0-9-]+", slot)
                    for slot in record["slots"])):
            raise ValueError("Invalid board version")
        extra.add("record")
    if action == "origin" or "record" in extra:
        source = row.get("source") if action == "origin" else record["source"]
        if not isinstance(source,str) or not re.fullmatch(r"(?:[a-f0-9]{20})?", source):
            raise ValueError("Invalid source")
        if action == "origin":
            extra.add("source")
    return extra


def append_discussion(rows, batch):
    """Reject unexpected fields (including receipt or credential data) before Git."""
    if not isinstance(batch, list) or len(batch) > 100:
        raise ValueError("Invalid discussion batch")
    after = discussion_cursor(rows)
    for row in batch:
        if (not isinstance(row, dict) or type(row.get("seq")) is not int or row["seq"] <= after
                or not isinstance(row.get("action"), str) or row["action"] not in DISCUSSION_ACTIONS):
            raise ValueError("Unexpected public discussion record")
        limits = dict(action=10, by=60, target=180, at=40, label=150, note=1600, quote=300)
        if row["action"] == "cast":
            limits.update(before=4000, after=800)
        if (set(row) != set(limits) | {"seq"} | editorial_fields(row)
                or not all(isinstance(row[k], str) and len(row[k]) <= limit
                           and (k == "quote" or row[k].strip(FIELD_WHITESPACE)) for k,limit in limits.items())
                or (row["action"] == "cast" and not row["target"].startswith("cast:"))
                or not re.fullmatch(r"(episode|act|scene|riff|cast|pick|gag|lore|session|decision|script|line):[a-z0-9._:-]+", row["target"])
                or not has_timezone(row["at"])):
            raise ValueError("Unexpected public discussion record")
        after = row["seq"]
    rows.extend(batch)


def discussion_cursor(rows):
    # D1's AUTOINCREMENT IDs may skip numbers after an ignored insert.
    if not isinstance(rows, list):
        raise ValueError("Invalid saved discussion")
    after = 0
    for row in rows:
        if not isinstance(row, dict) or type(row.get("seq")) is not int or row["seq"] <= after:
            raise ValueError("Unexpected saved discussion sequence")
        after = row["seq"]
    return after


def fetch_batch(request, limit):
    with urlopen(request, timeout=30) as response:
        payload = response.read(limit + 1)
    if len(payload) > limit:
        raise ValueError("Live feed exceeds its size limit")
    batch = json.loads(payload)
    if not isinstance(batch, list) or len(batch) > 100:
        raise ValueError("Invalid feed batch")
    return batch


def import_feeds(room):
    after = cursor(room.apply({"action": "read"}, "", False)["rows"])
    discussion_after = discussion_cursor(json.loads((room.root / DISCUSSION).read_bytes()))
    events = fetch_batch(build_feed_request(after), 12_000_000)
    url = FEED.removesuffix("/events") + f"/notes?after={discussion_after}"
    discussion = fetch_batch(Request(url, headers=HEADERS), 5_000_000)
    print("Live Pilot actions imported through", replay(room, events, discussion))
    print("Discussion imported through", discussion[-1]["seq"] if discussion else discussion_after)


if __name__ == "__main__":
    import_feeds(Room())
