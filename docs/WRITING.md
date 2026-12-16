# Working together

[brdy777/bb-alternate-uni on main](https://github.com/brdy777/bb-alternate-uni/tree/main) is the shared version.
The parent repository is historical. All site submissions target the shared repository.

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
Two scenes may begin on the same line. The summaries and continuity notes are original editorial writing.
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
node --test tests/session.test.js
python tools/review.py
```

Open `build/index.html` to review the local site. GitHub Pages builds from main without the local archives.
