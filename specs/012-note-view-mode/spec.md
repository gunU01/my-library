# 012 Note view mode

Status: Done (Draft → Approved → Implementing → Done)

## Problem

Opening a note goes straight to the edit form. Reading it means scrolling through input boxes,
and a stray touch can change the text.

## Behavior

- Tapping a note, from the list, the relationship map or a link in another note, opens view mode.
- View mode shows the note as text, with no input boxes: title, kind, keywords, portrait, body,
  filled-in fields, plot parts and blocks, factions, and linked notes as links. Empty items are hidden.
- An "편집" button opens edit mode, which is today's form.
- Saving in edit mode returns to view mode of that note. Going back without saving does too,
  and discards or keeps typed text the same way the form does today.
- A new note, a copy included, opens in edit mode.
- Going back from view mode returns to where the note was opened from.

## Out of scope

- Changing the edit form.
- Diagrams in view mode (faction diagram, relationship map): relations are listed as text.
- Pin, copy, duplicate and delete stay in edit mode.

## Acceptance criteria

- [x] 1. Tapping a note shows its content with no input boxes.
- [x] 2. A note of each kind shows everything that was filled in and nothing empty.
- [x] 3. "편집", change, save: view mode shows the change.
- [x] 4. "+" opens the form directly.
- [x] 5. Back from view mode returns to the previous screen in one step, also after editing.
- [x] 6. Links to other notes open them in view mode.

## Open questions

None.

Checked in the browser with made-up notes.
