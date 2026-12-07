# 014 Implementation plan

## Approach

Text keeps its marks. Each long text box in the note editor gets an editable box that shows the
style and writes the marked text back into the hidden `textarea`, so the form code is unchanged.
The box is `contenteditable="plaintext-only"` and is redrawn only when a style button is pressed,
so Korean typing is left to the browser.

## Files and functions to change

- `lib.js`: `parseMarks` `writeMarks` `styleRuns` `plainStyle`.
- `app/rich.js` (new, also in `index.html` and `FILES`): `styled`, the editable box, the style bar.
- `app/notes.js`: `noteView` shows styles; `notePreview` and `noteText` drop marks.
- `app/note-form.js`: copied text and the block card drop marks.
- `style.css`, `sw.js` `VERSION`, `specs/codemap.md`.

## Stored data

No format change. Older app versions show the marks as text.

## Constitution check

No conflicts. No library.

## Verification

`lib.js` functions with node (3-5); editor and view in the browser (1-5); phone (6).
