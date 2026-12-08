# 015 Note conveniences

Status: Done (Draft → Approved → Implementing → Done)

## Problem

Typed note text is lost when the editor is left without saving, many imported notes can only be
sorted one at a time, a deleted note is gone for good, and the note view has no size setting.

## Behavior

Draft
- What is typed in the note editor is kept on the device as it is typed.
- Opening that note's editor again brings the draft back and says so, with a "버리기" choice.
- Saving removes the draft. If the note changed elsewhere meanwhile, both versions are kept.

Sorting many notes
- The B shelf has "선택": tick notes, or "전체 선택" for those listed under the current tab and
  search, then change their kind, add keywords, or delete them. Deleting asks first.

Trash
- A deleted note moves to "휴지통" on the B shelf and disappears from lists, search, map and links.
- From there it can be restored or deleted for good. After 30 days it is deleted for good.
- The trash syncs, so a note deleted on one device can be restored on another.

Text size
- The note view has the reading settings of the work reader (font, size, line spacing).

## Out of scope

- A trash for works and episodes. Drafts shared between devices.

## Acceptance criteria

- [x] 1. Typing, leaving without saving and reopening shows the typed text.
- [x] 2. Saving or "버리기" leaves no draft behind.
- [x] 3. Several ticked notes change kind, gain a keyword or move to the trash in one action.
- [x] 4. A deleted note is nowhere but the trash, and restoring brings it back unchanged.
- [x] 5. A note in the trash for over 30 days is removed.
- [x] 6. Changing the text size changes the note view and its page count.
- [x] 7. Existing notes and backups read as before.

## Open questions

None. An app that has not updated yet still shows trashed notes as ordinary notes.

Checked in the browser with made-up notes.
