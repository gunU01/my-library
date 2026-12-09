# 017 Implementation plan

## Approach

A manual folder is stored as a note of kind `'폴더'` (`title` = name, `body` = '', `tab` = the
tab it belongs to). Sync, backup, conflict copies and trash then work with no new store or file.
`allNotes` hides these records, so the map, search, kind tabs and the note form never see them;
`storedNotes` still returns them for sync and backup.

A note says where it sits in `note.folder`:
- absent: follow the rule (an automatic folder in the 플롯 and 캐릭터 tabs, loose elsewhere);
- `''`: loose, chosen by hand;
- an id: the folder record, or a 세계관 note (its automatic folder), chosen by hand.
A folder id that no longer exists is read as loose, so a deletion on another device never
strands a note.

The automatic world of a note is the first 세계관 in `worlds`, else the first 세계관 among the
targets of `relations`. Folders are kept to one level: a folder holds notes of its own tab only.

The list in a tab shows folders first (by name, with their count), then the loose notes. Opening
a folder shows its notes with a back control. 전체 and search results ignore folders.

## Files and functions to change

- `lib.js`: new pure `worldOf(note, byId)`, `folderOf(note, byId)`, `groupNotes(notes, kind)`
  returning `{ folders: [{ id, title, auto, notes }], loose }`; `noteOk` accepts `folder` and `tab`
  as optional strings; add to `module.exports`.
- `app/core.js`: `allNotes` skips kind `'폴더'`; new `allFolders`, `saveFolder`, `deleteFolder`
  (members first set to `''`, then the record removed), `moveNotes(ids, folderId)` through `changeNotes`.
- `app/notes.js`: `notesScreen` (`drawList` shows folder rows and an open folder, `trashCount`
  counts only deleted notes), `openNotesMenu` (new folder), `chooseBar` (move chosen notes to a folder),
  a small `folderRow` and rename/delete controls in an open manual folder.
- `app/note-form.js`: `noteForm` gets a folder select under the kind buttons.
- `specs/codemap.md`, `sw.js` (`VERSION`), `style.css` only for the folder row, found by name.

## Stored data

Additive: records of kind `'폴더'` and an optional `folder` string on a note. Older notes and
backups have neither and load as loose or automatic. An older app version would list a folder
record as a plain note with an unknown kind; accepted, since both devices update together.

## Constitution check

No conflicts. Nothing is thrown away: deleting a folder keeps its notes, and folder records
travel through the existing note merge.

## Verification

- 1, 2, 3, 8: node checks of `groupNotes` with sample notes, then the 캐릭터 and 플롯 tabs in the browser.
- 4, 5: create, rename, delete and a multi-move in 기타 in the browser.
- 6: reload, `syncNow()` and compare `notes.json` with `gh api`, export and import a backup.
- 7: a note without `folder` and an old backup show as loose or automatic.
