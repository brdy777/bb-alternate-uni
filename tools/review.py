"""Validate project records and build the static side-by-side review."""

import json
import os
from html import escape
from pathlib import Path
from urllib.parse import quote

from build_room import build_writers_room, detect_repo_url
from import_wiki import read_review_evidence
from ingest_catalog import catalog_episodes
from wiki_index import build_index


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "build" / "review.html"
USE_GITHUB_LINKS = os.environ.get("GITHUB_ACTIONS", "").lower() == "true"
REPO_URL, REPO_BRANCH = detect_repo_url()


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError) as error:
        raise ValueError(f"Could not read {path}: {error}") from error


def index(records, label):
    result = {}
    for record in records:
        identifier = record["id"]
        if identifier in result:
            raise ValueError(f"Duplicate {label}: {identifier}")
        result[identifier] = record
    return result


def link(label, url):
    return f'<a href="{escape(url)}">{escape(label)}</a>'


def local_link(path, label):
    if not path.is_relative_to(ROOT) or not path.is_file():
        raise ValueError(f"Missing or out-of-repository link: {path}")
    if USE_GITHUB_LINKS and not path.is_relative_to(OUTPUT.parent):
        rel = quote(path.relative_to(ROOT).as_posix())
        return link(label, f"{REPO_URL}/blob/{REPO_BRANCH}/{rel}")
    return link(label, quote(Path(os.path.relpath(path, OUTPUT.parent)).as_posix()))


def build_continuity(catalog_ids=()):
    guide = read_json(ROOT / "original" / "continuity.json")
    previous = {key: [] for key in guide}
    for key, entry in guide.items():
        for later in entry["follow_up"]:
            if later not in guide:
                raise ValueError(f"Unknown continuity follow-up for {key}: {later}")
            if later <= key:
                raise ValueError(f"Expected a later installment for {key}: {later}")
            if key in previous[later]:
                raise ValueError(f"Duplicate continuity follow-up for {key}: {later}")
            previous[later].append(key)

    def jump(key):
        return link(key[3:].upper() + " " + guide[key]["title"], "#" + key)

    sections = []
    for key, entry in guide.items():
        links = [link("Wiki evidence", f'https://breakingbad.fandom.com/wiki/Special:PermanentLink/{entry["revision_id"]}')]
        if key in catalog_ids:
            links.append(link("Episode and beats", "catalog.html#" + key))
        links.append(link("Episode sheet in Writers' Room", "index.html#episode/" + key))
        for label, related in (("Earlier setups", previous[key]), ("Follow through", entry["follow_up"])):
            if related:
                links.append(f'<p><b>{label}</b> · ' + " · ".join(map(jump, related)) + "</p>")
        sections.append(f"""
        <article id="{escape(key)}">
          <h2>{escape(key[3:].upper())} · {escape(entry["title"])}</h2>
          <p>{escape(entry["screen_order"])}</p>
          <p><strong>Who knows what</strong> · {escape(entry["knowledge"])}</p>
          <p><strong>Parody check</strong> · {escape(entry["continuity"])}</p>
          {' '.join(links)}
        </article>""")
    navigation = " · ".join(jump(key) for key in guide if key.endswith("e01"))
    path = OUTPUT.parent / "continuity.html"
    path.write_text(f"""<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Breaking Bad · Continuity guide</title>
<style>
body {{ max-width: 50rem; margin: 2rem auto; padding: 0 1rem; background: #141715;
        color: #f1f0e8; font: 1rem/1.6 system-ui, sans-serif; }}
a {{ color: #b5e6af; }} article {{ border-top: 1px solid #626e64; margin-top: 2rem; }}
article:target h2 {{ color: #ffd688; }}
</style>
<main>
<a href="index.html">Writers' Room Hub</a> · <a href="review.html">Scene reviews</a>
<h1>Breaking Bad · Continuity guide</h1>
<p>Editorial working notes for all 62 episodes. The links trace consequences in viewing order.
Check scene timing and interpretations against the episodes before locking a script.</p>
<nav>{navigation}</nav>
{''.join(sections)}
</main></html>""", encoding="utf-8")
    return path


