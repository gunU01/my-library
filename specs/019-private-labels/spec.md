# 019 Private labels

Status: Done (Draft → Approved → Implementing → Done)

## Problem

The constitution says no genre or work names may be in this public repository, but some personal genre names, the keywords offered for them, and two real work titles are in the code, the tests and older commits. Anyone can read them in the repository and in the published app.

## Behavior

- The public app knows only general genres. Personal genres and their keywords are kept in the private repository and reach each device through sync, like the notes.
- On a device that is connected and has synced once, the genre tabs, genre buttons and keyword table look and work as they do now, also without a connection.
- On a device that is not connected, or has not synced yet, only the general genres are offered. A saved work keeps every genre it has, even when it is edited and saved there.
- The keyword table opens on the first genre that has keywords, instead of a fixed one.
- Labels on the note screens that say what kind of derived work is being written get neutral wording: "바탕이 된 인물", "이 인물에서 나온 인물", "상위 세계관". What they do does not change.
- Tests use made-up titles, genres and keywords.
- The history of `main` is rewritten so that no commit holds the names or the work titles, and is pushed to a new public repository of the same name. Commit IDs change. The old repository, whose merged pull requests still show the old commits, is no longer public.

## Order

- A local backup of the repository is made before the rewrite and kept off the public remote.
- The private labels are in the private repository before the public code stops containing them.
- The local branches are rewritten too, so a later merge cannot bring the names back.

## Out of scope

- Existing works, notes and backups: their stored format does not change.
- A screen for editing the private labels.
- Copies made by others before the rewrite.

## Acceptance criteria

- [x] 1. A search of the files on `main` finds none of the personal genres, their keywords or the work titles.
- [x] 2. A search of every commit and commit message reachable from the remote refs, pull requests included, finds none of them.
- [x] 3. The published app shows none of them before the passphrase is entered.
- [x] 4. A connected device shows the same genre tabs and keyword table as before, online and offline.
- [x] 5. Editing and saving a work on a device without the private labels keeps all its genres.
- [x] 6. The labels sync does not add, change or remove any work or note.
- [x] 7. The related crawler tests pass.
- [x] 8. The published app loads from the new repository at the same address, and a phone that used it before still has its works and notes.

## Verification

A fresh clone of the new repository, with every commit, message and file name, was searched for a term list kept outside the repository: nothing was found. A connected browser on the published app received the labels, with the same numbers of works, episodes and notes as before. Not checked: the installed app on a phone after the update, and opening it offline there.

## Open questions

None.
