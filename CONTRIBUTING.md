# How to Write & Riff Here (60-Second Guide — No Git Needed!)

Welcome to the *Breaking Bad* Alternate Universe Writers' Room! Everything here is plain text backed by Git — **you never need a terminal or complicated Git commands to contribute.**

## Write in the Pilot

[Open the live room at breakfast](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episode/bb-s01e01/pilot-breakfast). Anyone can read and submit from a browser without an account or installation.

1. Choose a scene and enter a display name, type, short title and idea. Select **Submit riff**. Your credit and writing will be public, including on GitHub. Download a draft to keep an unfinished idea private.
2. Reviewers enter their display name, open **Reviewer access**, enter the private room code and select **Unlock review**. A display name alone cannot unlock decisions.
3. Open **Review queue**, choose a pitch and expand **Review & discussion**. Comment, request changes or select **Accept**. After acceptance, edit the final wording and choose **Incorporate into Pilot**.
4. Read the result in **Episode draft**. Select **Lock review** when finished. Reloading also locks review.

Use **Refresh** for other writers’ changes. The room saves immediately. GitHub imports queued changes on a schedule, and the public Pages copy updates after its build. The [optional Windows launcher](docs/WRITING.md#pilot-service) still works for local editing.

## Read, discuss and catch up

- Open a scene and expand **Transcript** or **Archived recap**. [Compare the Pilot](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#scripts/pilot) to read the original dialogue and reviewed writing together. All 41 scenes load from the room.
- Select **Scene notes**, **Notes**, or the plus beside a passage. Enter a public display name and choose **Comment** or **Propose a change**. If someone posts first, review the new activity and retry with your draft.
- In **Casting**, expand a name to see original credits, appearances and individual picks. **Notes & change history** opens the discussion. Reviewers can choose **Change cast picks** and supply the private code, revised choices and reason. Prior choices stay in the thread.
- On the [dashboard](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/), select an update to open its thread. **Go to source** opens the relevant record. Only **Mark reviewed** clears an unread item. Use **All activity** to revisit it.
- **Pair device** shares your inbox across browsers. Generate a code on the original browser and enter it on the other within five minutes. It works once and replaces the second browser’s inbox. Keep it private. It grants no reviewer access. Clearing browser storage without pairing loses access to that browser’s read history.

## Manage gags and lore

[Open the silent actor swap](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#gags/gags/gag:walt-jr-swap) or choose **Gags & Lore**. Expand an entry to see its source, placements and discussion. Search a title, character, scene or session. Use **Needs review** for pending proposals.

1. Select **Manage**, or **Place here** from a Pilot scene. Add an episode, act or before/in/after scene placement. Use the existing placement selector to move it. **Remove** detaches only that placement. Keep multiple placements for setups and payoffs.
2. Choose the originating session and passage when known. Leave **Source unlinked** for new material with no documented session.
3. Enter a public credit and reason. **Submit proposal** leaves the active version intact. Reviewers use the private code to publish directly, or review, amend and accept or decline a proposal. A placement does not rewrite the episode script.
4. **Archive entry** hides it from active lists and scenes. Use **Archived & declined** to restore it. **Version history** lets reviewers reapply earlier wording and placements.

From **Sessions**, expand **Derived from this session** for linked work, or **Use a passage** to start a new entry or attach an existing outcome. Selecting a passage opens the original session with the quoted source. A link identifies the originating idea, not authorship of every later rewrite.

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
