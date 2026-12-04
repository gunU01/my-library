# 005 An unsaved episode draft keeps a synced edit

Status: Approved (Draft → Approved → Implementing → Done)

## Problem

The reader edits an episode and leaves without saving. The typed text stays as a draft. Before
it is saved, sync brings a change to the same episode from another device. Opening the edit
screen again loads the draft, and saving it replaces the synced text with no warning. Written
text is lost on every device.

A change that arrives while the edit screen is open is already handled: both texts are kept.
A draft that was left and reopened is not.

## Behavior

- A draft of an existing episode remembers which title and text it was started from. Typing
  more, leaving and reopening do not change that starting point.
- Saving a draft when the episode still has that starting point replaces the episode, as now.
- Saving a draft when the episode changed since then keeps both: the changed episode stays in
  its place, and the draft is added right after it as a copy marked "(충돌 사본)". The message
  already used for this case is shown.
- If the draft and the changed episode have the same title and text, no copy is made.
- Saving or discarding the draft forgets the starting point. The next edit starts fresh.
- A draft left before this change has no starting point. When it differs from the saved
  episode, saving it keeps both, because it cannot be known whether the episode changed. This
  can make one unneeded copy, which is accepted.
- Drafts of new episodes behave as now.

## Out of scope

- Telling the reader on opening the edit screen that the episode changed elsewhere.
- Showing or merging the differences between the two texts.
- Drafts that are shared between devices.
- An episode deleted elsewhere while a draft exists: saving still brings it back, as now.

## Acceptance criteria

- [ ] 1. Leave a draft, change the same episode as sync would, reopen and save: both texts
  exist, the changed one first and the draft right after it marked "(충돌 사본)".
- [ ] 2. Leave a draft, change nothing else, reopen and save: one episode with the draft text.
- [ ] 3. As in 1, but type more after reopening: saving still keeps both.
- [ ] 4. As in 1, but the draft equals the changed episode: no copy is made.
- [ ] 5. As in 1, but discard the draft: the changed episode is shown, and a later edit and
  save makes no copy.
- [ ] 6. A draft saved by the previous version still loads. If it differs from the episode,
  saving it keeps both.
- [ ] 7. Adding a new episode, with and without a draft, works as before.
- [ ] 8. Works, backups and synced files keep their format.

## Open questions

None.
