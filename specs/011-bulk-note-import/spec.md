# 011 Bulk note import

Status: Done (Draft → Approved → Implementing → Done)

## Problem

Text from a phone memo app (such as Samsung Notes) can only come in as a new episode of a work,
one item at a time. There is no way to bring everything in at once and keep it as notes here.
Memo apps offer no way for this app to read their notes by itself.

## Behavior

- In the memo app the person selects all notes and saves or shares them as text files.
- The files come in two ways: shared to this app, or picked from the B shelf with a
  "가져오기" action that accepts many TXT files at once.
- One confirmation shows how many notes will be added, updated and skipped. Nothing is saved before it.
- Each file becomes one note on the B shelf: the file name (without a date and time stamp the memo app adds) is the title, the text is the body,
  the kind is 기타.
- Importing the same set again:
  - same title and same text: skipped;
  - changed text, and the note here is untouched since it was imported: updated;
  - changed text, but the note here was edited: the edited note stays and the new text is added
    as a separate note.
- A note removed or lost in the memo app stays here.
- Imported notes are ordinary notes: searchable, editable, synced and included in backups.
- Sharing to a work as a new episode stays possible.

- An Android app (`android/`) wraps the same files so it can be installed over USB and receive
  shared text files. It needs a build script and the Android SDK, an exception to "no build step"
  that the web app itself does not depend on. Its storage is separate from the browser's.

- An iPhone app (`ios/`) wraps the same files the same way, without receiving shared files.

## Out of scope

- Reading the memo app automatically or on a schedule.
- Handwriting, images and formatting; `.sdocx`, Word and PDF files.
- Keeping the memo app's folders.
- Writing anything back to the memo app.

## Acceptance criteria

- [x] 1. Picking 100 TXT files and confirming once adds 100 notes.
- [ ] 2. Sharing several text files to the installed app offers to save all of them as notes.
- [x] 3. Cancelling the confirmation changes nothing.
- [x] 4. Importing the same files again adds nothing.
- [x] 5. A changed file updates its untouched note without creating a second one.
- [x] 6. A changed file whose note was edited here leaves that note as it was and adds a new one.
- [x] 7. Non-UTF-8 Korean text files are read correctly.
- [ ] 8. Imported notes are visible offline and appear in an exported backup.
- [x] 9. Checked on the phone: selecting all notes there gets every one into the app by at least
      one of the two ways.

## Open questions

None. Imported text goes to the B shelf as 기타 notes.

Confirmed on the phone: all notes can be shared at once as text files.

Checked 1-7 in the browser and 9 on the phone. Not checked: 2 for the installed web app (shared
files were placed in the inbox by hand) and 8 offline.
