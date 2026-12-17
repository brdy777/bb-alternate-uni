"""Validate writers' room Markdown files and build the static Writers' Room Hub (build/index.html).

Uses only Python's standard library and committed repository files so it runs identically
both locally and in GitHub Actions without needing wiki/local/.
"""

from __future__ import annotations

import json
import board
import re
from collections import Counter
from writing import STAGES, attach_writing
from import_wiki import read_import_metadata
from wiki_index import index_matches
from ingest_catalog import catalog_episodes
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
TEMPLATE = Path(__file__).with_name("room.template.html")
DEFAULT_REPO_URL = "https://github.com/brdy777/bb-alternate-uni"
DEFAULT_BRANCH = "main"

VALID_EPISODE_STAGES = STAGES
LOCAL_CAST = {
    "Walter White": "BB-S5B-Walt-590.jpg",
    "Hank Schrader": "BBWA_Hank_Schrader.jpg",
    "Walter White Jr.": "1x03_-_Hank_and_Jr_at_the_Crystal_Plaza.jpg",
}
VALID_DECISION_STATUSES = {"riffing", "proposed", "locked", "alternate"}
EP_CODE_RE = re.compile(r"\bS\d\dE\d\d\b", re.IGNORECASE)


def detect_repo_url() -> tuple[str, str]:
    """Keep submissions on the shared project even in forks and pull request builds."""
    return DEFAULT_REPO_URL, DEFAULT_BRANCH


def parse_frontmatter(text: str) -> tuple[dict, str]:
    """Parse lightweight YAML frontmatter supporting scalars and simple lists."""
    lines = text.replace("\r\n", "\n").splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text
    end = None
    for idx in range(1, len(lines)):
        if lines[idx].strip() == "---":
            end = idx
            break
    if end is None:
        return {}, text

    def decode_scalar(val: str) -> str:
        if val.startswith('"') and val.endswith('"'):
            try:
                parsed = json.loads(val)
                if isinstance(parsed, str):
                    return parsed
            except json.JSONDecodeError:
                # Older documents may use YAML-style quoted values.
                pass
            return val[1:-1].replace(r'\"', '"')
        if val.startswith("'") and val.endswith("'"):
            return val[1:-1].replace("''", "'")
        return val

    meta: dict = {}
    current_list_key: str | None = None
    for raw in lines[1:end]:
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("- ") and current_list_key:
            val = decode_scalar(stripped[2:].strip())
            meta[current_list_key].append(val)
            continue
        if ":" in raw:
            key, val = raw.split(":", 1)
            key = key.strip()
            val = val.strip()
            if val == "" or val == "[]":
                meta[key] = []
                current_list_key = key if val == "" else None
            else:
                current_list_key = None
                if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
                    val = decode_scalar(val)
                elif val.isdigit():
                    val = int(val)
                meta[key] = val
    body = "\n".join(lines[end + 1:]).lstrip("\n")
    return meta, body


def split_sections(body: str, level: int = 2) -> dict[str, str]:
    """Split Markdown body by heading level (## or ###) into {heading: content}."""
    prefix = "#" * level + " "
    higher = tuple("#" * n + " " for n in range(1, level))
    sections: dict[str, list[str]] = {}
    current: str | None = None
    fence: tuple[str, int] | None = None
    for line in body.splitlines():
        # A Markdown heading inside a fenced code block is source text, not a
        # section boundary. Preserve the body verbatim while inside a fence.
        fence_match = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if fence is not None or fence_match:
            if current is not None:
                sections[current].append(line)
            if fence is not None:
                if (fence_match and fence_match[1][0] == fence[0]
                        and len(fence_match[1]) >= fence[1] and not fence_match[2].strip()):
                    fence = None
            else:
                fence = (fence_match[1][0], len(fence_match[1]))
            continue
        if line.startswith(prefix) and not line.startswith(prefix + "#"):
            current = line[len(prefix):].strip()
            sections[current] = []
        elif higher and line.startswith(higher):
            current = None
        elif current is not None:
            sections[current].append(line)
    return {k: "\n".join(v).strip() for k, v in sections.items()}


