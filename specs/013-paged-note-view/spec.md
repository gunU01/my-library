# 013 Paged note view

Status: Done (Draft → Approved → Implementing → Done)

## Problem

A long note is read by scrolling. Works are read page by page, notes cannot be.

## Behavior

- The note view splits the note into pages the size of the screen.
- A swipe, a tap on the left or right side, or the arrow keys turn the page, as in the work reader.
- The current page and the page count are shown. A one-page note shows no count.
- The back and "편집" buttons stay reachable.
- Links to other notes and works inside a page still open on a tap.
- Reopening a note returns to the page it was left on.

## Out of scope

- Swiping from one note to another.
- The edit screen and the note list.
- A setting to choose between scrolling and pages.

## Acceptance criteria

- [x] 1. A long note is split into pages and none of its text is missing or cut in half.
- [x] 2. Swipe, side taps and arrow keys move one page and stop at both ends.
- [x] 3. Tapping a link on a page opens it instead of turning the page.
- [x] 4. Leaving and reopening a note shows the same page.
- [x] 5. A short note is a single page with no page count.

## Open questions

None.

Checked in the browser at phone size with made-up notes, with synthetic taps and swipes.
