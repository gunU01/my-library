# 012 Implementation plan

## Approach

`#/note/:id` becomes a read-only screen and the form moves to `#/note/:id/edit`; `#/note/new` stays.
Saving and the back button step back through history to the view screen instead of adding entries.

## Files and functions to change

- `app/notes.js`: `noteView(id)`, built from the stored note.
- `app/router.js` `render`: choose `noteView` or `noteForm`.
- `app/note-form.js`: where saving goes, the back button, a copy opening in edit mode.
- `app/core.js`: `backLink` for a back button that returns to the previous screen.
- `style.css`: `.noteview`. `sw.js`: bump `VERSION`. `specs/codemap.md`.

## Stored data

No change.

## Constitution check

No conflicts.

## Verification

1-6: made-up notes of each kind in the browser with sync off, then the app on the phone.
