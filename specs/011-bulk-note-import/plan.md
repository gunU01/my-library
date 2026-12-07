# 011 Implementation plan

## Approach

One pure function decides what each file does (add, update, skip). Both ways in (file picker on the
B shelf, shared files) call it, show the counts in one confirmation, then save under the lock.
The service worker already receives many shared files, so it does not change except for `VERSION`.

A file is skipped when its text was already imported under that title, or a note has the same title
and text. It updates a note only when that note still has the imported title and text and the batch
holds one file of that title. Everything else is added, so nothing is overwritten.

## Files and functions to change

- `lib.js`: `noteTitle(fileName)` drops `.txt` and a trailing `_YYMMDD_HHMMSS`;
  `planImport(notes, files)` returns the notes to add and to update and the skip count.
- `app/files.js`: `importNotes(files)` (confirm, plan again inside `locked`, write all, `libraryChanged`);
  `noteInput.onchange` using `decodeText`; `shareScreen` gets "N개 모두 노트로 저장", which removes
  the shared copies only after saving.
- `app/notes.js` `notesScreen`: "가져오기" button, also shown when there are no notes.
- `app/note-form.js` `persist`: keep `source` from the note being edited. Copies do not keep it.
- `index.html`: `#note-input` (TXT, multiple). `sw.js`: bump `VERSION`.
- `specs/codemap.md`: add `importNotes`, `noteTitle`, `planImport`.

## Stored data

Imported notes gain an optional `source: { title, mark }`, the title and a hash of the imported text.
Notes without it read as before, and older app versions ignore it (editing there drops it, and the
next import then adds a second note instead of overwriting).

## Constitution check

No conflicts. No new library and no change to the Content-Security-Policy.
Work happens on branch `spec/011-bulk-note-import` from `main`, in a separate worktree, so spec 010
stays untouched. `VERSION` is set above both branches to avoid a clash at merge.

## Verification

- 1, 3-7: made-up TXT files in the browser on port 5500 (a separate profile, no real data, sync off);
  `planImport` and `noteTitle` also checked with `node`.
- 2: post made-up files to `share-target` in the browser.
- 8: reload with the server stopped, then export a backup and count the notes.
- 9: by the user on the phone after release, also confirming the note count and a sync that succeeds.
