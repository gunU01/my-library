# 013 Implementation plan

## Approach

Reuse the work reader's `createPager` and its swipe and tap handling for the note view.
The header stays on screen; the pages fill the space below it.

## Files and functions to change

- `app/reader.js`: move the swipe and tap handlers of `readScreen` into `turnGestures`; they ignore links.
- `app/notes.js` `noteView`: build the pages and set `pager`.
- `app/router.js` `render`: keep and start the pager on the note view.
- `style.css`: `.notepages`. `sw.js`: bump `VERSION`. `specs/codemap.md`.

## Stored data

No synced data changes. The page left on is kept on the device, as for episodes.

## Constitution check

No conflicts.

## Verification

1-5 with made-up notes in the browser (also that a work still turns pages), then the phone.
