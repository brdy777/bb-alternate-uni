"""Build the offline writers' catalog from completed project files."""

import csv
import json
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from import_wiki import DATABASE, ROOT, credit_pairs, matches_snapshot, snapshot_meta
from wiki_index import episode_label


BUILD = ROOT / "build"
CATALOG = DATABASE.with_name("catalog.sqlite3")
NOTES = ROOT / "breaking-bad-alternate-universe.md"
LINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]")
INFOBOX = re.compile(r"{{Infobox[ _](Character2|actor|Location2|Vehicle|Business|Criminal Business)\b", re.I)
TYPES = {"character2": "Character", "actor": "Actor", "location2": "Location",
         "vehicle": "Vehicle", "business": "Business", "criminal business": "Business"}
PROP_TERMS = {
    "Leaves of Grass": ("leaves of grass", "gale's inscription"),
    "Hector’s bell": ("hector's bell", "hector rings", "the bell"),
    "Pink teddy bear": ("pink teddy bear", "pink bear"),
    "Walt Jr.’s crutches": ("crutches",),
    "Bicycle lock": ("bike lock", "bicycle lock"),
    "Tracker": ("tracking device", "gps tracker"),
    "Pizza": ("pizza",),
}
ROLE_NAMES = {
    "Walt Jr.": ["Walter White Jr."], "Hank and Walt.": ["Hank Schrader", "Walter White"],
    "Dr. Phil’s Hank": ["Hank Schrader", "Marie Schrader", "Walter White"],
    "Howie Mandel’s Hank": ["Hank Schrader", "Walter White"],
    "Paul Rudd’s Jesse": ["Jesse Pinkman"], "Frankie Muniz’s Jesse": ["Jesse Pinkman", "Walter White"],
    "Nicolas Cage’s Hector": ["Hector Salamanca"], "Steven Seagal’s Gomez": ["Steven Gomez", "Hank Schrader"],
    "Kuby": ["Patrick Kuby"], "Bogdan": ["Bogdan Wolynetz"], "Marie.": ["Marie Schrader"],
    "Krazy-8.": ["Krazy-8", "Walter White"], "Ted.": ["Ted Beneke"],
    "Gus and Jesse in the group image.": ["Gustavo Fring", "Jesse Pinkman"], "Ed.": ["Ed Galbraith"],
}


def plain(text):
    text = re.sub(r"<ref\b[^>]*>.*?</ref>|<[^>]+>", "", text, flags=re.I)
    text = LINK.sub(lambda match: match[2] or match[1], text)
    text = re.sub(r"{{(?:ep|sh|w|crossref)\|([^{}]+)}}", lambda m: m[1].split("|")[-1], text, flags=re.I)
    text = text.replace("{{-}}", "")
    return " ".join(text.replace("''", "").split())


def summary_paragraphs(text):
    section = re.search(r"^==\s*Summary\s*==\s*$(.*?)(?=^==[^=]|\Z)", text, re.M | re.S | re.I)
    if not section:
        return
    body = re.sub(r"<gallery\b.*?</gallery>|<!--.*?-->", "", section[1], flags=re.S | re.I)
    heading = "Summary"
    for line in body.splitlines():
        line = line.strip()
        if line.startswith("==="):
            heading = plain(line.strip("= "))
            continue
        if line.lower().startswith(("[[file:", "[[image:", "{{clear", "{{-")):
            continue
        if line and plain(line):
            yield heading, line