def render_review(path, review, original, photos, wiki_evidence):
    anchor = original["anchors"][review["original"]]
    installment = original["installments"][anchor["installment"]]
    work = original["works"][installment["work"]]
    scripts = (ROOT / "parody" / "scripts").resolve()
    reference = Path(review["script"])
    script_path = (scripts / reference).resolve()
    if reference.is_absolute() or not script_path.is_relative_to(scripts) or script_path.suffix != ".fountain":
        raise ValueError(f"Invalid Fountain script reference in {path}: {reference}")
    script_link = local_link(script_path, "Open script file")
    script = escape(script_path.read_text(encoding="utf-8"))

    episode = wiki_evidence.get(installment["id"])
    wiki_source = ""
    if episode:
        revision_link = link(f'Wiki revision {episode["revision_id"]}', episode["permalink"])
        wiki_source = (f'<p>Breaking Bad Wiki contributors · Local export · {revision_link} · '
                       f'{escape(episode["revised_at"][:10])}</p>')

    cast_items = []
    for credit in original["credits"]:
        if credit["installment"] == installment["id"] and credit["character"] in anchor["characters"]:
            actor = original["performers"][credit["performer"]]
            character = original["characters"][credit["character"]]["name"]
            confirmed = " · Matched in export" if episode and (actor["name"], character) in episode["credits"] else ""
            cast_items.append(f'<li>{link(actor["name"], actor["wiki"])} as {escape(character)}{confirmed}</li>')

    decisions = []
    for decision in review["decisions"]:
        source = local_link((path.parent / decision["source"]).resolve(), "Source notes")
        decisions.append(f"""
          <li id="{escape(decision["id"])}">
            <strong>{escape(decision["choice"])}</strong>
            <p>{escape(decision["type"])} · {escape(decision["status"])}</p>
            <p>{escape(decision["reason"])}</p>
            <p><b>Continuity check</b> {escape(decision["check"])}</p>
            <p>{source}</p>
          </li>
        """)

    photo_items = []
    for photo in photos.values():
        if set(photo["characters"]).intersection(anchor["characters"]):
            photo_items.append(
                f'<li>{link(photo["file"], photo["file_url"])} · {escape(photo["kind"])}<br>'
                f'{escape(photo["verification"])} Reuse {escape(photo["reuse"]).lower()}. '
                f'{link("Category listing", photo["discovery_url"])}</li>'
            )

    return f"""
      <section class="sequence" id="{escape(review["id"])}">
        <h2>{escape(review["title"])}</h2>
        <div class="comparison">
          <section>
            <h3>Original</h3>
            <p>{escape(work["title"])} · {escape(installment["slot"])} · {escape(installment["title"])}</p>
            <h4>{escape(anchor["label"])}</h4>
            <p>{escape(anchor["summary"])}</p>
            <p>{escape(anchor["locator"])} {link("Source episode", anchor["source"])}</p>
            {wiki_source}
            <h4>Original cast</h4><ul>{''.join(cast_items)}</ul>
            <h4>Wiki photos</h4><ul>{''.join(photo_items)}</ul>
          </section>
          <section>
            <h3>Parody draft</h3>
            <p>{script_link}</p>
            <pre>{script}</pre>
          </section>
        </div>
        <h3>Decisions</h3>
        <ul class="decisions">{''.join(decisions)}</ul>
      </section>
    """


