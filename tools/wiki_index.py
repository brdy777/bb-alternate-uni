"""Build a local episode and cast directory from the imported snapshot."""

import re
import sqlite3
from collections import Counter
from contextlib import closing
from html import escape

from import_wiki import COMMENT, DATABASE, ROOT, credit_pairs, matches_snapshot, snapshot_meta


INDEX = ROOT / "build" / "wiki-index.html"
SHOWS = {"2": "Breaking Bad", "3": "Better Call Saul"}
EPISODE = re.compile(r"{{[ \t]*Infobox[ _]Episode([23])\b", re.I)
SEASON = re.compile(r"^[ \t]*\|[ \t]*season[ \t]*=[ \t]*([0-9]+)\b", re.I | re.M)
NUMBER = re.compile(r"^[ \t]*\|[ \t]*episode[ \t]*=[ \t]*([0-9]+)\b", re.I | re.M)


def episode_label(title, text):
    if title == "El Camino: A Breaking Bad Movie":
        return "El Camino"
    text = COMMENT.sub("", text)
    template = EPISODE.search(text)
    if not template:
        return None
    season = SEASON.search(text)
    episode = NUMBER.search(text)
    show = SHOWS[template[1]]
    if not season or not episode or min(int(season[1]), int(episode[1])) < 1:
        return f"{show} · Check episode number"
    return f"{show} · S{int(season[1]):02}E{int(episode[1]):02}"


def build_index():
    if not DATABASE.is_file():
        return None
    episodes = []
    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as db:
        digest = db.execute("SELECT value FROM metadata WHERE key='sha256'").fetchone()[0]
        rows = db.execute("""
            SELECT title, revision_id, wikitext FROM pages
            WHERE namespace = 0 AND redirect IS NULL AND wikitext IS NOT NULL
        """)
        for title, revision, text in rows:
            label = episode_label(title, text)
            if label:
                episodes.append((label, title, revision, sorted(credit_pairs(text))))

    counts = Counter(label.split(" · ")[0] for label, *_ in episodes)
    summary = " · ".join(f"{show} ({count})" for show, count in sorted(counts.items()))
    sections = []
    for label, title, revision, pairs in sorted(episodes):
        credits = "".join(f"<li>{escape(actor)} as {escape(role)}</li>" for actor, role in pairs)
        sections.append(f"""
        <details id="revision-{revision}">
          <summary>{escape(label)} · {escape(title)} ({len(pairs)})</summary>
          <a href="https://breakingbad.fandom.com/wiki/Special:PermanentLink/{revision}">Wiki revision {revision}</a>
          <ul>{credits}</ul>
        </details>""")
    INDEX.parent.mkdir(exist_ok=True)
    INDEX.write_text(f"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
{snapshot_meta(escape(digest))}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Episode and cast index</title>
<style>
body {{ max-width: 60rem; margin: 2rem auto; padding: 0 1rem; background: #141715;
        color: #f1f0e8; font: 1rem/1.6 system-ui, sans-serif; }}
a {{ color: #b5e6af; }}
input {{ width: 100%; padding: .75rem; font: inherit; box-sizing: border-box; }}
details {{ border-bottom: 1px solid #626e64; padding: .7rem 0; }}
summary {{ cursor: pointer; font-weight: 600; }}
li {{ break-inside: avoid; }}
ul {{ columns: 19rem; }}
</style>
<main>
<a href="review.html">Scene reviews</a>
<h1>Episode and cast index</h1>
<p>{escape(summary)}</p>
<p>Actor and role pairs come from the Breaking Bad Wiki contributors’ Credits sections.
Verify unusual entries against the linked revision.</p>
<label>Find a title, episode number, actor or character
<input type="search" placeholder="Try Dean Norris or S05E09"></label>
<p aria-live="polite" id="count">{len(episodes)} entries</p>
{''.join(sections)}
</main>
<script>
const search = document.querySelector('input');
const entries = Array.from(document.querySelectorAll('details'));
search.addEventListener('input', () => {{
  const query = search.value.trim().toLowerCase();
  let visible = 0;
  for (const entry of entries) {{
    entry.hidden = !entry.textContent.toLowerCase().includes(query);
    if (!entry.hidden) visible++;
  }}
  document.getElementById('count').textContent = visible + ' of ' + entries.length + ' entries';
}});
function showRevision() {{
  const selected = document.getElementById(location.hash.slice(1));
  if (selected) selected.open = true;
}}
window.addEventListener('hashchange', showRevision);
showRevision();
</script>
</html>""", encoding="utf-8")
    print(f"Indexed {len(episodes)} installments and {sum(len(row[3]) for row in episodes)} cast pairs.")
    return INDEX


def index_matches(digest):
    return matches_snapshot(INDEX, digest)
