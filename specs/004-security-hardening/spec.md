# 004 Security hardening

Status: Done

## Problem

- A backup file with an unusual id is restored without complaint. After syncing twice, that work disappears from the device.
- A backup file with a wrong value type in an optional field is restored and can then break screens for good.
- The app is allowed to connect to any HTTPS address, although it only needs GitHub and the crawler on this computer.
- Offline files are looked up in every cache of the web origin, which other pages on the same origin can write to.
- There is no way to remove the access key from a device.

## Behavior

- Restoring a backup whose work, episode or note id is empty, contains `/` or is `__proto__` is refused with the existing "damaged file" message. Nothing is changed.
- The same refusal applies to a backup whose optional text fields hold something other than text, or whose list fields hold something other than a list.
- A work or note with such an id that is already on the device is never removed by sync. Sync stops and reports damaged data instead.
- Every backup the app itself has exported, and every file already in the private repository, is still accepted.
- The app connects only to its own origin, GitHub's API and the crawler at `http://127.0.0.1:8000`. Forms cannot be sent to other origins.
- Offline files come only from the current version's own cache.
- The menu has "disconnect this device". After confirmation the access key and the sync status are removed and the passphrase screen returns. Works and notes stay on the device, and so does the record of the last sync, so that reconnecting does not bring back deleted works.

## Out of scope

- The crawler (`crawler/`), which another change is extending.
- Replacing the access key or rewriting git history.
- Encrypting works or the opened access key on the device, and moving the app to its own origin.
- A stricter passphrase rule (the setup tool is not in this repository).

## Acceptance criteria

- [x] 1. Restoring a backup with an id containing `/` shows the damaged-file message and changes nothing.
- [x] 2. Restoring a backup with a number in a work's keywords is refused.
- [x] 3. With such a work already stored, two syncs against a fake repository leave it on the device.
- [x] 4. A backup exported by the current version restores as before.
- [x] 5. A request to another HTTPS origin is blocked, while sync and bulk collection still reach their servers.
- [x] 6. A response placed in another cache of the same origin is not served by the app.
- [x] 7. After disconnecting, no access key remains in browser storage and all works are still there.

## Verification notes

Checked with throwaway Node scripts and headless Chromium on a local server, using made-up data and a
fake key; requests to other servers were intercepted. Criterion 3 used a fake repository in Node.
Not checked: real devices, a real private repository, and files already stored in it.

## Open questions

None. Disconnect is included. Bulk collection is taken to use only `http://127.0.0.1:8000`; nothing in the app sets another address.
