import contextlib
import hashlib
import io
import shutil
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import import_wiki
import ingest_catalog
import review
import wiki_index


XML = """<mediawiki xmlns="http://www.mediawiki.org/xml/export-0.10/">
<siteinfo><base>https://breakingbad.fandom.com/wiki/Breaking_Bad_Wiki</base></siteinfo>
<page><title>Pilot</title><ns>0</ns><id>2041</id>
<revision><id>198990</id><timestamp>2026-01-24T00:00:00Z</timestamp><text><![CDATA[
{{Infobox Episode2
|season=1
|episode=1
}}
==Summary==
Walt's 50th birthday with [[File:Pilot_cake.jpg|the birthday cake]].
==Credits==
* [[RJ Mitte]] as [[Walter White Jr.]]
]]></text></revision>
<revision><id>19</id><timestamp>2025-01-24T00:00:00Z</timestamp><text>Earlier text</text></revision>
</page>
<page><title>Missing Slot</title><ns>0</ns><id>2043</id>
<revision><id>198992</id><timestamp>2026-01-24T00:00:00Z</timestamp><text><![CDATA[
{{Infobox Episode2
|season=1
}}
]]></text></revision></page>
<page><title>File:Pilot cake.jpg</title><ns>6</ns><id>3000</id>
<revision><id>3001</id><timestamp>2026-01-24T00:00:00Z</timestamp><text>Cake image</text></revision>
</page></mediawiki>"""


class WikiCatalogTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.build = self.root / "build"
        self.local = self.root / "wiki/local"
        self.database = self.local / "breakingbad.sqlite3"
        self.catalog = self.local / "catalog.sqlite3"
        self.source = self.root / "selected.xml"
        self.source.write_text(XML, encoding="utf-8")
        for rel in ("original/lineage.json", "original/continuity.json", "media/wiki-photos.json",
                    "breaking-bad-alternate-universe.md", "parody/reviews"):
            destination = self.root / rel
            destination.parent.mkdir(parents=True, exist_ok=True)
            if (ROOT / rel).is_dir():
                shutil.copytree(ROOT / rel, destination)
            else:
                shutil.copyfile(ROOT / rel, destination)

    def test_selected_pages_build_without_media_inventory(self):
        with (
            contextlib.redirect_stdout(io.StringIO()),
            patch.multiple(import_wiki, ROOT=self.root, LOCAL=self.local, DATABASE=self.database,
                           REPORT=self.build / "wiki-coverage.md"),
            patch.multiple(ingest_catalog, ROOT=self.root, BUILD=self.build, DATABASE=self.database,
                           CATALOG=self.catalog, NOTES=self.root / "breaking-bad-alternate-universe.md"),
            patch.multiple(wiki_index, DATABASE=self.database, INDEX=self.build / "wiki-index.html"),
            patch.multiple(review, ROOT=self.root, OUTPUT=self.build / "review.html", USE_GITHUB_LINKS=False),
        ):
            import_wiki.import_archive(self.source, "selected-pages")
            ingest_catalog.main()
            wiki_index.build_index()
            digest = hashlib.sha256(self.source.read_bytes()).hexdigest()
            catalog_ids = ingest_catalog.catalog_episodes(digest)
            self.assertEqual(catalog_ids, {"bb-s01e01", "episode-page-2043"})
            self.assertIsNone(ingest_catalog.catalog_episodes("other snapshot"))
            continuity = review.build_continuity(catalog_ids).read_text(encoding="utf-8")
        self.assertIn('href="catalog.html#bb-s01e01"', continuity)
        self.assertNotIn('href="catalog.html#bb-s05e09"', continuity)
        directory = (self.build / "wiki-index.html").read_text(encoding="utf-8")
        self.assertIn("RJ Mitte as Walter White Jr.", directory)
        self.assertIn("Wiki revision 198990", directory)
        with contextlib.closing(sqlite3.connect(self.catalog)) as db:
            self.assertIsNotNone(db.execute("""
                SELECT 1 FROM links
                WHERE origin='bb-s01e01' AND target='wiki-file-3000' AND relation='References file'
            """).fetchone())
            self.assertIsNotNone(db.execute("""
                SELECT 1 FROM issues WHERE record_id='garage-final-scene'
                AND note='Review episode missing from this export: bb-s05e09'
            """).fetchone())
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_invalid_xml_leaves_existing_archive_intact(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.multiple(
            import_wiki, ROOT=self.root, LOCAL=self.local, DATABASE=self.database,
            REPORT=self.build / "wiki-coverage.md",
        ):
            import_wiki.import_archive(self.source, "selected-pages")
            archived = self.database.read_bytes()
            self.source.write_text(XML.removesuffix("</mediawiki>"), encoding="utf-8")
            with self.assertRaises(ElementTree.ParseError):
                import_wiki.import_archive(self.source, "bulk-snapshot")
            self.assertEqual(self.database.read_bytes(), archived)
            self.assertIn("selected-pages", (self.build / "wiki-coverage.md").read_text(encoding="utf-8"))
