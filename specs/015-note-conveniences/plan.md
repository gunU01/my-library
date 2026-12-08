# 015 Implementation plan

## Approach

A draft is the note the form would save, kept in `localStorage` with the note as it was when typing
began, so the existing conflict check still keeps both versions. A trashed note is the same note
with `deleted`, hidden from every screen by `allNotes` and carried by sync and backups.

## Files and functions to change

- `app/note-form.js`: `build` split from `persist`; draft; links to trashed notes are kept.
- `app/core.js`: `storedNotes`, `changeNotes`, `trashNotes`. Sync, backup and import use all notes.
- `app/notes.js`: choosing many, `trashScreen`, `emptyOldTrash`, reading settings in `noteView`.
- `lib.js` `planImport`: never update a trashed note. `app/router.js`, `style.css`, `sw.js`.

## Stored data

Notes gain an optional `deleted` time. Older versions show such a note as an ordinary one.
Keywords are now kept for every kind of note.

## Constitution check

No conflicts. Written text is never dropped except by the 30-day trash the spec states.

## Verification

1-7 with made-up notes in the browser with sync off, then installed on both phones.
