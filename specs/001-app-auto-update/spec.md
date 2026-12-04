# 001 App applies a new version by itself

Status: Implementing (Draft → Approved → Implementing → Done)

## Problem

The app serves its saved files first. After a new version is deployed, an open or just opened
screen keeps running the old code until the reader reloads it, sometimes twice. A fix that is
already deployed then looks broken: importing collected episodes with old code made a second
copy of a work that already existed.

## Behavior

- When a new version has finished downloading, the app reloads itself once and runs it.
- It reloads at once only on the library home screen with no dialog open.
- On any other screen (reading, editing, importing, collecting) nothing is interrupted. The
  reload happens when the reader next arrives at the home screen.
- An app left open checks for a new version when it becomes visible again.
- The first visit on a device does not reload.

## Out of scope

- A message or button announcing the update.
- Removing copies of works that already exist.
- Devices still on the current version: they need one manual reload to get this behavior.

## Acceptance criteria

- [ ] 1. With the home screen open, deploying a new version and returning to the app shows the new version without a manual reload.
- [ ] 2. While on another screen, the page does not reload; it reloads on the next visit to the home screen.
- [ ] 3. A first visit with no saved app does not reload.
- [ ] 4. One new version causes one reload, not a loop.
- [ ] 5. Saved works, notes and reading positions are unchanged after the reload.

## Open questions

None.