class Catalog:
    def __init__(self, db):
        self.pages = {}
        self.redirects = {}
        self.nodes = {}
        self.edges = set()
        self.issues = []
        self.installments = {}
        self.beats = defaultdict(list)
        for page_id, title, revision, redirect, body in db.execute(
                "SELECT page_id,title,revision_id,redirect,wikitext FROM pages WHERE namespace=0"):
            if redirect:
                self.redirects[title] = redirect.partition("#")[0]
            else:
                self.pages[title] = (page_id, revision, body or "")

    def add(self, key, kind, title, description, source, revision=None):
        row = (kind, title, description, source, revision)
        if key in self.nodes and self.nodes[key] != row:
            raise ValueError(f"Conflicting record {key}")
        self.nodes[key] = row
        return key

    def edge(self, start, label, end):
        if start != end:
            self.edges.add((start, label, end))

    def canonical(self, title):
        name = title.strip().replace("_", " ")
        visited = set()
        while name in self.redirects and name not in visited:
            visited.add(name)
            target = self.redirects[name]
            if target == "The Cousins" and name in ("Leonel Salamanca", "Marco Salamanca"):
                break
            name = target
        return name

    def entity(self, name, fallback="Wiki subject"):
        title = self.canonical(name)
        if title in self.installments:
            return self.installments[title]
        if title in self.pages:
            page_id, revision, body = self.pages[title]
            key = f"page-{page_id}"
            if key not in self.nodes:
                template = INFOBOX.search(body)
                kind = TYPES[template[1].lower()] if template else fallback
                aliases = [alias for alias, target in self.redirects.items() if target == title]
                detail = "Wiki redirects · " + ", ".join(sorted(aliases)) if aliases else ""
                self.add(key, kind, title, detail, title, revision)
            return key
        key = "name-" + title
        if key not in self.nodes:
            self.add(key, fallback, title, "See linked evidence", "Name only")
            if self.redirects.get(title) == "The Cousins":
                self.edge(key, "Shared wiki page", self.entity("The Cousins"))
            else:
                self.issues.append((key, "Missing standalone wiki page"))
        return key

    def index_pages(self):
        continuity = json.loads((ROOT / "original/continuity.json").read_text(encoding="utf-8"))
        curated = {row["page_id"]: key for key, row in continuity.items()}
        # Give pinned pages priority when another article reports the same slot.
        pages = sorted(self.pages.items(), key=lambda item: (item[1][0] not in curated, item[1][0]))
        for title, (page_id, revision, body) in pages:
            label = episode_label(title, body)
            pinned = curated.get(page_id)
            if not label and not pinned:
                continue
            if pinned:
                key = pinned
                label = "Breaking Bad · " + key[3:].upper()
            elif label == "El Camino":
                key = "el-camino"
            else:
                show, slot = label.split(" · ")
                key = (("bb-" if show == "Breaking Bad" else "bcs-") + slot.lower()
                       if re.fullmatch(r"S\d+E\d+", slot) else f"episode-page-{page_id}")
            if key in self.nodes:
                self.issues.append((key, f"Another wiki article reports this episode slot: {title}"))
                key = f"episode-page-{page_id}"
            self.installments[title] = self.add(key, "Episode", f"{label} · {title}", "", title, revision)
            if label.endswith(" · Check episode number"):
                self.issues.append((key, "Wiki infobox is missing a season or episode number"))

        for title, (_, _, body) in pages:
            if title not in self.installments and INFOBOX.search(body):
                self.entity(title)

        for title, key in self.installments.items():
            _, revision, body = self.pages[title]
            for number, (actor, role) in enumerate(sorted(credit_pairs(body)), 1):
                # The Teacher credit links to the school, which is also a separate location record.
                if role == "Teacher" and "[[J. P. Wynne High School|Teacher]]" in body:
                    role_key = self.add(f"{key}-teacher", "Character", role, "School assembly", title, revision)
                    self.issues.append((role_key, "Role label links to a location. Verify the Teacher credit."))
                else:
                    role_key = self.entity(role, "Character")
                credit = self.add(f"{key}-credit-{number}", "Appearance", f"{actor} as {role}",
                                  self.nodes[key][1], title, revision)
                self.edge(credit, "In", key)
                self.edge(credit, "Performer", self.entity(actor, "Actor"))
                self.edge(credit, "Role", role_key)
            for number, (section, line) in enumerate(summary_paragraphs(body), 1):
                cues = []
                if re.search(r"flash[ -]?back|years? earlier|weeks? earlier|in the past", line, re.I):
                    cues.append("Earlier event?")
                if re.search(r"flash[ -]?forward|years? later|in the future", line, re.I):
                    cues.append("Later event?")
                if re.search(r"\b(?:discovers|realizes|learns|reveals|confesses|admits|recognizes)\b", line, re.I):
                    cues.append("Knowledge change?")
                name = " · ".join([self.nodes[key][1], f"{number:02} {section}", *cues])
                beat = self.add(f"{key}-beat-{number}", "Beat", name, plain(line), title, revision)
                self.beats[key].append(beat)
                self.edge(beat, "In", key)
                for prop, terms in PROP_TERMS.items():
                    if any(term in self.nodes[beat][2].casefold() for term in terms):
                        subject = self.add("prop-" + prop, "Prop cue", prop, ", ".join(terms), "Editorial search terms")
                        self.edge(beat, "Possible prop mention", subject)
                for target, _ in LINK.findall(line):
                    if self.canonical(target) in self.pages:
                        self.edge(beat, "Wiki link", self.entity(target))
            if not self.beats[key]:
                self.issues.append((key, "No summary paragraphs"))

    def timelines(self):
        for source in ("Breaking Bad Timeline", "Better Call Saul Timeline"):
            if source not in self.pages:
                continue
            _, revision, body = self.pages[source]
            for name, dates in re.findall(r"^\*[ \t]*{{ep\|([^}]+)}}[\u200b \t]*[-–—]?[ \t]*(.+)$", body, re.M | re.I):
                name = "Piñata" if name == "Pinata" else name
                key = self.installments.get(name) or self.installments.get(name + " (episode)")
                if not key:
                    continue
                event = self.add(f"{key}-timeline", "Timeline", self.nodes[key][1],
                                 "Wiki estimate · " + plain(dates.split("<ref")[0]), source, revision)
                self.edge(event, "Estimated story interval", key)
        for key in self.installments.values():
            if f"{key}-timeline" not in self.nodes:
                self.issues.append((key, "No series timeline interval"))

    def relationships(self):
        for title, (page_id, revision, body) in self.pages.items():
            key = f"page-{page_id}"
            if key not in self.nodes or self.nodes[key][0] not in ("Character", "Actor"):
                continue
            fields = re.findall(r"^\|\s*(Family|Relationships|Portrayed[ _]by|Character)\s*=\s*([^\n]+)", body, re.I | re.M)
            for index, (field, value) in enumerate(fields):
                for number, text in enumerate(re.split(r"<br\s*/?>", value, flags=re.I)):
                    match = LINK.search(text)
                    if not match or self.canonical(match[1]) not in self.pages:
                        continue
                    other = self.entity(match[1])
                    if self.nodes[other][0] not in ("Character", "Actor"):
                        continue
                    relationship = self.add(f"{key}-relation-{index}-{number}", "Relationship",
                                            title + " · " + field, plain(text).rstrip("}"), title, revision)
                    self.edge(relationship, "From", key)
                    self.edge(relationship, field, other)

    def media(self, db, inventory=None):
        files = {title.partition(":")[2].replace("_", " "): (page_id, revision)
                 for page_id, title, revision in db.execute(
                     "SELECT page_id,title,revision_id FROM pages WHERE namespace=6 AND redirect IS NULL")}
        by_name = {}

        def wiki_file(title):
            if title not in by_name and title in files:
                page, revision = files[title]
                by_name[title] = self.add(f"wiki-file-{page}", "Media", title,
                                          "Wiki file description", "File:" + title, revision)
            return by_name.get(title)

        if inventory is not None:
            with inventory.open(encoding="utf-8-sig", newline="") as stream:
                reader = csv.DictReader(stream)
                required = {"Filename", "Page ID", "Archive log", "Wiki categories", "Listed SHA-1"}
                if not required.issubset(reader.fieldnames or []):
                    raise ValueError(f"Missing columns in {inventory}")
                for row in reader:
                    title = row["Filename"].strip().replace("_", " ")
                    if not title or title in by_name:
                        raise ValueError(f"Missing or duplicate filename in {inventory} line {reader.line_num}")
                    page = int(row["Page ID"]) if row["Page ID"] else None
                    file_page, revision = files.get(title, (None, None))
                    info = f"{row['Archive log']} · {row['Wiki categories']} · {row['Listed SHA-1']}"
                    key = self.add(f"file-{reader.line_num - 1}", "Media", title, info, "File:" + title,
                                   revision if page == file_page else None)
                    by_name[title] = key
                    if page is None or page != file_page:
                        self.issues.append((key, "No wiki file description matched this inventory row"))
                    for subject in row["Wiki categories"].split(" | "):
                        name = re.sub(r"^(Images|Videos) of ", "", subject)
                        if name != subject and name in self.pages:
                            self.edge(key, "Category subject", self.entity(name))
        for title, target in db.execute("""
            SELECT p.title,r.target FROM page_references r JOIN pages p USING(page_id)
            WHERE p.namespace=0 AND p.redirect IS NULL AND r.kind='file'
        """):
            if title in self.installments or INFOBOX.search(self.pages[title][2]):
                key = wiki_file(target)
                if key:
                    self.edge(self.entity(title), "References file", key)
        lineage = json.loads((ROOT / "original/lineage.json").read_text(encoding="utf-8"))
        people = {item["id"]: item["name"] for item in lineage["characters"] + lineage["performers"]}
        curated = json.loads((ROOT / "media/wiki-photos.json").read_text(encoding="utf-8"))
        for row in curated["photos"]:
            key = self.add(row["id"], "Photo reference", row["file"], row["verification"], "media/wiki-photos.json")
            title = row["file"].replace("_", " ")
            match = wiki_file(title)
            if match:
                label = "Archive filename match" if match.startswith("file-") else "Wiki filename match"
                self.edge(key, label, match)
            else:
                self.issues.append((key, "No matching file description or inventory row"))
            for identifier in row["characters"] + row["performers"]:
                self.edge(key, "Unverified subject", self.entity(people[identifier]))

    def pitches(self):
        rows = defaultdict(list)
        section = ""
        for number, line in enumerate(NOTES.read_text(encoding="utf-8").splitlines(), 1):
            source = f"{NOTES.name} line {number}"
            if line.startswith("## "):
                section = line[3:]
            if line.startswith("| ") and not line.startswith(("| Character |", "| ---")):
                role, *cells = [cell.strip() for cell in line.strip("|").split("|")]
                name = role.split(" (")[0]
                character = self.entity(name, "Character")
                if section == "Alternate casting chart":
                    rows[character].append(number)
                    for author, cell in zip(("Ged", "Bradymac", "AI"), cells, strict=True):
                        if cell == "—":
                            continue
                        options = [cell] if cell == "Bill Burr, but bald" else cell.split(", ")
                        for n, candidate in enumerate(options):
                            option = self.add(f"pick-{number}-{author}-{n}", "Casting option",
                                              f"{name} · {candidate}", f"Suggested by {author}", source)
                            self.edge(option, "Role", character)
                            if self.canonical(candidate) in self.pages:
                                self.edge(option, "Wiki subject", self.entity(candidate))
                elif section == "AI casting jokes":
                    gag = self.add(f"gag-{number}", "AI pitch", f"{name} · {cells[0]}", cells[1], source)
                    self.edge(gag, "Role", character)
            if line.startswith("- **") and section == "Running jokes and scene ideas":
                label = line.split("**")[1]
                gag = self.add(f"gag-{number}", "Running gag / idea", label, line[2:].replace("**", ""), source)
                for role in ROLE_NAMES.get(label, []):
                    self.edge(gag, "Role", self.entity(role, "Character"))
                if label not in ROLE_NAMES:
                    self.issues.append((gag, "No character mapping for this idea"))
                self.link_pitch(gag, label)
            if line.startswith("- ") and section == "Other ideas from the conversation":
                idea = self.add(f"idea-{number}", "Open pitch", "Unresolved casting", line[2:], source)
                self.issues.append((idea, "Missing image or ambiguous role"))
        for role, lines in rows.items():
            if len(lines) > 1:
                self.issues.append((role, f"Repeated casting rows at lines {lines}. Attribution retained."))
        return rows

    def link_pitch(self, key, label):
        # Editorial placement suggestions. Match descriptive cues to avoid stale paragraph numbers.
        cues = {
            "Walt Jr.": ("bb-s01e01", "50th birthday"),
            "Hank and Walt.": ("bb-s05e09", "garage door"),
            "Howie Mandel’s Hank": ("bb-s05e09", "garage door"),
            "Paul Rudd’s Jesse": ("bb-s05e09", "Skinny Pete"),
            "Frankie Muniz’s Jesse": ("bb-s01e01", "Gomez"),
            "Nicolas Cage’s Hector": ("bb-s04e13", "bell"),
            "Steven Seagal’s Gomez": ("bb-s01e01", "Gomez"),
            "Kuby": ("bb-s05e10", "Huell and Kuby"),
            "Bogdan": ("bb-s01e01", "Bogdan"),
            "Marie.": ("bb-s01e01", "Marie"),
            "Krazy-8.": ("bb-s01e03", "sandwich"),
            "Ted.": ("bb-s04e11", "Ted"),
            "Ed.": ("bb-s05e15", "disappearer"),
        }
        if label in cues:
            installment, cue = cues[label]
            for beat in self.beats[installment]:
                if re.search(r"\b" + re.escape(cue) + r"\b", self.nodes[beat][2], re.I):
                    self.edge(key, "Possible placement", beat)
                    return
        self.issues.append((key, "No proposed beat placement"))

    def decisions(self):
        original = json.loads((ROOT / "original/lineage.json").read_text(encoding="utf-8"))
        anchors = {row["id"]: row for row in original["anchors"]}
        roles = {row["id"]: row["name"] for row in original["characters"]}
        for path in sorted((ROOT / "parody/reviews").glob("*.json")):
            review = json.loads(path.read_text(encoding="utf-8"))
            anchor = anchors[review["original"]]
            installment = anchor["installment"]
            for decision in review["decisions"]:
                description = " · ".join(decision[field] for field in ("type", "status", "reason", "check"))
                key = self.add(decision["id"], "Decision", decision["choice"], description,
                               path.relative_to(ROOT).as_posix() + " · " + decision["source"])
                if installment in self.installments.values():
                    self.edge(key, "Review episode", installment)
                else:
                    self.issues.append((key, f"Review episode missing from this export: {installment}"))
                for character in anchor["characters"]:
                    self.edge(key, "Review role", self.entity(roles[character], "Character"))
                if installment in ("bb-s05e09", "bb-s01e01"):
                    self.link_pitch(key, "Hank and Walt." if installment == "bb-s05e09" else "Walt Jr.")
                if key == "garage-final-scene":
                    for later in sorted(self.installments.values()):
                        if (later.startswith("bb-") and later > installment) or later == "el-camino":
                            self.edge(key, "If finale moves, review consequences", later)

    def continuity(self):
        path = ROOT / "original/continuity.json"
        if not path.exists():
            return
        notes = json.loads(path.read_text(encoding="utf-8"))
        for installment, note in notes.items():
            if installment not in self.nodes:
                continue
            _, label, _, title, revision = self.nodes[installment]
            if (note["page_id"], note["revision_id"]) != self.pages[title][:2]:
                self.issues.append((installment, "Continuity notes refer to another wiki revision"))
            for field, kind in (("screen_order", "Screen order"), ("knowledge", "Knowledge"),
                                ("continuity", "Continuity")):
                key = self.add(f"{installment}-{field}", kind, label + " · " + kind,
                               note[field], "original/continuity.json", note["revision_id"])
                self.edge(key, "Editorial note for", installment)
            for later in note["follow_up"]:
                if later in self.nodes:
                    self.edge(installment + "-continuity", "Follow-up episode", later)
                else:
                    self.issues.append((installment, f"Missing follow-up {later}"))

    def save(self, path, digest):
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript("""
                PRAGMA foreign_keys=ON;
                CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE records (
                    id TEXT PRIMARY KEY, kind TEXT, title TEXT, detail TEXT,
                    source TEXT, revision_id INTEGER
                );
                CREATE TABLE links (
                    origin TEXT REFERENCES records, relation TEXT, target TEXT REFERENCES records,
                    PRIMARY KEY(origin, relation, target)
                );
                CREATE INDEX backlinks ON links(target);
                CREATE TABLE issues (record_id TEXT REFERENCES records, note TEXT);
                CREATE VIRTUAL TABLE search USING fts5(id UNINDEXED, kind, title, detail);
            """)
            db.execute("INSERT INTO metadata VALUES ('source_sha256', ?)", (digest,))
            db.executemany("INSERT INTO records VALUES(?,?,?,?,?,?)",
                           ((key, *row) for key, row in self.nodes.items()))
            db.executemany("INSERT INTO links VALUES(?,?,?)", sorted(self.edges))
            db.executemany("INSERT INTO issues VALUES(?,?)", self.issues)
            db.execute("INSERT INTO search SELECT id,kind,title,detail FROM records")
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Catalog integrity check failed")