def parse_episode_file(path: Path, continuity: dict, previous_map: dict[str, list[str]]) -> dict:
    raw = path.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(raw)
    ep_id = str(meta.get("id", "")).strip()
    code = str(meta.get("code", "")).strip().upper()
    status = str(meta.get("status", "template")).strip().lower()
    if not ep_id or not code or ep_id != "bb-" + code.lower():
        raise ValueError(f"Missing or mismatched episode id/code in frontmatter: {path}")
    if status not in VALID_EPISODE_STAGES:
        raise ValueError(f"Invalid episode status '{status}' in {path} (allowed: {sorted(VALID_EPISODE_STAGES)})")

    sections = split_sections(body, level=2)
    backbone_md = sections.get("Original Breaking Bad Backbone", "")
    acts_md = sections.get("Act-by-Act Rough Plan", "")
    acts = split_sections(acts_md, level=3)

    # Extract recast characters table inside backbone section
    cast = []
    in_table = False
    for line in backbone_md.splitlines():
        if line.startswith("| Character |"):
            in_table = True
            continue
        if in_table and line.startswith("| ---"):
            continue
        if in_table and line.startswith("| "):
            cols = [c.strip() for c in line.strip("|").split("|")]
            if len(cols) >= 3:
                cast.append({"character": cols[0], "original": cols[1], "picks": cols[2]})
        elif in_table and not line.strip():
            in_table = False

    premise = sections.get("Parody Premise & Big Swing", "").strip()
    premise_clean = "" if premise.startswith("*(") else premise
    gaps_md = sections.get("Gaps to Fill & Open Questions", "")
    open_gaps = sum(1 for ln in gaps_md.splitlines() if ln.strip().startswith("- [ ]"))

    cont = continuity.get(ep_id, {})
    rel_path = path.relative_to(ROOT).as_posix()
    gags_md = sections.get("Active Running Gags & Callbacks", "")
    scratchpad_md = sections.get("Writers' Scratchpad (Drop Unfiltered Riffs Here)", "")
    links_md = sections.get("Linked Decisions & Scripts", "")

    search_blob = " ".join([
        ep_id, code, str(meta.get("title", "")), status,
        cont.get("screen_order", ""), cont.get("knowledge", ""), cont.get("continuity", ""),
        premise, acts_md, gags_md, scratchpad_md,
        " ".join(c["character"] + " " + c["picks"] for c in cast),
    ]).lower()

    return {
        "id": ep_id,
        "code": code,
        "season": int(meta.get("season", 0)),
        "episode": int(meta.get("episode", 0)),
        "title": str(meta.get("title", cont.get("title", code))),
        "airdate": str(meta.get("airdate", "")),
        "status": status,
        "preliminary": meta.get("ideas") == "preliminary",
        "transcript_revision": cont.get("transcript_revision"),
        "wiki_revision": int(meta.get("wiki_revision", cont.get("revision_id", 0))),
        "rel_path": rel_path,
        "screen_order": cont.get("screen_order", ""),
        "knowledge": cont.get("knowledge", ""),
        "continuity": cont.get("continuity", ""),
        "earlier": [p[3:].upper() for p in previous_map.get(ep_id, [])],
        "follow_up": [f[3:].upper() for f in cont.get("follow_up", [])],
        "cast": cast,
        "cast_names": [c["character"] for c in cast],
        "premise": premise,
        "premise_preview": (premise_clean[:140] + "…") if len(premise_clean) > 140 else premise_clean,
        "acts": acts,
        "gags_md": gags_md,
        "gaps_md": gaps_md,
        "open_gaps": open_gaps,
        "scratchpad_md": scratchpad_md,
        "links_md": links_md,
        "search_blob": search_blob,
    }


def parse_casting_board(episodes: list[dict]) -> tuple[list[dict], str]:
    path = ROOT / "lore" / "casting-board.md"
    if not path.is_file():
        return [], ""
    text = path.read_text(encoding="utf-8")
    sections = split_sections(text, level=2)
    ep_counts = Counter(name for ep in episodes for name in ep["cast_names"])

    rows = []
    in_table = False
    for line in text.splitlines():
        if line.startswith("| Character |"):
            in_table = True
            continue
        if in_table and line.startswith("| ---"):
            continue
        if in_table and line.startswith("| "):
            cols = [c.strip() for c in line.strip("|").split("|")]
            if len(cols) >= 4:
                rows.append({
                    "character": cols[0],
                    "status": cols[1],
                    "picks": cols[2],
                    "notes": cols[3],
                    "episode_count": ep_counts.get(cols[0], 0),
                })
        elif in_table and not line.strip():
            in_table = False

    wildcards = sections.get("Open / Wildcard Pitches (Unassigned or Spinoff)", "")
    return rows, wildcards


