# 017 Folders in the B shelf

Status: Done (Draft → Approved → Implementing → Done)

## Problem

The B shelf lists every note of a tab in one long row, sorted by update time. There are 61
or more notes, 37 of them in 기타, with no way to group them. Characters and plots that belong to
a world are not shown together, and 기타 notes of one subject are mixed with the rest.

## Behavior

Folders are one level deep. A folder shows its name and how many notes it holds; tapping it
opens its notes, and a back control returns to the tab. The 전체 tab and search results stay a
flat list, as now.

Automatic folders (플롯, 캐릭터 tabs)
- A 캐릭터 note whose 소속 세계관 is set is shown in a folder named after that 세계관 note.
- A 플롯 note linked to a 세계관 note is shown in a folder named after that 세계관 note.
- A note with several 세계관 takes the first one. A note with none stays loose, below the
  folders.
- These folders are not created by hand and cannot be renamed or deleted; they follow the
  links. When the link or the 세계관 title changes, the folder follows.
- A note can be moved to another folder by hand, or to no folder. That choice is kept even
  when the link changes later.

Manual folders (all four tabs)
- A new folder is made from the list menu with a name. A name already used in that tab is not
  accepted.
- A folder can be renamed. Deleting a folder keeps its notes and makes them loose.
- A note is moved into a folder from its edit screen or from the choosing mode of the list
  (several at once). Moving it out puts it back to loose.
- 기타 has manual folders only. 세계관 has manual folders only.
- An empty folder stays until it is deleted.

Syncing and saving
- Folders and which note is in which folder are saved on the device and synced like notes. Two
  devices that change the same note's folder keep both through the usual conflict copy.
- Backups include folders. Older backups and notes with no folder load as loose notes.

## Out of scope

- Folders inside folders.
- Folders on the A shelf.
- Drag and drop between folders.
- Sorting folders by hand (they are sorted by name).

## Acceptance criteria

- [x] 1. In the 캐릭터 tab, characters with a 소속 세계관 appear in a folder with that world's title; characters with none appear loose below.
- [x] 2. In the 플롯 tab, a plot linked to a world appears in that world's folder.
- [x] 3. Changing a character's 소속 세계관 moves it to the other folder without a manual step; a note moved by hand stays where it was put.
- [x] 4. A manual folder can be created, renamed and deleted in 기타; deleting keeps its notes, loose.
- [x] 5. Several 기타 notes chosen in the list can be moved into a folder at once.
- [x] 6. (reload and merge, conflict and backup checks done with sample data; a real sync to a second device was not run) Folder contents survive reload, sync to another device and backup export and import.
- [x] 7. Notes saved before this change appear loose and nothing is lost.
- [x] 8. 전체 and search results are still flat lists.

## Open questions

- Folders are always shown above the loose notes, sorted by name. (Decided.)
- The 세계관 tab has manual folders only, no automatic ones. (Decided.)
