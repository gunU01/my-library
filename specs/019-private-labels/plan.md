# 019 Implementation plan

## Approach

One read-only file `labels.json` in the private repository holds `{ app, genres, keywords }`: the full genre order and the keyword tables of the personal genres. `syncOnce` downloads it when its blob id changes and never writes it. The device keeps the last copy in `localStorage`, so it also works offline. App versions without this feature ignore the file.

## Files and functions to change

- `keywords.js`: keep only the general genres and their tables. New `applyLabels(labels)` fills `GENRES` and `KEYWORDS` in place, personal tables first, and ignores a value of the wrong shape.
- `app/core.js`: call `applyLabels(load('labels', null))` once at start.
- `sync.js` `syncOnce`: optional `labels: { missing(), apply(value) }`. Fetch when the id differs from `last.labelsSha` or the device copy is missing. A damaged file is skipped and never stops the sync. Count an applied file in `downloaded`, so the screen is redrawn.
- `app/sync-ui.js` `syncNow`: pass `labels`, which stores the value and calls `applyLabels`.
- `app/search.js`: `keywordTab` starts as the first key of `KEYWORDS`.
- `app/works.js` `workForm`: offer and save `GENRES` plus the genres the work already has.
- `app/note-character.js`, `app/note-form.js`, `app/notes.js`: neutral wording.
- `crawler/test_collector.py`, `crawler/test_jobs.py`: made-up titles, genres and keywords.
- `sw.js` `VERSION`, `specs/codemap.md`.

## Publishing

1. Add `labels.json` to the private repository, before any public change.
2. Merge the branch into a local `main`. In a separate clone, replace the names in every blob of every local branch, then search all commits and messages.
3. Rename the old repository to `my-library-archive` and make it private. Nothing is deleted, so its pull requests and issues stay readable to the owner and the step can be undone.
4. Create a public `my-library`, push only the rewritten `main`, and turn on Pages for `main` and `/`. The app address is down for a few minutes; phones keep opening the cached app.
5. Point the local branches and the worktree at the rewritten commits. The old commits stay only in the backup bundle and the private archive.

## Stored data

Works, notes and backups: no change. New: `labels.json` in the private repository, `labels` in `localStorage`, `labelsSha` in the sync state; a state without it downloads the file once.

## Constitution check

No conflicts. This brings the code back in line with the rule on genre and work names.

## Verification

- 1, 2: search the new repository's files, and all commits and messages in a fresh clone, for a term list kept outside the repository.
- 3: open the published app in a browser with no saved data and read the served files.
- 4, 6: local app on 5500 with a fake `api` that serves `labels.json`: compare tabs and table with the current version, reload offline, compare works and notes before and after.
- 5: without `labels`, save a made-up work that has an unknown genre and read it back.
- 7: `pytest -q test_collector.py test_jobs.py`.
- 8: page and served files answer 200 and match `main`; the user checks the phone.
