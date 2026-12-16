"""Render the pinned Pilot transcript for local reading only, outside the site."""
from contextlib import closing
from html import escape
import json
from pathlib import Path
import re
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "wiki" / "local"


def render(text, revision, scenes):
    parts = [f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pilot · Local transcript</title>
<style>
body {{ margin: 2rem auto; max-width: 42rem; padding: 1rem; background: #efece1;
       color: #242924; font: 17px/1.6 Georgia, serif }}
p {{ margin: .5rem 0; scroll-margin-top: 3rem }}
b, h2, a {{ font: bold .87rem system-ui; color: #35543d }}
h2 {{ margin-top: 2rem; border-bottom: 1px solid #aaa }}
:target {{ background: #ffe495 }}
</style><h1>Pilot</h1>
<a href="https://breakingbad.fandom.com/wiki/Special:PermanentLink/{revision}">
Breaking Bad Wiki contributors · Transcript revision {revision}</a>
<p>Local reading copy · Teaser through Act IV · Wiki formatting simplified</p>"""]
    anchors = {}
    act = speaker = ""
    for line, row in enumerate(text.splitlines(), 1):
        if row == "===Credits===":
            break
        if row.startswith("==="):
            act = row.strip("=")
            parts.append(f"<h2>{escape(act)}</h2>")
        elif act and row.startswith(("|", "!")) and row != "|-":
            value = re.sub(r'^ style="[^"]*" \|', '', row[1:]).strip()
            value = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]+)\]\]", r"\1", value)
            value = re.sub(r"\{\{Gr\|([^}]+)\}\}", r"\1", value)
            value = re.sub(r"'{2,}|</?nowiki>", "", value)
            if row.startswith("!"):
                speaker = escape(value)
            elif value and value != "{{TranscriptIntro}}":
                label = f"<b>{speaker}</b> " if speaker else ""
                parts.append(f'<p id="L{line}">{label}{escape(value)}</p>')
                anchors[line] = act
                speaker = ""
    for scene in scenes:
        if anchors.get(scene["line"]) != scene["act"]:
            raise ValueError(f"Check transcript location for {scene['id']}")
    return "\n".join(parts) + "\n</html>\n"


if __name__ == "__main__":
    revision = json.loads((ROOT / "original/continuity.json").read_text(encoding="utf8"))["bb-s01e01"]["transcript_revision"]
    scenes = json.loads((ROOT / "original/scenes/bb-s01e01.json").read_text(encoding="utf8"))
    with closing(sqlite3.connect((LOCAL / "breakingbad.sqlite3").as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute("SELECT wikitext FROM pages WHERE namespace=0 AND title=? AND revision_id=?",
                         ("Transcript: Pilot", revision)).fetchone()
    if not row:
        raise SystemExit(f"Pilot revision {revision} missing from local snapshot")
    page = render(row[0], revision, scenes)
    output = LOCAL / "pilot-transcript.html"
    output.write_text(page, encoding="utf8")
    print(f"Verified {len(scenes)} scene anchors and acts against revision {revision}. Wrote {output}")