def parse_running_gags() -> list[dict]:
    path = ROOT / "lore" / "running-gags.md"
    if not path.is_file():
        return []
    text = path.read_text(encoding="utf-8")
    sections = split_sections(text, level=2)
    gags = []
    for heading, content in sections.items():
        if not heading.startswith("`"):
            continue
        m = re.match(r"`([^`]+)`\s*·\s*(.+)", heading)
        if not m:
            continue
        gag_id, title = m.group(1).strip(), m.group(2).strip()
        fields = {}
        for line in content.splitlines():
            fm = re.match(r"^-\s+\*\*([^:]+):\*\*\s*(.+)$", line.strip())
            if fm:
                fields[fm.group(1).strip().lower()] = fm.group(2).strip()
        status_raw = fields.get("status", "Riffing")
        status = re.split(r"[\s(]", status_raw, maxsplit=1)[0].strip()
        ep_codes = sorted({c.upper() for c in EP_CODE_RE.findall(fields.get("episodes", ""))})
        gags.append({
            "id": gag_id,
            "title": title,
            "status": status,
            "characters": fields.get("characters", ""),
            "core_bit": fields.get("core bit", ""),
            "episodes_text": fields.get("episodes", ""),
            "episode_codes": ep_codes,
            "gaps": fields.get("gaps / riffs needed", ""),
        })
    return gags


def parse_sessions() -> list[dict]:
    sessions_dir = ROOT / "sessions"
    if not sessions_dir.is_dir():
        return []
    items = []
    for path in sorted(sessions_dir.glob("*.md"), reverse=True):
        if path.name in ("README.md", "_template.md"):
            continue
        meta, body = parse_frontmatter(path.read_text(encoding="utf-8"))
        eps = meta.get("episodes", [])
        if isinstance(eps, str):
            eps = [eps]
        writers = meta.get("writers", [])
        if isinstance(writers, str):
            writers = [writers]
        items.append({
            "date": str(meta.get("date", path.stem[:10])),
            "title": str(meta.get("title", path.stem)),
            "writers": writers,
            "episodes": [str(e).upper() for e in eps],
            "status": str(meta.get("status", "raw")).lower(),
            "rel_path": path.relative_to(ROOT).as_posix(),
            "body": body,
        })
    return items


def parse_decisions() -> list[dict]:
    decisions_dir = ROOT / "decisions"
    if not decisions_dir.is_dir():
        return []
    items = []
    seen: set[str] = set()
    for path in sorted(decisions_dir.glob("*.md")):
        if path.name in ("README.md", "_template.md"):
            continue
        meta, body = parse_frontmatter(path.read_text(encoding="utf-8"))
        dec_id = str(meta.get("id", path.stem)).strip()
        if dec_id in seen:
            raise ValueError(f"Duplicate decision id: {dec_id}")
        seen.add(dec_id)
        status = str(meta.get("status", "riffing")).strip().lower()
        if status not in VALID_DECISION_STATUSES:
            raise ValueError(f"Invalid decision status '{status}' in {path}")
        eps = meta.get("episodes", [])
        if isinstance(eps, str):
            eps = [eps]
        items.append({
            "id": dec_id,
            "title": str(meta.get("title", path.stem)),
            "category": str(meta.get("category", "General")),
            "status": status,
            "episodes": [str(e).upper() for e in eps],
            "proposed_by": str(meta.get("proposed_by", "")),
            "rel_path": path.relative_to(ROOT).as_posix(),
            "body": body,
        })
    return items


def parse_scripts() -> list[dict]:
    scripts_dir = ROOT / "parody" / "scripts"
    reviews_dir = ROOT / "parody" / "reviews"
    review_by_script: dict[str, str] = {}
    if reviews_dir.is_dir():
        for rpath in sorted(reviews_dir.glob("*.json")):
            rec = json.loads(rpath.read_text(encoding="utf-8"))
            if "script" in rec and "id" in rec:
                review_by_script[rec["script"]] = rec["id"]

    items = []
    if scripts_dir.is_dir():
        for path in sorted(scripts_dir.glob("*.fountain")):
            if path.name.startswith("_"):
                continue
            content = path.read_text(encoding="utf-8")
            title = path.stem.replace("-", " ").title()
            for line in content.splitlines()[:5]:
                if line.lower().startswith("title:"):
                    title = line.split(":", 1)[1].strip()
                    break
            items.append({
                "filename": path.name,
                "title": title,
                "rel_path": path.relative_to(ROOT).as_posix(),
                "review_id": review_by_script.get(path.name, ""),
                "content": content,
            })
    return items


