# 005 Implementation plan

## Approach

The draft of an existing episode stores a short mark of the title and text it was started from.
On save, the mark is compared with the episode as it is stored now. A mark, not a second copy of
the text, because drafts live in `localStorage`, which is small, and a failed write is silent.

## Files and functions to change

- `sync.js`
  - New `episodeMark(episode)`: the existing private `hash` over the title and text.
  - New `changedSince(mark, current, edited)`: true when `current` exists, its title or text
    differs from `edited`, and `mark` is missing or differs from `episodeMark(current)`.
  - Export both.
- `app/works.js` `episodeForm`
  - The starting mark is `draft.base` when a draft was loaded (absent for an old draft),
    otherwise `episodeMark(episode)` of the episode shown.
  - `keepDraft` stores `{ title, text, base }` for an existing episode.
  - `save` uses `changedSince` in place of the two `Sync.same` checks. The copy, its place and
    the message stay as they are.
- `specs/codemap.md`: add `episodeMark` and `changedSince`.
- `sw.js`: stays at `my-library-v128` while this branch is unreleased. If v128 has been deployed
  by then, take the next free number.

## Stored data

The draft in `localStorage` (`draft:<work>:<episode>`) gains an optional `base` string. Old
drafts load as before. An older app version ignores the field. Works, backups and synced files
do not change.

## Constitution check

No conflicts. It closes a case where written text was thrown away.

## Order and overlap

One commit with the code and its checks, after `47853fa` (the split of `app.js`).
The security hardening branch (004) edits other functions and is expected to rebase onto this one.

## Verification

Throwaway scripts outside the repository, with made-up data.

- `changedSince` in Node: unchanged, changed, missing mark, equal texts, missing episode.
- In the browser on a local server, with the sync change imitated by writing to IndexedDB:
  - 1: leave a draft, change the episode, reopen, save: two episodes in the expected order.
  - 2: the same without a change: one episode.
  - 3: type more after reopening: still two.
  - 4: make the change equal to the draft: one.
  - 5: discard, edit again, save: one.
  - 6: write a draft without `base`, with a differing text: two. With the same text: one.
  - 7: add a new episode with and without a draft.
  - Change the episode while the edit screen is open: still two, as before.
- 8: the saved work has no new fields.
- `node --check` on the changed files.
