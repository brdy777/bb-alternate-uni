"""Import a local Breaking Bad Wiki MediaWiki XML export and report coverage."""

import argparse
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "wiki" / "local"
DATABASE = LOCAL / "breakingbad.sqlite3"
REPORT = ROOT / "build" / "wiki-coverage.md"
WIKI_HOSTS = {"breakingbad.fandom.com", "breakingbad.wikia.com"}
HEADING = re.compile(r"^(={2,6})[ \t]*(.*?)[ \t]*\1[ \t]*$", re.MULTILINE)
CAST_LINE = re.compile(
    r"^\**[ \t]*\[\[([^\]|#\n]+)(?:\|[^\]\n]+)?\]\]\s+as\s+"
    r"\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]", re.MULTILINE
)
MARKUP_REFERENCE = re.compile(r"\[\[[ \t]*(Category|File|Image)[ \t]*:[ \t]*([^\]|\r\n]+)", re.IGNORECASE)
GALLERY = re.compile(r"<gallery\b[^>]*>(.*?)</gallery\s*>", re.IGNORECASE | re.DOTALL)
COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE pages (
    page_id INTEGER PRIMARY KEY,
    namespace INTEGER NOT NULL,
    title TEXT NOT NULL UNIQUE,
    revision_id INTEGER NOT NULL,
    revised_at TEXT NOT NULL,
    redirect TEXT,
    wikitext TEXT
);
CREATE TABLE page_references (
    page_id INTEGER NOT NULL REFERENCES pages,
    kind TEXT NOT NULL CHECK (kind IN ('category', 'file')),
    target TEXT NOT NULL,
    PRIMARY KEY (page_id, kind, target)
);
"""


def references(wikitext):
    """Index literal category links, file links, and gallery entries."""
    text = COMMENT.sub("", wikitext)
    for namespace, target in MARKUP_REFERENCE.findall(text):
        kind = "category" if namespace.lower() == "category" else "file"
        yield kind, target.strip().replace("_", " ")
    for gallery in GALLERY.findall(text):
        for line in gallery.splitlines():
            target = line.partition("|")[0].strip()
            if target:
                target = re.sub(r"^(?:file|image):[ \t]*", "", target, flags=re.IGNORECASE)
                yield "file", target.replace("_", " ")


def revision_key(item):
    timestamp = datetime.fromisoformat(item.findtext("{*}timestamp", "").replace("Z", "+00:00"))
    return timestamp, int(item.findtext("{*}id", ""))


def load_xml(source, connection):
    events = ET.iterparse(source, events=("start", "end"))
    _, root = next(events)
    if not re.fullmatch(r"\{https?://www\.mediawiki\.org/xml/export-[\d.]+/\}mediawiki", root.tag):
        raise ValueError("Expected a MediaWiki XML export")
    namespace = root.tag.partition("}")[0] + "}"
    base = None
    depth = 1
    for event, element in events:
        if event == "start":
            depth += 1
            continue
        depth -= 1
        if depth != 1:
            continue
        if element.tag == namespace + "siteinfo":
            if base is not None:
                raise ValueError("The export contains more than one siteinfo element")
            base = element.findtext("{*}base")
            url = urlsplit(base or "")
            if url.scheme not in {"http", "https"} or url.hostname not in WIKI_HOSTS:
                raise ValueError("Expected an export from the English Breaking Bad Wiki")
        elif element.tag == namespace + "page":
            title = element.findtext("{*}title")
            if not title or not title.strip():
                raise ValueError("A wiki page is missing its title")
            revisions = element.findall("{*}revision")
            if not revisions:
                raise ValueError(f"Page has no revisions: {title}")
            try:
                revision = max(revisions, key=revision_key)
                page_id = int(element.findtext("{*}id", ""))
                page_namespace = int(element.findtext("{*}ns", ""))
            except (TypeError, ValueError) as error:
                raise ValueError(f"Invalid page or revision metadata for {title}: {error}") from error
            redirect = element.find("{*}redirect")
            content = revision.find("{*}text")
            wikitext = content.text if content is not None and "deleted" not in content.attrib else None
            record = (
                page_id, page_namespace, title,
                int(revision.findtext("{*}id")), revision.findtext("{*}timestamp"),
                redirect.get("title") if redirect is not None else None, wikitext,
            )
            # WikiTeam exports can repeat a page when a title appears twice.
            try:
                connection.execute("INSERT INTO pages VALUES (?, ?, ?, ?, ?, ?, ?)", record)
            except sqlite3.IntegrityError:
                existing = connection.execute("SELECT * FROM pages WHERE page_id = ?", (page_id,)).fetchone()
                if existing != record:
                    raise
                root.remove(element)
                continue
            connection.executemany(
                "INSERT INTO page_references VALUES (?, ?, ?)",
                ((page_id, kind, target) for kind, target in sorted(set(references(wikitext or "")))),
            )
        root.remove(element)
    if not base or not connection.execute("SELECT 1 FROM pages LIMIT 1").fetchone():
        raise ValueError("The export does not contain wiki pages")
    return base


def credit_pairs(wikitext):
    text = COMMENT.sub("", wikitext or "")
    headings = list(HEADING.finditer(text))
    for position, heading in enumerate(headings):
        if heading[2].strip().casefold() != "credits":
            continue
        end = next((match.start() for match in headings[position + 1:]
                    if len(match[1]) <= len(heading[1])), len(text))
        pairs = set()
        for actor, role, label in CAST_LINE.findall(text[heading.end():end]):
            # The No Más credit links the unnamed teacher to the school article.
            if role == "J. P. Wynne High School" and label == "Teacher":
                role = label
            pairs.add((actor.strip(), role.strip()))
        return pairs
    return set()


def episode_pages(connection, lineage):
    episodes = {}
    for installment in lineage["installments"]:
        source = urlsplit(installment["source"])
        prefix, separator, tail = source.path.partition("/wiki/")
        if not separator or prefix or source.hostname not in WIKI_HOSTS:
            continue
        title = unquote(tail).replace("_", " ")
        page = connection.execute(
            "SELECT page_id, revision_id, revised_at, wikitext FROM pages WHERE title = ? AND redirect IS NULL",
            (title,),
        ).fetchone()
        if not page:
            continue
        page_id, revision_id, revised_at, wikitext = page
        episodes[installment["id"]] = {
            "page_id": page_id, "revision_id": revision_id, "revised_at": revised_at,
            "permalink": f"https://breakingbad.fandom.com/wiki/Special:PermanentLink/{revision_id}",
            "credits": credit_pairs(wikitext),
        }
    return episodes


def read_review_evidence(lineage):
    if not DATABASE.is_file():
        return {}, {}
    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as connection:
        metadata = dict(connection.execute("SELECT key, value FROM metadata"))
        return metadata, episode_pages(connection, lineage)


def read_import_metadata():
    if not DATABASE.is_file():
        return {}
    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as connection:
        return dict(connection.execute("SELECT key, value FROM metadata"))


def snapshot_meta(digest):
    return f'<meta name="wiki-snapshot" content="{digest}">'


def matches_snapshot(path, digest):
    if not path.is_file():
        return False
    with path.open(encoding="utf-8") as stream:
        return snapshot_meta(digest) in stream.read(256)


def coverage_report(connection, lineage):
    metadata = dict(connection.execute("SELECT key, value FROM metadata"))
    episodes = episode_pages(connection, lineage)
    total, redirects, newest = connection.execute(
        "SELECT count(*), count(redirect), max(revised_at) FROM pages"
    ).fetchone()
    counts = dict(connection.execute("SELECT kind, count(*) FROM page_references GROUP BY kind"))
    actors = {item["id"]: item["name"] for item in lineage["performers"]}
    roles = {item["id"]: item["name"] for item in lineage["characters"]}
    lines = [
        "# Breaking Bad Wiki import coverage",
        "",
        f"- Import scope: {metadata['scope']}",
        f"- Input XML SHA-256: `{metadata['sha256']}`",
        f"- Pages: {total:,}, including {redirects:,} redirects",
        f"- Newest imported revision: {newest}",
        f"- Literal references: {counts.get('category', 0):,} category and {counts.get('file', 0):,} file",
        f"- Curated installments matched by title: {len(episodes)} of {len(lineage['installments'])}",
        "",
        "File references identify wiki titles. The export contains page text and metadata.",
        "",
        "## Namespace counts",
        "",
    ]
    for namespace, count in connection.execute("SELECT namespace, count(*) FROM pages GROUP BY namespace"):
        lines.append(f"- {namespace}: {count:,}")
    lines.extend(["", "## Episode and cast checks", ""])
    for installment in lineage["installments"]:
        label = f"{installment['slot']} · {installment['title']}"
        episode = episodes.get(installment["id"])
        if not episode:
            lines.append(f"- {label} — missing from this export")
            continue
        lines.append(f"- {label} — [revision {episode['revision_id']}]({episode['permalink']}), "
                     f"page {episode['page_id']}, {episode['revised_at']}")
        for credit in lineage["credits"]:
            if credit["installment"] == installment["id"]:
                pair = actors[credit["performer"]], roles[credit["character"]]
                outcome = "matched in Credits" if pair in episode["credits"] else "no exact Credits match"
                lines.append(f"  - {pair[0]} as {pair[1]} — {outcome}")
    return "\n".join(lines) + "\n", total, len(episodes)


def import_archive(path, scope):
    lineage = json.loads((ROOT / "original" / "lineage.json").read_text(encoding="utf-8"))
    with path.open("rb") as source:
        digest = sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
        source.seek(0)
        LOCAL.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=LOCAL) as temp:
            pending = Path(temp) / DATABASE.name
            with closing(sqlite3.connect(pending)) as connection, connection:
                connection.executescript(SCHEMA)
                base = load_xml(source, connection)
                connection.executemany("INSERT INTO metadata VALUES (?, ?)", (
                    ("wiki_base", base), ("scope", scope), ("sha256", digest.hexdigest()),
                ))
                report, total, matched = coverage_report(connection, lineage)
            pending.replace(DATABASE)
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text(report, encoding="utf-8")
    print(f"Imported {total:,} pages ({scope}); matched {matched} of {len(lineage['installments'])} installments.")
    print(f"Coverage report: {REPORT.relative_to(ROOT)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("xml", type=Path, help="Path to the extracted MediaWiki XML")
    parser.add_argument("--scope", required=True, choices=("bulk-snapshot", "selected-pages"),
                        help="Describe the source of this export")
    args = parser.parse_args()
    try:
        import_archive(args.xml, args.scope)
    except (ET.ParseError, OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f"error: {error}\n")


if __name__ == "__main__":
    main()
