# Multi-User Collaboration Plan (Git-as-Backend, Zero Complexity)

This document answers one core question:

> **How can multiple people collaboratively riff, build lore, slot parody ideas into all 62 *Breaking Bad* episodes, make parody decisions, and write final scripts — using only Git as the backend, with zero complicated Git workflows and zero custom server software to maintain?**

---

## 1. Core Principle: Folder Structure Replaces Complex Git Workflows

Most Git pain for non-engineers comes from **multiple people editing the exact same giant file at the same time** (merge conflicts) and **complex branching rules** (Gitflow, rebasing, cherry-picking).

We eliminate both by structuring the repository so creative work naturally stays separated by **stage** and **unit**:

| Creative Stage | Folder | Why Conflicts Almost Never Happen |
| --- | --- | --- |
| **1. Backbone Template** | [`episodes/s01/`–`s05/`](../episodes/README.md) | **62 separate Markdown files** (one per episode). Writer A riffs on `S01E03` while Writer B riffs on `S05E09` — zero overlap. |
| **2. Raw Riffing & Sessions** | [`sessions/`](../sessions/README.md) | **Append-only** (one new file per session: `YYYY-MM-DD-topic.md`). Two people can riff at the exact same minute with **zero merge conflicts guaranteed**. |
| **3. Shared AU Lore & Gags** | [`lore/`](../lore/README.md) | Split cleanly by topic (`bible.md`, `casting-board.md`, `running-gags.md`, `world-rules.md`) so casting edits don't collide with gag arcs. |
| **4. Parody & Canon Decisions** | [`decisions/`](../decisions/README.md) | **One small file per major fork** (`001-walt-jr-dual-casting.md`, `002-garage-finale.md`, ...). Debates stay isolated, readable, and reversible. |
| **5. Draft & Final Scripts** | [`parody/scripts/`](../parody/README.md) | **One plain-text `.fountain` file per scene or episode draft.** Clean line-by-line diffs; readable in any text editor or browser. |

---

## 2. The Creative Pipeline (From Wild Riff to Final Draft)

Writers shouldn't have to lock canon before they've explored 20 weird ideas. Every piece of material moves smoothly through five lightweight stages:

```mermaid
flowchart LR
    A["1. Backbone Template<br/>(62 BB episodes in episodes/)"] --> B["2. Riffing & Sessions<br/>(wild ideas in sessions/ & scratchpads)"]
    B --> C["3. Lore & Running Gags<br/>(shared rules & cast in lore/)"]
    C --> D["4. Decisions<br/>(riffing → proposed → locked / alternate)"]
    D --> E["5. Outlines & Gap-Filling<br/>(fill Act I–IV + close gap checkboxes)"]
    E --> F["6. Final Draft Scripts<br/>(Fountain scripts in parody/scripts/)"]
```

- **Nothing is locked prematurely:** Competing casts (e.g., Verne Troyer vs. Dr. Phil vs. Howie Mandel as Hank) and competing endings (Garage Finale vs. Full 62-Episode Cut) live side-by-side cleanly while the room riffs.
- **Funny rejected ideas never die:** When the room locks a choice in `decisions/`, losing variants are marked `alternate` instead of deleted — keeping them ready for bonus scenes or alternate cuts.
- **Filling in the gaps is visible:** Every episode starts with `status: template` and explicit `- [ ]` gap checkboxes. The static **Writers' Room Hub** shows at a glance reference coverage, preliminary ideas and writing progress separately. Only outlined, drafting and locked episodes count as started. See [the current workflow](WRITING.md).

---

## 3. Four Zero-Friction Ways Any Collaborator Can Contribute

Pick whichever interface fits each writer's comfort level — **all four read and write the exact same Git repository**, with zero custom backend servers:

### Option A: Zero-File-Editing Web Forms (Easiest — 15 seconds)
For friends who just want to pitch a joke, suggest a recast, or paste raw brainstorm notes without ever touching a file:
- Go to the repository's **Issues → New Issue** tab on GitHub.
- Pick one of the four pre-built forms in `.github/ISSUE_TEMPLATE/`:
  - **Pitch a Gag or Episode Riff**
  - **Suggest a Recast or Character Riff**
  - **Propose AU Lore or Canon Decision**
  - **Drop Raw Writing Session Notes**
- Fill in 3 boxes and click **Submit**. Co-writers can react/comment right on the Issue, and keepers get slotted into `episodes/` or `lore/`.

### Option B: Live Writers' Room Hub + One-Click GitHub Save (Visual Browser Space)
The repository automatically builds a static single-page **Writers' Room Hub** (`build/index.html`) via GitHub Actions and publishes it to **GitHub Pages** on every push to `main`:
- Browse all 62 episodes, filter by season/stage/character, inspect the casting board, read running gags, and read formatted Fountain scripts.
- Click **`✏️ Edit Episode on GitHub`** on any episode, lore page, decision, or script to jump directly into GitHub's plain-text web editor.
- Use the built-in **`+ Quick Riff`**, **New Riff Session**, or **Propose a Decision** composers right inside the static site — clicking **"Open Pre-filled in GitHub to Save"** uses GitHub's native `/new/main/...?filename=...&value=...` URL to open a pre-filled Markdown file in GitHub ready to click **Commit changes**. **Zero backend, zero login server, zero database.**

