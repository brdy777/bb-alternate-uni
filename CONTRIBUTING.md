# How to Write & Riff Here (60-Second Guide — No Git Needed!)

Welcome to the *Breaking Bad* Alternate Universe Writers' Room! Everything here is plain text backed by Git — **you never need a terminal or complicated Git commands to contribute.**

## Try the Pilot

**Pilot submissions are public.** The launcher sends submitted riffs, writer credits, comments,
revisions and decisions to GitHub automatically. Download an unfinished idea to keep it private.

On Windows, double-click **Open Writers Room.cmd** in the repository. It uses the Python and browser already on the machine. Keep the window open while writing. Press Ctrl+C in it to stop.

1. Choose a Pilot scene. Check the **Credit** name and fill in the type, short title and idea. Select **Submit riff**.
2. Open **Review queue** and choose a pitch to comment. Editors can request changes, accept, save for later, preserve an alternate or decline. A writer can revise and resubmit a returned pitch under the same name.
3. After acceptance, edit the wording and choose **Incorporate into Pilot**. Read the result in **Episode draft**. The original pitch stays in the review history.
4. Use **Refresh** to pick up another writer’s changes. Download unfinished pitches before closing the tab.

Local credits are self-reported. The launcher opens the editor view. Use **Writer view** to try the contributor experience.
Open the sync indicator to see recent activity. Use **Sync now** to retry and **Refresh** to load incoming riffs. See [how saving and hosting work](docs/WRITING.md#pilot-service).

The standalone HTML and GitHub Pages use **Review on GitHub**. Sign in there and select **Create** to post publicly.
GitHub Pages shows the new writing after its site build completes. Direct review runs in the local room.

## Pick the easiest way for you

### 1. Just want to drop a joke, recast, or brainstorm? (Zero file editing)
Open the **[Issues → New Issue](https://github.com/brdy777/bb-alternate-uni/issues/new/choose)** tab on GitHub and pick a form:
- **Pitch a Gag or Episode Riff**
- **Suggest a Recast or Character Riff**
- **Propose AU Lore or Canon Decision**
- **Drop Raw Writing Session Notes**

### 2. Want to edit an episode, casting board, or gag directly?
1. Browse to any Markdown file — for example, pick an episode in [`episodes/README.md`](episodes/README.md) or open [`lore/casting-board.md`](lore/casting-board.md).
2. Click the **✏️ Edit** pencil button in the top-right corner on GitHub.
3. Add your riff, rough beat, or scratchpad bullet (tag your name so everyone knows who pitched it!).
4. Click **Commit changes**! *(If you aren't a direct collaborator yet, GitHub automatically makes a Pull Request for you with one click.)*

### 3. Having a full riffing or co-writing session?
**Create one new file in [`sessions/`](sessions/README.md)** named `YYYY-MM-DD-short-topic.md` (copy [`sessions/_template.md`](sessions/_template.md) or use the **New Riff Session** composer in the Writers' Room Hub!).
Because every session gets its own file, multiple people can riff at the exact same time with **zero merge conflicts**.

### 4. Want a faster browser editor with side-by-side preview?
Press **`.`** (period) anywhere on the GitHub repo page to open `github.dev` right in your browser.

---

## Two Simple Room Rules

1. **Riff freely, commit fast:** During riffing, drop rough ideas directly into `sessions/`, episode scratchpads, or `lore/` without worrying about perfection. Never delete someone else's funny idea — add yours right next to it!
2. **Ping the room before locking canon:** If you change a file in `decisions/` to `status: locked` (or mark an episode `locked`), select **"Create a new branch and start a pull request"** in GitHub's Commit box so co-writers can give a quick 👍 before merging.

## Episode Stages Cheat Sheet

Update the `status:` line at the top of any episode file as it progresses:
- `template` — unstarted, including sheets with preliminary ideas
- `riffing` — brainstorming, still outside the writing count
- `outlined` — first counted stage, with an agreed outline
- `drafting` — Fountain script underway in `parody/scripts/`
- `locked` — agreed final draft!

[Repository sync and editorial guide](docs/WRITING.md)

For the full multi-user architecture and scaling plan, read [`docs/COLLABORATION-PLAN.md`](docs/COLLABORATION-PLAN.md).
