# 014 Bold and color in notes

Status: Implementing (Draft → Approved → Implementing → Done)

## Problem

Note text is all one style, so nothing in it can be made to stand out.

## Behavior

- While editing a note, selecting text shows a bar with "굵게", four colors (red, orange, green,
  blue) and "지우기".
- Bold and color show both in the edit box and on the view screen.
- They are stored inside the plain text as `**word**` and `[red]word[/red]`, so the format of
  notes, backups and sync does not change.
- Pressing the same style again on the same words removes it.
- This works in the long text boxes: body, fields and block body.
- Titles, the list preview, search and "복사" use the text without marks.
- Unfinished or unknown marks are shown as ordinary text.

## Out of scope

- Works and episodes, titles, one-line boxes, underline, text size, free color choice.

## Acceptance criteria

- [x] 1. Selecting words and pressing "굵게" or a color shows them that way in the edit box and,
      after saving, on the view screen.
- [x] 2. Pressing the same button again, or "지우기", returns them to plain text.
- [x] 3. Existing notes look as before.
- [x] 4. The list preview, search and copy show no marks.
- [x] 5. Text with a lone `**` or an unclosed color mark is shown as typed.
- [ ] 6. Checked on the phone: the bar works together with the keyboard and text selection.

## Open questions

None.
