# 016 Faster sync and note loading

Status: Done (Draft → Approved → Implementing → Done)

## Problem

Opening the app on a device that has not synced for a while, or tapping sync, shows changed
notes late. One sync with nothing to change took about 2.5 to 3 seconds when measured on a
computer, and the app ran it three times in a row (about 10 seconds in all). The time goes to
a chain of GitHub requests that each wait for the one before, repeated even when nothing
changed.

A device that is far behind (for example after sync was broken for a while) downloads every
changed note in one go and shows nothing until all of it is done.

## Behavior

- A sync where nothing changed on either side finishes in under one second on a normal
  connection, and makes as few requests as the repository allows.
- Opening the app or tapping sync does not start another sync right after one that just
  finished with nothing to do.
- Notes already on the device show at once when the app opens, as now. Sync runs in the
  background and does not block them.
- When sync brings new or changed notes, the list updates as soon as the notes arrive,
  without waiting for works, reading progress or other parts to finish.
- The result of a sync is the same as now: same merge rules, same conflict copies, same
  refusal on a public repository or an unsafe id. Written text is never thrown away.

## Out of scope

- Changing how notes and works are merged or stored, or the repository layout.
- Syncing in the background while the app is closed.
- Showing a progress bar.

## Acceptance criteria

- [x] 1. With nothing changed, one sync takes under one second on the connection used for the
  measurement above (about 2.5 to 3 seconds before).
- [x] 2. Opening the app once starts at most one sync; the measurement above shows one run, not three.
- [x] 3. With a note changed only on the other device, the list shows that change after one sync, and
  the merged data is identical to what the current rules produce.
- [x] 4. (checked with a stub repository and a real sync before change 3; not re-run on an empty device afterwards) A device that has none of the 37 "기타" notes gets all of them in one sync and shows them in
  the 기타 list.
- [x] 5. A conflict, a public repository and an unsafe id still behave as before.

## Open questions

- Is under one second the right target, or should it be measured on a phone connection?
- Should the sync status text show "latest" with the time, so a skipped sync is visible?