def main():
    original = read_json(ROOT / "original" / "lineage.json")
    wiki_metadata, wiki_evidence = read_review_evidence(original)
    for key in ("works", "performers", "characters", "installments", "anchors"):
        original[key] = index(original[key], key)
    photos = index(read_json(ROOT / "media" / "wiki-photos.json")["photos"], "photo")
    for installment in original["installments"].values():
        original["works"][installment["work"]]
    for credit in original["credits"]:
        original["performers"][credit["performer"]]
        original["characters"][credit["character"]]
        original["installments"][credit["installment"]]
    for anchor in original["anchors"].values():
        original["installments"][anchor["installment"]]
        for character in anchor["characters"]:
            original["characters"][character]
    for photo in photos.values():
        for performer in photo["performers"]:
            original["performers"][performer]
        for character in photo["characters"]:
            original["characters"][character]

    paths = sorted((ROOT / "parody" / "reviews").glob("*.json"))
    reviews = index((read_json(path) | {"path": path} for path in paths), "review")
    if not reviews:
        raise ValueError("No review records found")
    decisions = index(
        (decision for review in reviews.values() for decision in review["decisions"]), "decision"
    )
    navigation = " · ".join(link(item["title"], "#" + item["id"]) for item in reviews.values())
    works = "".join(
        f'<li>{link(work["title"], work["source"])} · {escape(work["relationship"])}</li>'
        for work in original["works"].values()
    )
    body = "".join(
        render_review(item["path"], item, original, photos, wiki_evidence) for item in reviews.values()
    )
    wiki_status = ""
    catalog_ids = set()
    if wiki_metadata:
        directory = build_index()
        directory_link = local_link(directory, "Search episodes and cast")
        catalog = OUTPUT.parent / "catalog.html"
        if catalog.is_file() and (catalog_ids := catalog_episodes(wiki_metadata["sha256"])) is not None:
            directory_link += " · " + local_link(catalog, "Explore the writers’ catalog")
        scope = "Selected pages" if wiki_metadata["scope"] == "selected-pages" else "Bulk snapshot"
        report = OUTPUT.parent / "wiki-coverage.md"
        coverage_link = f' · {local_link(report, "Coverage report")}' if report.is_file() else ""
        wiki_status = f'<p>Local wiki export · {scope} · {len(wiki_evidence)} curated episodes matched{coverage_link} · {directory_link}</p>'
    OUTPUT.parent.mkdir(exist_ok=True)
    continuity = local_link(build_continuity(catalog_ids or ()), "Continuity guide")
    hub = local_link(build_writers_room(), "Writers' Room Hub")
    OUTPUT.write_text(f"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Breaking Bad Alternate Universe · Scene Review</title>
<style>
  :root {{ color-scheme: dark; font-family: system-ui, sans-serif; }}
  body {{ max-width: 76rem; margin: auto; padding: clamp(1rem, 3vw, 3rem); background: #141715; color: #f1f0e8; line-height: 1.55; }}
  a {{ color: #b5e6af; }}
  h1, h2, h3, h4 {{ line-height: 1.2; }}
  .sequence {{ margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid #626e64; }}
  .comparison, .decisions {{ display: grid; gap: 1rem; }}
  .comparison {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
  .decisions {{ grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); padding: 0; list-style: none; }}
  .comparison > section, .decisions > li {{ padding: 1rem 1.2rem; background: #222923; border: 1px solid #4b584d; border-radius: .45rem; }}
  .comparison li + li {{ margin-top: .5rem; }}
  pre {{ margin-bottom: 0; white-space: pre-wrap; overflow-wrap: anywhere; }}
  @media (max-width: 45rem) {{ .comparison {{ grid-template-columns: 1fr; }} }}
</style>
<main>
  <h1>Breaking Bad Alternate Universe</h1>
  <nav aria-label="Scene reviews">{hub} · {navigation} · {continuity}</nav>
  {wiki_status}
  <details><summary>Franchise works ({len(original['works'])} cataloged)</summary><ul>{works}</ul></details>
  {body}
</main>
</html>
""", encoding="utf-8")
    print(f"Built {OUTPUT.relative_to(ROOT)}")
    print(f"Checked {len(original['works'])} works, {len(original['credits'])} credits, "
          f"{len(photos)} photo records, {len(reviews)} reviews, and {len(decisions)} decisions.")


if __name__ == "__main__":
    main()
