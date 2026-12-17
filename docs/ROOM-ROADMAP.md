# Writers’ Room work plan

Use the Pilot as the release test. Start with [Birthday breakfast](https://bb-alternate-uni-room.mikale-3406.chatgpt.site/#episode/bb-s01e01/pilot-breakfast). Keep guests account-free, require the private code for editorial decisions, and preserve existing writing and history on main. Never include the code in a link, public feed or commit.

## Delivered in this pass

- [x] Recheck pending saves against GitHub while a tab stays open. Confirm the submitted text, review event and incorporated beat. Leave drafts intact on slow or unsuccessful checks.
- [x] Submit, accept and incorporate **One for the fridge** as Codex. The [import](https://github.com/brdy777/bb-alternate-uni/commit/a1543e5f4f69ec0e088714f709b13827f231ba5c) records the three events and one credited beat.
- [x] Keep one Dashboard link and one global Quick Riff. Use the full workspace, retain the progress grid and move Open the Pilot into its heading. Make both histories foldable with aligned statuses and direct links. Keep Decisions intact.
- [x] Separate session rows, collapse notes on entry and link explicit riff sources back to scenes. Preserve existing full lists.
- [x] Repair hosted Fountain review links. Compare the 41 Pilot summaries with the reviewed draft and automatically load the archived dialogue in the hosted reader. Support casting searches by original performer, provisional choices and three image slots.

## 1. Shared source reader and cast library · Pilot delivered

The build on GitHub does not have the ignored SQLite database, image archives or local transcript. A relative link cannot make those files available to remote guests. The episode reader should work even when Fandom is unavailable.

- [x] Generate an inventory keyed by episode, source type, revision and scene line range. Match titles against all 62 episode records. The local database has 62 substantial subtitle pages, but its transcript pages include shorts and other shows. Distinguish screenplay, transcript, subtitles and recap. Never label subtitles as a screenplay.
- [x] Generate a versioned, sanitized reading package per episode from the indexed archive. Start with Pilot recap 198990 and transcript 196965. Preserve source credits and optional permanent links. Keep raw dumps outside the public build. Record distribution status for each text and image, and publish approved packages on the hosted service. Keep summary fallback for absent packages.
- [x] Use the same reader for Episode and Scripts. Auto-load available dialogue at the current scene, preserve scroll position and unsent writing, show the reviewed version beside it, and stack panes on narrow screens.
- [x] Build a character record with stable ID, original actors, episode appearances, proposed performers, contributors, character notes, changes and linked decisions. Derive episode panels from that record. Preserve multiple choices and history when a pick changes.
- [x] Match images to the archive manifest by name and digest. Inspect mismatches separately. Nine portraits from the mismatch archive were visually inspected, recorded with content hashes and deployed for the Pilot. Alternate portraits and future art remain unassigned. Keep original stills, alternate actor photos and future concept art separate. Store approved assets once with attribution and per-character links. Do not generate images in this phase.

**Release check** a fresh browser opens the breakfast reference at the correct line without local setup, switches to the adjacent scene and returns without losing a draft. A replacement cast pick must update all appearances without deleting the old suggestion.

## 2. Shared notes and dashboard inbox · Pilot delivered

- [x] Assign stable targets to episodes, acts, scenes, riffs, cast picks, gags, lore paragraphs, sessions, decisions and script sections. Link selections by target ID and quoted context so a text edit cannot silently move a note.
- [x] Store a thread and an ordered activity record per update. Show author credit, time, source and before/after text. Reuse the existing room queue pattern with separate, validated event types and an allowlist of files. Keep reviewer decisions protected. Guest notes can propose edits without changing published content.
- [x] Give each guest browser an opaque random identity separate from the public display name. Keep read receipts private and out of Git. Provide an optional pairing code for a second device. Explain the loss of unpaired history if site data is cleared.
- [x] Add a compact “Needs review” list with filters and jump links. Keep each update unread until that reader explicitly marks it reviewed. Opening the dashboard or someone else reviewing a change must never clear it. Show newer changes during editing and require reconciliation before overwriting a changed record.

**Release check** two guests using the same name have independent inboxes. A second change stays unread after the first is acknowledged. Refresh, an offline retry and an importer replay preserve one record per action.

## 3. Gags, lore and session provenance · Pilot delivered

- [x] Replace large cards with searchable rows. Expand a row to see its premise, characters, gaps, alternatives, source, discussion and placements. Add a direct Manage link on every gag and lore entry.
- [x] Let guests propose edits or placement, and let reviewers amend, accept, decline, archive, restore or move a record. Keep prior versions. Support episode, act, exact scene and before/after placement. Show links back from the scene.
- [x] Record the originating session and passage when deriving a riff, casting choice, gag, decision or script beat. Show a list of outcomes and current status under the collapsed session. Mark missing provenance explicitly and allow a reviewer to attach it later.

**Pass when** a reviewer can move a breakfast gag to an adjacent scene, reverse it and trace both actions to a session. Archived items disappear from active lists while their history stays available.

## 4. Rollout checks

- [ ] Compare the separate dev checkout’s unfinished private-room implementation before integrating any of it. Preserve its files and existing branch history.
- [ ] Test keyboard navigation, long titles, multiple authors and blocked external sources at phone, laptop and wide desktop widths. Test two simultaneous writers, wrong and expired codes, GitHub outages and duplicate deliveries.
- [ ] Check the live queue, commit on main, generated Pages view and hosted view independently. Scheduled imports can be delayed. Show the last confirmed stage and time. Expand to the next episode only after the Pilot checks pass.

## 5. Reliability review · ready for deployment verification

This pass strengthens the existing Pilot and private-room implementations without advancing the creative outline or changing canon. The public guest room and invite-only Worker remain separate deployments.

- Reject conflicting saves without overwriting another writer's work; acknowledge the event actually recorded and retain unsubmitted drafts on refresh or failed requests.
- Preserve historical event identities during replay, treat exact retries as acknowledgments, validate batches before replacing files, and stop private Git synchronization when the target repository is public or cannot be verified.
- Validate the generated browser script and Worker asset bundle in CI, exercise all regression tests, and isolate pull-request validation from deployment jobs.
- Keep archived source ranges, session metadata and optional offline catalog references consistent with their source revisions.

These checks are local or mocked until the deployed services are exercised. Before release:

- [ ] Run the updated public Worker against its existing D1 database; verify activity retries, duplicate deliveries, queue imports, and reviewer access.
- [ ] Run the private Worker against a test D1 database and a private repository; verify OAuth, membership revocation, two simultaneous writers, an offline retry, and GitHub sync acknowledgments.
- [ ] Open the generated and deployed room at narrow and wide screen sizes; use keyboard-only navigation and check that an unsubmitted draft survives a refresh.
- [ ] Rebuild optional archived dialogue and catalog files with the licensed local source archive, and verify the revised scene ranges.

Do not enable private event export on the public repository, change repository visibility, or deploy a Worker as a side effect of reviewing this branch.
