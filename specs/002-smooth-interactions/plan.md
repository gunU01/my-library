# 002 Implementation plan

## Approach

No library and no build step: view transitions, CSS transitions and the Web Animations API already in use. Where a browser lacks a feature the change is immediate, as today.

## Files and functions to change

1. Direction and place (behaviors 1, 5)
   - `lib.js`: new `visit(trail, hash)` returns the new trail and `forward`, `back` or `side`. A hash already in the trail is `back`, which also covers the in-app `‹` links. `#/` and `#/notes` are both roots, and moving between them is `side`.
   - `app.js` `render`, `hashchange` listener: remember `scrollY` per hash before leaving, restore it on `back`, scroll instantly. Set `data-turn` to `deeper` or `out`, keeping the episode values between two episodes.
   - `style.css`: transitions for `deeper` and `out` (short slide with fade).
2. List entrance (behavior 2)
   - `render`: add class `entering` to `#app` on `forward` and `side` moves and on a genre or kind tab tap (`libraryScreen`, `notesScreen`), remove it after the motion.
   - `style.css`: scope the `li.note, li.work` animation to `#app.entering`.
3. Closing (behavior 3)
   - `style.css`: exit transitions for `dialog.drawer` and `dialog.ask` and their backdrops with `allow-discrete`; no taps on a closing dialog.
   - `showDialog`: run the closed callback at once as today, remove the element after its transitions end. `dialog.close` stays synchronous for every caller.
   - `keydown` listener and `syncNow`: look for `dialog[open]` instead of `dialog`.
   - New `vanish(el)`: fade out, then remove; immediate with reduced motion. `toast` removes an earlier toast and uses it.
4. Reader drag (behavior 4)
   - `createPager`: new `drag(dx)` (follows the finger, one third at the first and last page) and `settle()`.
   - `readScreen`: `pointermove` starts a drag after 12px mostly sideways with no text selected; `pointerup` settles then calls `tap` past 45px; `pointercancel` settles. A drag never counts as a tap.
5. Soft switches (behavior 6)
   - `style.css` with `@starting-style`: the reader `.panel` fades both ways (`panel.hidden` stays synchronous); work tab views fade in.
   - `notesScreen` search button: fade the box in after render, out before it. `readScreen` hint and `lockScreen`: use `vanish`.
6. `sw.js`: `VERSION` to v126. `specs/codemap.md`: add `visit` and `vanish`.

## Stored data

No change. Scroll places live in memory only.

## Constitution check

No conflicts. No new files in the app, no new libraries, CSP unchanged.

## Verification

`node --check` on changed scripts, a throwaway `node` script for `visit`, then a temporary copy on a spare port with made-up data.

- 1: compare `scrollY` before leaving and after going back (library, notes, search).
- 2: count running `rise-in` animations after typing and after a genre tap.
- 3, 4, 7: count elements and running animations right after closing or switching, then after 400ms; check an `ask` answer applies once.
- 5: dispatch pointer events and read the article transform during and after the drag, including episode ends.
- 6: read `data-turn` after forward and back moves.
- 8: reduced motion cannot be switched on in the preview, so check the guards in code and note it.
- Real touch feel needs a phone and will be listed as not checked.
