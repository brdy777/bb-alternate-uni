# Working together

[brdy777/bb-alternate-uni on main](https://github.com/brdy777/bb-alternate-uni/tree/main) is the shared version.
The parent repository is historical. GitHub links target the shared repository. The Windows launcher automatically publishes Pilot actions on main.

## Sync a checkout

Check `git status -sb` and `git remote -v` first. Confirm that origin points to the shared repository.
Save unfinished work on a branch before switching. For a clean main branch use the following commands.

```sh
git switch main
git pull --ff-only origin main
git switch -c codex/your-topic
```

If main has diverged, retain the local tip on a branch and compare `git log --left-right --oneline origin/main...HEAD` after fetching.
Bring unique changes into a review branch. Avoid force pushes. For a separate checkout, fetch its branch by path
and inspect its history and diff before merging related history or selecting individual changes.
Keep wiki/local, media/local, private conversations and credentials out of public submissions.

After editing, run the checks below. Commit the reviewed files and push the branch with `git push -u origin HEAD`.
Open a pull request against `brdy777/bb-alternate-uni` on main. After merge, fast-forward main in each checkout.

## Review Pilot ideas

The Pilot guide divides the story into 41 writing scenes from teaser through final bedroom exchange.
The divisions are editorial. Continuous action may have several turning points and a montage can share one entry.
The locally archived Breaking Bad Wiki [Pilot recap](https://breakingbad.fandom.com/wiki/Special:PermanentLink/198990)
and [Pilot transcript](https://breakingbad.fandom.com/wiki/Special:PermanentLink/196965) by wiki contributors
supply the events. Act boundaries follow the transcript, including the cut to the car wash at the end of Act I.
Each line number is a one-based locator in the archived transcript wikitext (pages.wikitext.splitlines()).
Two scenes may begin on the same line; those scenes share their archived transcript range through the next distinct line anchor. The summaries and continuity notes are original editorial writing.
The guide builds without the wiki database. Keep the raw transcript local.
To enable offline reading with the January snapshot installed, run `python tools/pilot_transcript.py`,
then `python tools/review.py`. Open `build/index.html` directly from disk. The generated
`wiki/local/pilot-transcript.html` stays outside the public build. Its highlighted line marks
the scene entry point and may include the preceding transition.
Use #episode/bb-s01e01/pilot-breakfast to share a specific scene. Only the Pilot uses this prototype.
The linked session and screenplay remain the original sources. New GitHub pitches stay in Issues until an editor
records them. Discuss changes there, preserve alternatives and cite the writer and issue when incorporating work.

1. Keep scene IDs stable in `original/scenes/<episode-id>.json` even when the order changes.
2. Assign a unique ID to each idea in `contributions/*.json`. Reference a scene ID and a repository source file.
   For a new issue, record the author, issue link and original pitch in a session file and use that file as the source.
3. Choose `proposed`, `discussing`, `changes-requested`, `saved`, `declined`, `alternate`, `accepted` or `incorporated`.
   Acceptance records a decision. Set incorporated only when the episode sheet or script actually includes the work.
4. Update the episode's frontmatter status and visible Stage line together. Preliminary ideas, sessions and proposed
   riffs do not advance writing. Keep `ideas: preliminary` to identify sheets with imported ideas.
   The first counted stage is `outlined`, followed by `drafting` and `locked`.
5. Refresh the Markdown board after stage changes with `python tools/generate_episodes.py --index-only`.
   The full generator's `--force` option overwrites sheets. Never use it for a progress refresh.

## Check the work

```sh
python -m unittest discover -s tests -v
node --test tests/*.test.js tests/*.test.mjs
python tools/review.py
```

Open `build/index.html` to review the local site. GitHub Pages builds from main without the local archives.

## Hosted Pilot

[Write in the room](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episode/bb-s01e01/pilot-breakfast). The Worker serves the Pages build with hosted controls. Public submissions and review actions are recorded in D1. Display names are self-reported credits. Only a reviewer can comment, revise, decide or incorporate. The browser keeps the code in memory until lock or reload.

The Worker source and schema are mirrored under `tools/live`. On rotation, generate a high-entropy random code, store its lowercase SHA-256 hex digest in the hosted secret `PILOT_REVIEW_HASH`, and redeploy. Give the original code only to reviewers. Never put it in Git or public writing.

The **Import live Pilot writing** workflow replays the ordered public feed on main and dispatches the Pages build after changes. Scheduled runs can be delayed. A manual workflow run can catch up. The Pages build and hosted Worker are separate deployments; publishing Pages does not deploy Worker code. Preserve the live sequence numbers in history.

### Pilot archive and activity

The live reader uses the hosted /library and /portraits endpoints. A local archive maintainer can rebuild the versioned package with `python tools/review.py` followed by `python tools/pack_pilot.py` in the archive checkout. Review the inventory in `original/reference-index.json`, the revision checks, portrait credits and mismatch flags before deploying the hosted Worker. No raw dumps belong in the public repository. The hosted build joins worker/library.js, worker/board.js, worker/editorial.js, worker/discussion.js and worker/index.js in that order. Keep discussion.js and index.js in sync with tools/live/discussion.mjs and tools/live/worker.mjs, and preserve the applied SQL migrations.

Discussion history lives in a separate ordered D1 table. The importer validates public events and copies them to `contributions/discussion/events.json`. Cast updates are an overlay on the original roster. Display names are credits. A random device key and one-time five-minute pairing code control review receipts. Never include browser keys, pairing values, IP addresses or review receipts in exported events. Keep D1 and device bindings intact when redeploying.

The dashboard checks for new activity every 30 seconds while visible, with a manual refresh. Repeating a save with the same request identifier returns its existing record. A new edit on a stale thread requires review before retrying.

## Pilot service

The Windows launcher runs `python tools/review.py` and `python tools/pilot_room.py --sync` from the repo.
The service listens on 127.0.0.1 port 8765. Use `--port 8766` to choose a different port or `--no-browser`
to open the printed links manually. Keep the private editor link to yourself. It expires on restart.
Use the writer link in another tab for a second local participant. A credit name identifies a writer on this trusted machine.
The checkout needs Git author identity and permission to push via its existing Git credentials.
Keep both launcher links private. The writer link allows public submissions. No credential belongs in the web page.

### Automatic Pilot sync

Each successful action creates a scoped commit. Only the two managed paths below are eligible.
Use the status button to view the last check and recent activity. **Synced** means GitHub main has
the room commits as of that check. The Pages workflow builds separately. Unsubmitted form text stays in the tab.

The room fetches on startup, after saves and about once a minute while running. Clean checkouts advance by
fast-forward. Refresh to see incoming pitches. Restart the room after changes to tools or the scene guide.
**Sync now** requests an immediate check. Offline commits remain on local main with their IDs in
`.git/pilot-sync.json`. Retry happens automatically while open and on next launch. Keep the queue with that checkout.

**Review needed** stops automatic publishing. Check `git status -sb` and `git log --left-right --oneline origin/main...HEAD`.
Resolve any unrelated local commits, overlapping edits or divergent history separately, preserving both tips.
For a Git access error restore push access and retry. Never force-push. Check the two files if validation or a commit fails.
The service refuses to pick up pre-existing uncommitted Pilot changes. Stop before switching branches or editing externally.
Use one running service per checkout. For an intentionally local-only session run `python tools/pilot_room.py`
without `--sync`. Those edits require manual review and a commit before resuming sync.

The service updates `contributions/pilot.json` for each submission and review. A new riff contains its own
source text, credit and history. The three older riffs keep their existing source links.
Incorporation requires acceptance, saves the final wording separately and appends a credited block in
`episodes/s01/s01e01-pilot.md` under Reviewed scene draft. The room displays incorporated beats in scene order.
Writing stage remains an explicit editorial choice. Refresh before acting on another person's work.
If a save conflicts, refresh and compare before retrying. A rejected save keeps the form in the current tab.

Review both files together if recovery is needed.
Each file is replaced independently. A failed second write attempts to restore the sheet. After an interrupted
write compare the sheet's pilot-riff markers with incorporated records before continuing.

### Preparing a shared instance

Use one process with a persistent writable checkout and a protected HTTPS reverse proxy on the same host.
Preserve the public Host, Origin and Authorization headers. Restrict access to the entire site at the proxy,
including static pages that can contain previously built writing. Limit request rates and sizes there.
Build from a clean checkout without private local wiki assets. Never proxy the local editor mode.
Set both server environment variables through the hosting provider's secret store.

- `ROOM_ORIGIN` holds the public HTTPS origin with no trailing slash or path.
- `ROOM_MEMBERS` is a JSON object mapping individual opaque codes to `["credit name", "writer"]`
  or `["credit name", "editor"]`. Choose unique names and generate each code with
  `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Distribute privately.
  Change the mapping and restart to revoke a code. Access codes stay in session storage until sign-out or tab closure.

Start `python tools/pilot_room.py --no-browser` after building. The API uses the configured identity and role.
This prototype assumes a single writer process, local filesystem and manual Git sync. Back up the checkout before
redeployment. No shared service is provisioned by the launcher.

### Pilot editorial board

The public discussion import also carries proposals, decisions, version snapshots and session links. Markdown provides the baseline. The latest published, accepted or restored snapshot controls each live entry. The original files and decisions stay intact. A declined suggestion never changes the published record. Archiving hides the entry from active placement lists.

Session passages use a digest of their source path and text. Keep original sessions intact when adding outcomes. Rebuild with `python tools/review.py` and `python tools/board.py` after changes to the underlying roster, scenes, sessions or decisions. The latter generates the hosted validation catalog in worker/board.js. Include worker/editorial.js from tools/live/editorial.mjs before discussion.js in the hosted build. Deploy matching validator and catalog changes together. No new database tables are needed.
