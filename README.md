# Breaking Bad Alternate Universe · Writers' Room

## [Open the live Writers' Room](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/)

Build the *Breaking Bad* Alternate Universe parody together. Browse all 62 episode outlines and try the full writing workflow in the Pilot.

**Guests only need a display name** to submit a riff or propose a change. Reviewers use the private room code to approve changes and incorporate riffs. No account, installation or file upload is required.

[Start at the Pilot breakfast scene](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episode/bb-s01e01/pilot-breakfast) · [How to contribute](CONTRIBUTING.md) · [Sync and review](docs/WRITING.md)

## Inside the room

- [Episodes](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episodes) — Pick a scene in the Pilot to read the original beat and pitch a riff.
- [Casting](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#casting) — Browse characters and proposed recasts.
- [Gags & Lore](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#gags/gags) — Propose edits, place a gag in a Pilot scene and trace it back to its source.
- [Sessions](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#sessions) — Read the original notes and see what came out of each session.
- [Decisions](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#decisions) — Check which ideas are still open and which are settled.
- [Scripts](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#scripts) — Read and compare drafts.

Contributors who prefer GitHub can use the [issue forms](https://github.com/brdy777/bb-alternate-uni/issues/new/choose) or browse the repository below.

## How the Writing Process Works

```
1. Breaking Bad Template (62 episodes)  →  episodes/s01/ … episodes/s05/
2. Raw Riffing & Brainstorm Sessions    →  sessions/YYYY-MM-DD-topic.md
3. Shared AU Lore, Casting & Gags       →  lore/
4. Parody & Canon Decisions             →  decisions/
5. Gap-Filling & Final Fountain Scripts →  parody/scripts/
```

- **Start messy:** Drop unfiltered jokes in [`sessions/`](sessions/README.md) or any episode's **Writers' Scratchpad** — nothing is locked early!
- **Slot into the template:** Every episode sheet shows the original *Breaking Bad* screen order, who knows what, continuity guardrails, connected earlier/later episodes, and **which recast characters appear in that episode**.
- **Never lose a funny variant:** When the room locks a canon pick in [`decisions/`](decisions/README.md), competing actors or endings stay preserved as `alternate` cuts.
- **New here?** Read the 60-second [**CONTRIBUTING.md**](CONTRIBUTING.md) guide, the [**Master Plan**](docs/PLAN.md), and the [**Multi-User Collaboration Plan**](docs/COLLABORATION-PLAN.md).

---

## Repository Map

| Path | What lives here |
| --- | --- |
| [`episodes/`](episodes/README.md) | All 62 *Breaking Bad* episode templates (`S01E01`–`S05E16`) ready for Act-by-Act riffing & gap-filling |
| [`sessions/`](sessions/README.md) | Append-only riffing & writing session logs (one new file per session so collaborators never clash) |
| [`lore/`](lore/README.md) | Show Bible (`bible.md`), Master Casting Board (`casting-board.md`), Running Gags (`running-gags.md`), and World Rules (`world-rules.md`) |
| [`decisions/`](decisions/README.md) | Plain-Markdown canon decisions (`riffing` → `proposed` → `locked` / `alternate`) |
| [`parody/`](parody/README.md) | Fountain screenplay drafts (`scripts/`) and side-by-side scene review records (`reviews/`) |
| [`breaking-bad-alternate-universe.md`](breaking-bad-alternate-universe.md) | Original genesis notes from Ged & Bradymac's first casting brainstorm |
| [`docs/`](docs/PLAN.md) | [Repository Plan](docs/PLAN.md) and [Multi-User Collaboration Plan](docs/COLLABORATION-PLAN.md) |
| [`original/`](original/continuity.json) | Source canon backbone (`continuity.json` for all 62 episodes + `lineage.json`) |
| [`tools/`](tools/review.py) | Zero-dependency Python builder for the static Writers' Room Hub & optional offline wiki tools |

---

## Optional tools for maintainers

The [publishing workflow](.github/workflows/writers-room.yml) validates pull requests and publishes the interface after changes to `main`. The [live Writers' Room](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/) connects that interface to shared submissions, reviews and discussion. A local build previews the interface only.

### Organize session notes

Raw chat logs, plain text, JSON, local HTML, or public HTTP(S) planning pages can
be synthesized into a repository session file. Use the **Preview organized notes**
button in the hub, or run the zero-dependency CLI:

```powershell
python tools/synthesize_session.py path\to\chat.txt --write
Get-Content path\to\raw-notes.txt -Raw | python tools/synthesize_session.py -
python tools/synthesize_session.py https://example.com/planning-notes --topic "Imported Planning Session" --write
```

The synthesizer detects episode codes and writer names, normalizes rough notes, and
creates a complete `sessions/YYYY-MM-DD-short-topic.md` file.

Repeated --write imports receive numbered filenames. Explicit --output paths must be new.
Review the original input included in each draft for private information before publishing.
Formatting suggests metadata. Writers select the actual takeaways.

### Build & Open Locally

From the repository root (Python 3.10+, standard library only):

```powershell
python tools/review.py
Start-Process .\build\index.html
```

This validates all 62 episode templates, decisions, reviews, and scripts, and builds:
- `build/index.html` — Full **Writers' Room Hub**
- `build/review.html` — Side-by-side scene reviews
- `build/continuity.html` — 62-episode continuity map

---

## Optional: Offline Breaking Bad Wiki Reference

The Writers' Room builds cleanly from committed files alone. If you also want the deep offline wiki cast/beat search (`build/wiki-index.html` and `build/catalog.html`), place an English [Breaking Bad Wiki XML export](https://breakingbad.fandom.com/wiki/Special:Export) or the [January 23, 2026 Internet Archive snapshot](https://archive.org/details/wiki-breakingbad.fandom.com-20260123) inside the gitignored `wiki/local/` folder:

```powershell
python tools/import_wiki.py wiki/local/breakingbad.fandom.com-20260123-history.xml --scope bulk-snapshot
python tools/ingest_catalog.py
python tools/review.py
```

The optional `build/wiki-media.csv` inventory can enrich the catalog with archive media metadata; the catalog also builds from XML alone. Re-run the importer and catalog builder after replacing the local export. Stale catalog references are hidden until they match the imported snapshot.

Git ignores `wiki/local/`, `media/local/`, and `build/`.
