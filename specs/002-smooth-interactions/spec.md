# 002 Smoother interactions

Status: Done (Draft → Approved → Implementing → Done)

## Problem

Many motions exist already (press shrink, drawer and sheet entry, screen fade, tab underline, folding sections), but a check on a temporary copy with made-up data found these gaps.

- Going back to a list jumps to the top, so the reader has to find the place again.
- List entrance motion replays for every item on each redraw, including every search keystroke, so the list flickers.
- The drawer, bottom sheets and toasts animate in but vanish instantly. The drawer backdrop also appears instantly.
- In the reader the page does not move under the finger. It moves only after the finger lifts.
- Going deeper and going back look the same (one fade).
- Work tabs, reader settings panel, note search box, first-run hint and lock screen switch instantly.

## Behavior

1. Back keeps the place: returning to the library, notes or search shows the list where it was left. Opening a screen forward still starts at the top.
2. List entrance motion plays when a list screen is opened forward or its genre or kind tab changes. It does not play while typing a search, toggling a keyword, or going back.
3. Closing: the drawer slides out and bottom sheets slide down while the backdrop fades, in about 0.2s. Opening the drawer fades its backdrop in. A toast fades out, and a new toast replaces the old one.
4. Reader drag: the page follows the finger sideways. Releasing past the threshold turns the page, otherwise it springs back. At the first and last page of an episode it moves with resistance, and releasing past the threshold goes to the neighbouring episode as today. Taps and the page slider work as before.
5. Direction: going deeper brings the new screen in slightly from the right, going back from the left. Other moves keep the fade. Episode-to-episode slides stay as they are.
6. Soft switches: work tabs, reader settings panel, note search box, first-run hint and lock screen fade in or out instead of snapping.

With "reduce motion" turned on, none of the new motion plays. Back keeping the place still works.

## Out of scope

New gestures such as swiping to close the drawer or swiping between tabs, vibration, visual restyling, the relationship map, the crawler.

## Acceptance criteria

- [x] 1. Scroll a long library, open a work, go back: the same position is shown. Same for notes and search results.
- [x] 2. Typing in note search or search does not replay the list entrance motion. Changing the genre tab does.
- [x] 3. Drawer and bottom sheets visibly leave when closed by button, backdrop tap or Escape, and the chosen answer still takes effect once.
- [x] 4. A second toast removes the first, and a toast fades before disappearing.
- [x] 5. In the reader the page moves with a drag, springs back on a short drag, turns on a long one, and crosses episodes at the ends.
- [x] 6. Forward and back screen changes move in opposite directions.
- [x] 7. The five switches in behavior 6 fade.
- [x] 8. With reduced motion, changes are immediate and everything above still functions.

Checked in a desktop preview with made-up data and synthetic pointer events. Not checked: touch feel on a phone, how the motion looks to the eye, and a run with reduced motion switched on (criterion 8 rests on reading the guards).

## Open questions

None. All six behaviors were approved.
