# 016 Implementation plan

## Approach

Three changes, each checked by measuring one sync on the same connection (before: 4 requests,
about 2.5 to 3 s, run 3 times in a row).

1. Fewer and parallel requests. `syncOnce` now makes `repo`, `ref`, `commit`, `tree` one after
   another. Keep the branch name from the last sync (`last.branch`) and send the repository check
   and `GET /git/trees/{branch}?recursive=1` together, so a sync with no change is two requests
   at once. The first sync ever, or one with no `last.branch`, keeps the current order.
   The tree's own sha is the `base_tree`. Only when something must be written, fetch
   `ref` and its commit and check that the commit's tree equals the tree that was read; if not,
   take the next attempt of the existing loop. This keeps a write from replacing a newer commit.
   The public-repository refusal still happens before anything is written or applied.
2. One sync per trigger burst. `syncNow` called while a sync runs sets `syncAgain`, so the 60 s
   timer, tab focus, `online` and menu taps each cause a second full run. Only `libraryChanged`
   (a real local edit) may ask for a rerun. A sync that finished less than 5 s ago with nothing
   uploaded or downloaded is not started again by the other triggers.
3. Notes first. Download the notes and progress files together with the first batch of works
   instead of after all works, and apply the merged works, progress and notes to the device
   before the upload step instead of after it. The next sync's base is still saved only after a
   successful upload; applying earlier is safe because the merge is repeatable.

## Files and functions to change

- `sync.js`: `syncOnce` (request order, `last.branch`, tree check before writing, apply before
  upload, notes download in parallel).
- `app/sync-ui.js`: `syncNow`, `libraryChanged` (`syncAgain` only from edits; skip window).
- `sw.js`: bump `VERSION`.
- `specs/codemap.md`: only if a function is added or renamed.

## Stored data

`last` in the IndexedDB sync store gains an optional `branch` string. Older records without it
are read as before. No change to the repository files.

## Constitution check

No conflicts. Sync still uploads only to a private repository, GitHub requests are not served
from the service worker cache, and no text is dropped: conflict copies come from the same merge.

## Verification

- 1, 2: measure in the browser with `performance.getEntriesByType('resource')` before and after.
- 3, 4: a device state with `notes` emptied and `last.notes` cleared syncs once and shows all
  37 기타 notes; change one note on the repository side and sync once.
- 5: a conflict, a public repository and an unsafe id keep their current results, checked by
  the existing node tests for `mergeNotes` and `isSafeId` plus one run against a stub `api`.