### Option C: Full Browser Editor With Preview (`github.dev`)
For longer writing sessions without installing anything locally:
- Open the GitHub repository page in any browser and press **`.`** (period) on your keyboard (or visit `https://github.dev/brdy777/bb-alternate-uni`).
- Edit multiple episodes, side-by-side Markdown preview, search across all 62 episodes, and commit with one button in the Source Control sidebar.

### Option D: Desktop Writing Apps & Optional Zero-Backend CMS (Power & Non-Tech Writers)
- **Obsidian (visual wiki / writers' room app):** Clone the repo once with **GitHub Desktop** (2 buttons: *Fetch* and *Commit + Push*), then open the folder as an Obsidian Vault. Every relative Markdown link between episodes, decisions, and lore turns into a clickable interactive wiki and visual story graph!
- **Optional Zero-Server CMS (Phase 2 — only if the group wants a Notion-like UI):** Tools like **Pages CMS** (`pagescms.org`) or **Sveltia CMS** require **zero servers** and connect directly to GitHub via OAuth using a single small YAML config file (`.pages.yml`). If future writers find even GitHub's web editor intimidating, adding `.pages.yml` gives them a form-based Notion/Google-Docs-style UI backed 100% by this exact Git repo.

---

## 4. Simple Two-Rule Git Workflow (No Gitflow, No Rebasing!)

Keep the Git rules so short they fit on an index card:

1. **Riffing, Sessions, Scratchpads & Casting Pitches → Direct to `main` (Fast & Joyful)**
   - Core collaborators edit directly on `main` via GitHub's web editor (or commit & push in GitHub Desktop).
   - Guest / non-collaborator contributors simply click GitHub's **✏️ Edit** button — GitHub automatically creates a fork and Pull Request for them behind the scenes with zero Git commands!
   - Why this works: New `sessions/` files never conflict, and episode edits are tiny Markdown bullets. If two people ever happen to edit the same episode at the exact same moment, GitHub shows a clear visual conflict prompt or lets one person drop their lines into a new `sessions/` file instead.

2. **Locking Canon & Major Structural Forks → Quick "Canon Check" Pull Request**
   - When changing a `decisions/*.md` file to `status: locked`, marking an episode `status: locked`, or making a show-wide structural call (like locking the `S05E09` Garage Finale):
   - In GitHub's Commit box, select **"Create a new branch for this commit and start a pull request"** (one radio button in the browser!).
   - Co-writers drop a 👍 or comment, the automated workflow validates every file cleanly, and anyone clicks **Merge pull request**.

> **Zero forbidden commands to teach:** Nobody ever needs `git rebase`, `git cherry-pick`, `git stash`, or multi-branch release trees.

---

## 5. Automated Validation & Live Publishing (Already Wired Up)

[`.github/workflows/writers-room.yml`](../.github/workflows/writers-room.yml) runs automatically on every push and Pull Request:

1. **Gentle Guardrail Check:** Runs `python tools/review.py`, verifying that all 62 episodes, decisions, scripts, and reviews parse cleanly with valid stages (`template`, `riffing`, `outlined`, `drafting`, `locked`) and valid links.
2. **Auto-Published Live Site:** On every push to `main`, builds the fresh Writers' Room Hub (`index.html`, `review.html`, `continuity.html`) and deploys it to **GitHub Pages**.

### One-Time 10-Second Setup on GitHub (To Turn On the Live Site)
1. Open repository **Settings → Pages** on GitHub.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push any commit (or click **Run workflow** under the **Actions** tab) — the shared Writers' Room website goes live automatically at `https://<owner>.github.io/bb-alternate-uni/`!

---

## 6. Phased Growth Roadmap (Only Add Complexity When Needed)

| Phase | Trigger | What We Use |
| --- | --- | --- |
| **Phase 1 (Live Now)** | 2–10 writers riffing on episodes, casting, lore, and decisions | GitHub Web Edit + Issue Forms + Auto-deployed Static Writers' Room Hub (`build/index.html`) + conflict-free folder structure |
| **Phase 2 (Optional)** | Non-technical friends want a friendlier visual editor or live issue-to-file automation | Add Obsidian vault guide / optional `.pages.yml` for Pages CMS (zero backend) + optional GitHub Action that turns labeled `[Riff]` Issues into `sessions/` files automatically |
| **Phase 3 (Final Draft Stage)** | Episodes reach `drafting` and `locked` across full seasons | Add a lightweight Python exporter (`tools/compile_season.py`) that compiles all locked `.fountain` scripts into full-season screenplay bundles and a canon Show Bible PDF/HTML |
