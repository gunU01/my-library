# 018 Send a work to TODAY

Status: Implemented locally

## Behavior

- The work's episode tab offers “TODAY로 보내기” on Mac.
- TODAY previews the selected work's chapter list before the user applies it.
- Repeating the handoff updates by stable ID and keeps release states and dates in TODAY.
- A linked chapter can be opened in My Library for editing.

## Boundaries

No API server, account changes, cloud transfer, position or note data, manuscript content, or writes to My Library records. The handoff runs only when the user presses the button.

## Acceptance criteria

- [ ] 1. Selected work metadata reaches the Mac app without a file.
- [x] 2. The payload contains only work and episode metadata.
- [x] 3. Repeating a handoff neither duplicates episodes nor overwrites the TODAY schedule.
- [x] 4. TODAY can open a linked editor on the source site.

## Verification

The two codebases passed a synthetic metadata round trip; TODAY verified reimport and the editor shortcut in WebKit, along with native URL validation. A click from the deployed site through the live macOS app handler remains to be verified after publishing the sender and reopening TODAY.
