"""Replay public Pilot actions on a disposable GitHub Actions checkout."""
import json
import re
from datetime import datetime
from urllib.request import Request, urlopen

from pilot_room import Room, STEPS, ROOT

FEED = "https://bb-alternate-uni-room.mikale-3406.chatgpt.site/events"
HEADERS = {
    "User-Agent": "bb-alternate-uni-room/1.0 (+https://github.com/brdy777/bb-alternate-uni)",
    "Accept": "application/json",
}


def build_feed_request(after):
    return Request(f"{FEED}?after={after}", headers=HEADERS)


def cursor(rows):
    numbers = sorted(h["live"] for row in rows for h in row.get("history", []) if "live" in h)
    if numbers != list(range(1, len(numbers) + 1)):
        raise ValueError("Missing or duplicate live history")
    return len(numbers)


def replay(room, events):
    state = room.apply({"action": "read"}, "", False)
    after = cursor(state["rows"])
    for event in events:
        number = event["seq"]
        if type(number) is not int or number != after + 1:
            raise ValueError("Unexpected live sequence")
        data, by, at = event["data"], event["by"], event["at"]
        if (not isinstance(by, str) or not 1 <= len(by) <= 60 or by != by.strip()
                or re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]", by)
                or not datetime.fromisoformat(at).tzinfo):
            raise ValueError("Invalid live credit or time")
        if data["action"] not in STEPS | {"comment", "submit", "revise", "incorporate"}:
            raise ValueError("Invalid live action")
        state = room.apply(dict(data, revision=state["revision"]), by, True,
                           live_seq=number, live_at=at)
        after = number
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
                or not record["title"].strip() or not record["body"].strip()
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
    for row in batch:
        limits = dict(action=10, by=60, target=180, at=40, label=150, note=1600, quote=300)
        if row.get("action") == "cast":
            limits.update(before=4000, after=800)
            if not row["target"].startswith("cast:"):
                raise ValueError("Invalid casting target")
        if (set(row) != set(limits) | {"seq"} | editorial_fields(row) or type(row["seq"]) is not int
                or row["seq"] != len(rows)+1 or row["action"] not in ("note","proposal","cast","suggest","accept","decline","archive","restore","publish","origin")
                or not all(isinstance(row[k], str) and len(row[k]) <= limit
                           and (k == "quote" or row[k].strip()) for k,limit in limits.items())
                or not re.fullmatch(r"(episode|act|scene|riff|cast|pick|gag|lore|session|decision|script|line):[a-z0-9._:-]+", row["target"])
                or not datetime.fromisoformat(row["at"]).tzinfo):
            raise ValueError("Unexpected public discussion record")
        rows.append(row)


def import_discussion():
    path = ROOT / "contributions/discussion/events.json"
    rows = json.loads(path.read_bytes())
    url = FEED.removesuffix("/events") + f"/notes?after={len(rows)}"
    with urlopen(Request(url, headers=HEADERS), timeout=30) as response:
        batch = json.loads(response.read(5_000_000))
    append_discussion(rows, batch)
    if batch:
        path.write_text(json.dumps(rows, ensure_ascii=False, indent=2)+"\n", encoding="utf8")
    print("Discussion imported through", len(rows))


if __name__ == "__main__":
    room = Room()
    after = cursor(room.apply({"action": "read"}, "", False)["rows"])
    with urlopen(build_feed_request(after), timeout=30) as response:
        events = json.loads(response.read(12_000_000))
    if not isinstance(events, list) or len(events) > 100:
        raise ValueError("Invalid live batch")
    print("Live Pilot actions imported through", replay(room, events))
    import_discussion()