def build_writers_room() -> Path:
    continuity = json.loads((ROOT / "original" / "continuity.json").read_text(encoding="utf-8"))
    previous_map: dict[str, list[str]] = {k: [] for k in continuity}
    for key, entry in continuity.items():
        for later in entry["follow_up"]:
            previous_map[later].append(key)

    ep_files = sorted((ROOT / "episodes").glob("s*/*.md"))
    episodes = [parse_episode_file(p, continuity, previous_map) for p in ep_files]
    episodes.sort(key=lambda e: (e["season"], e["episode"]))

    seen_ids = {e["id"] for e in episodes}
    missing = sorted(set(continuity) - seen_ids)
    if missing:
        raise ValueError(f"Missing episode template files for: {', '.join(missing[:5])}")

    if seen_ids != set(continuity) or len(episodes) != 62:
        raise ValueError("Expected exactly 62 unique continuity episodes")
    attach_writing(ROOT, episodes)
    casting, wildcards = parse_casting_board(episodes)
    gags = parse_running_gags()
    sessions = parse_sessions()
    decisions = parse_decisions()
    scripts = parse_scripts()
    repo_url, branch = detect_repo_url()

    stage_counts = Counter(e["status"] for e in episodes)
    open_gaps = sum(e["open_gaps"] for e in episodes)

    def read_opt(rel: str) -> str:
        p = ROOT / rel
        return p.read_text(encoding="utf-8") if p.is_file() else ""

    wiki_digest = read_import_metadata().get("sha256")
    payload = {
        "references": json.loads((ROOT / "original/reference-index.json").read_bytes()),
        "activity": json.loads((ROOT / "contributions/discussion/events.json").read_bytes()),
        "repo_url": repo_url,
        "branch": branch,
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "cast_images": {name: file for name, file in LOCAL_CAST.items()
                        if (ROOT / "media/local/cast" / file).is_file()},
        "local_transcript": (ROOT / "wiki/local/pilot-transcript.html").is_file(),
        "has_wiki_index": bool(wiki_digest and index_matches(wiki_digest)),
        "has_catalog": bool(wiki_digest and catalog_episodes(wiki_digest) is not None),
        "stats": {
            "episode_stages": dict(stage_counts),
            "started": sum(e["started"] for e in episodes),
            "references": sum(bool(e["screen_order"] and e["wiki_revision"]) for e in episodes),
            "preliminary": sum(e["preliminary"] for e in episodes),
            "open_gaps": open_gaps,
        },
        "episodes": episodes,
        "casting": casting,
        "casting_wildcards": wildcards,
        "gags": gags,
        "lore": {
            "bible": read_opt("lore/bible.md"),
            "world": read_opt("lore/world-rules.md"),
            "genesis": read_opt("breaking-bad-alternate-universe.md"),
        },
        "sessions": sessions,
        "decisions": decisions,
        "scripts": scripts,
    }

    payload["board"] = board.build(payload)
    BUILD.mkdir(exist_ok=True)
    data_json = json.dumps(payload, ensure_ascii=False).replace("<", r"\u003c")
    pilot_js = TEMPLATE.with_name("pilot.js").read_text(encoding="utf8")
    private_js = TEMPLATE.with_name("private_room.js").read_text(encoding="utf8")
    html = TEMPLATE.read_text(encoding="utf-8").replace("/*PILOT_JS*/", pilot_js)
    html = html.replace("/*PRIVATE_ROOM_JS*/", private_js)
    for ext in ("js", "css"):
        html = html.replace(f"/*COMMUNITY_{ext}*/", TEMPLATE.with_name("community." + ext).read_text(encoding="utf8"))
        html = html.replace(f"/*BOARD_{ext}*/", TEMPLATE.with_name("board." + ext).read_text(encoding="utf8"))
    html = html.replace("/*ROOM_DATA*/", data_json, 1)
    out = BUILD / "index.html"
    out.write_text(html, encoding="utf-8")
    print(
        f"Built {out.relative_to(ROOT)} "
        f"({len(episodes)} episodes: {dict(stage_counts)}, {len(casting)} cast, "
        f"{len(gags)} gags, {len(sessions)} sessions, {len(decisions)} decisions, {len(scripts)} scripts)."
    )
    return out


if __name__ == "__main__":
    build_writers_room()
