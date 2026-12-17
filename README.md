# Breaking Bad Alternate Universe · Writers' Room

A collaborative, **Git-backed writers' room user space** for building the *Breaking Bad* Alternate Universe parody — starting from a complete 62-episode *Breaking Bad* backbone template, riffing wild recasts, running gags, and AU lore, filling every gap, and locking final Fountain scripts.

**Write as a guest.** Submit Pilot riffs with a display name. Reviewers use a private room code to accept and incorporate writing. No account or installation is required.

---

[Open the Pilot workspace](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episode/bb-s01e01/pilot-breakfast) · [How to contribute](CONTRIBUTING.md) · [Sync and review](docs/WRITING.md)

## Jump Right In (Quick Actions)

- 🎬 **[Browse all 62 Breaking Bad Episode Templates (`episodes/`)](episodes/README.md)** — Pick any episode (`S01E01`–`S05E16`) and click **✏️ Edit** to slot in parody beats or scratchpad riffs!
- 🎭 **[Edit the Master Casting Board (`lore/casting-board.md`)](lore/casting-board.md)** — All 37+ recasted characters (Ged, Bradymac, AI, + room for your picks).
- 😂 **[Track Running Gags & Props (`lore/running-gags.md`)](lore/running-gags.md)** — Walt Jr. Cavill/Momoa swap, Verne Troyer garage finale, Kuby's fake magic wand, Seagal's mumbling Gomez, Nicolas Cage's Hector bell, and more.
- 📓 **[Start a New Riffing Session (`sessions/`)](sessions/README.md)** — One new file per brainstorm = zero merge conflicts! ([Create a new session file directly on GitHub](https://github.com/brdy777/bb-alternate-uni/new/main/sessions?filename=2026-12-16-new-riff-session.md))
- ⚖️ **[Vote on Open Parody Decisions (`decisions/`)](decisions/README.md)** — Track major canon choices (`riffing` → `proposed` → `locked` or `alternate`).
- 📝 **[Read & Write Fountain Scripts (`parody/`)](parody/README.md)** — Draft scenes right alongside the original *Breaking Bad* beats.
- 💡 **[Pitch Without Touching Files (GitHub Forms)](https://github.com/brdy777/bb-alternate-uni/issues/new/choose)** — Submit a gag, recast, lore idea, or raw session log via a 3-box web form!

---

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

## Interactive Writers' Room Hub (Static Site — Local & GitHub Pages)

The repo includes a zero-backend static web hub (`build/index.html`) with a 62-episode progress board, character-filtered episode browser, casting room, gag tracker, Fountain script reader, and built-in **New Riff Session / Decision composers** that open pre-filled directly on GitHub!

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

### Auto-Published Live Site (GitHub Pages)

[`.github/workflows/writers-room.yml`](.github/workflows/writers-room.yml) validates every PR and automatically publishes the live Writers' Room Hub to GitHub Pages whenever anyone commits to `main`. To activate it once on GitHub: open **Settings → Pages → Source: GitHub Actions**.

---

## Optional: Offline Breaking Bad Wiki Reference

The Writers' Room builds cleanly from committed files alone. If you also want the deep offline wiki cast/beat search (`build/wiki-index.html` and `build/catalog.html`), place an English [Breaking Bad Wiki XML export](https://breakingbad.fandom.com/wiki/Special:Export) or the [January 23, 2026 Internet Archive snapshot](https://archive.org/details/wiki-breakingbad.fandom.com-20260123) inside the gitignored `wiki/local/` folder:

```powershell
python tools/import_wiki.py wiki/local/breakingbad.fandom.com-20260123-history.xml --scope bulk-snapshot
python tools/ingest_catalog.py
python tools/review.py
```

Git ignores `wiki/local/`, `media/local/`, and `build/`.