def catalog_episodes(digest):
    """Return the episode anchors for a catalog built from this exact export."""
    if not CATALOG.is_file() or not matches_snapshot(BUILD / "catalog.html", digest):
        return None
    with closing(sqlite3.connect(f"{CATALOG.as_uri()}?mode=ro", uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='metadata'").fetchone():
            return None
        if not db.execute("SELECT 1 FROM metadata WHERE key='source_sha256' AND value=?", (digest,)).fetchone():
            return None
        return {key for (key,) in db.execute("SELECT id FROM records WHERE kind='Episode'")}


def main():
    inventory = BUILD / "wiki-media.csv"
    if not inventory.is_file():
        inventory = None
    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as db:
        graph = Catalog(db)
        graph.index_pages()
        graph.timelines()
        graph.relationships()
        graph.media(db, inventory)
        digest = db.execute("SELECT value FROM metadata WHERE key='sha256'").fetchone()[0]
    rows = graph.pitches()
    graph.decisions()
    graph.continuity()
    counts = Counter(node[0] for node in graph.nodes.values())
    issues = Counter(note for _, note in graph.issues)
    report = [
        "# Local continuity catalog", "", "[Browse the catalog](catalog.html)", "",
        f"Input XML SHA-256 · {digest}", "",
        ("Media sources · archive inventory and wiki file descriptions" if inventory
         else "Media source · wiki file descriptions"), "",
        "Wiki summary paragraphs follow the order on each episode page. They approximate screen order. "
        "Story dates are fan estimates and may span flashbacks. Question marks flag keyword matches for review. "
        "Infobox relationships are directional and may span the whole story. Media links show category or filename "
        "references. Archive file status appears where inventory data is available.", "",
        "The casting notes retain Ged, Bradymac and AI suggestions. Possible beat placements and downstream checks "
        "are editorial suggestions. Prop cues use literal terms and may match unrelated objects. "
        "Screen order, knowledge and continuity notes reflect editorial interpretations. "
        "Review decisions retain their recorded status.", "",
        f"{sum(map(len, rows.values()))} casting rows resolve to {len(rows)} distinct roles. "
        "Leonel and Marco share a wiki page but retain individual casting choices.", "",
        "## Records", "",
        *(f"- {kind} · {count:,}" for kind, count in sorted(counts.items())), "",
        f"Linked references · {len(graph.edges):,}", "",
        "## Open checks", "",
        *(f"- {note} · {count:,}" for note, count in issues.most_common()), "",
        "Each record carries its source. Actor and role names without standalone articles link to episode evidence. "
        "Credits use explicit actor–role links and may omit unlinked names, shared lines and multiple roles. "
        "Use the wiki revision to check the original wording.", "",
    ]
    data = json.dumps([graph.nodes, sorted(graph.edges), graph.issues], ensure_ascii=False).replace("<", r"\u003c")
    template = Path(__file__).with_name("catalog.template.html").read_text(encoding="utf-8")
    charset = '<meta charset="utf-8">'
    template = template.replace(charset, charset + "\n" + snapshot_meta(digest), 1)
    BUILD.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=CATALOG.parent) as database_tmp, TemporaryDirectory(dir=BUILD) as build_tmp:
        database = Path(database_tmp) / CATALOG.name
        html = Path(build_tmp) / "catalog.html"
        coverage = Path(build_tmp) / "catalog-coverage.md"
        graph.save(database, digest)
        html.write_text(template.replace("/*RECORDS*/", data), encoding="utf-8")
        coverage.write_text("\n".join(report), encoding="utf-8")
        html.replace(BUILD / html.name)
        coverage.replace(BUILD / coverage.name)
        database.replace(CATALOG)
    print("\n".join(report))


if __name__ == "__main__":
    main()
