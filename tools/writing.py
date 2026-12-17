"""Shared rules for the Markdown board and the Writers' Room."""
import json
import re
from pathlib import Path

STARTED = {"outlined", "drafting", "locked"}
STAGES = STARTED | {"template", "riffing"}
RIFF_STATES = {"proposed", "discussing", "changes-requested", "saved", "declined",
               "alternate", "accepted", "incorporated"}


def records(folder):
    for path in sorted(folder.glob("*.json")):
        try:
            rows = json.loads(path.read_text(encoding="utf-8"))
        except (ValueError, OSError) as error:
            raise ValueError(f"Could not read writing records in {path}: {error}") from error
        if not isinstance(rows, list):
            raise ValueError(f"Expected a list in {path}")
        for row in rows:
            yield path, row


def attach_writing(root, episodes):
    by_id = {ep["id"]: ep for ep in episodes}
    if len(by_id) != len(episodes):
        raise ValueError("Duplicate episode ID")
    scenes = {}
    ids = set()

    def validate(row, path, fields):
        if not isinstance(row, dict) or any(
            not isinstance(row.get(k), str) or not row[k].strip() for k in fields
        ):
            raise ValueError(f"Missing writing fields in {path}")
        key = row["id"]
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", key) or key in ids:
            raise ValueError(f"Invalid or duplicate ID {key} in {path}")
        ids.add(key)

    for ep in episodes:
        ep["scenes"] = []
        ep["started"] = ep["status"] in STARTED
    for path, scene in records(root / "original" / "scenes"):
        validate(scene, path, ("id", "title", "summary"))
        if path.stem not in by_id:
            raise ValueError(f"Unknown episode in {path}")
        ep = by_id[path.stem]
        if ep.get("transcript_revision"):
            previous = ep["scenes"][-1] if ep["scenes"] else None
            acts = ("Teaser", "Act I", "Act II", "Act III", "Act IV")
            if (scene.get("act") not in acts
                    or type(scene.get("line")) is not int or scene["line"] < 1
                    or any(not isinstance(scene.get(k), str) or not scene[k].strip()
                           for k in ("place", "thread"))
                    or previous and (scene["line"] < previous["line"]
                                     or acts.index(scene["act"]) < acts.index(previous["act"]))):
                raise ValueError(f"Invalid scene metadata or order for {scene['id']}")
        scene["riffs"] = []
        scenes[scene["id"]] = scene
        by_id[path.stem]["scenes"].append(scene)
    for path, riff in records(root / "contributions"):
        validate(riff, path, ("id", "scene", "title", "idea", "source", "status"))
        if riff["scene"] not in scenes or riff["status"] not in RIFF_STATES:
            raise ValueError(f"Invalid scene or status for {riff['id']}")
        source_path = Path(riff["source"])
        source = (root / source_path).resolve()
        if source_path.is_absolute() or not source.is_relative_to(root.resolve()) or not source.is_file():
            raise ValueError(f"Invalid source for {riff['id']}")
        if "author" in riff and (not isinstance(riff["author"], str) or not riff["author"].strip()):
            raise ValueError(f"Invalid writer credit for {riff['id']}")
        scenes[riff["scene"]]["riffs"].append(riff)
