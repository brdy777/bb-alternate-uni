"""Replay public Pilot actions on a disposable GitHub Actions checkout."""
import json
import re
from datetime import datetime
from urllib.request import Request, urlopen

from pilot_room import Room, STEPS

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


if __name__ == "__main__":
    room = Room()
    after = cursor(room.apply({"action": "read"}, "", False)["rows"])
    with urlopen(build_feed_request(after), timeout=30) as response:
        events = json.loads(response.read(12_000_000))
    if not isinstance(events, list) or len(events) > 100:
        raise ValueError("Invalid live batch")
    print("Live Pilot actions imported through", replay(room, events))
