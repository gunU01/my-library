# 004 Implementation plan

## Approach
Refuse bad data where it enters (restore) and again before sync writes anything. Narrow the CSP and the
cache lookup. Add disconnect to the menu. No new files or libraries.

## Files and functions to change

- `lib.js`
  - New `isSafeId(id)`: a non-empty string without `/` that is not `__proto__`. Export it.
  - `isBackup`: use `isSafeId` for work, episode and note ids. Optional fields may be absent or null; otherwise:
    - work: `author` `intro` `keywords` `platform` `genre` are strings, `genres` is a list of strings.
    - note: `kind` `parent` `origin` are strings, `image` starts with `data:image/`, `fields` is an object of strings,
      `keywords` `worlds` are lists of strings, `relations` `parts` `factions` are lists of objects,
      `parts[].blocks`, `blocks[].links` and `factions[].rels` are lists.
  - Before coding, check these against every shape the note form and older versions have written (`git log -p -S`).
- `sync.js` `syncOnce`: after reading the local and remote works and notes, and before any upload or apply,
  throw `SyncError('badId')` if a work or note id fails `isSafeId`.
- `app/sync-ui.js`
  - `SYNC_PROBLEMS`: a `badId` message saying a work or note on the device or in the repository is damaged.
  - New `disconnect()`: confirm with `ask`, set `unlocked = false`, clear `syncTimer`, wait for `syncing`,
    `drop` `sync`, `syncStatus` and `unlocked`, reload. The `my-library-sync` database is kept.
- `app/library.js` `openMenu`: a "이 기기 연결 해제" item, shown only when `syncConfig()` is set.
- `index.html`: `connect-src 'self' https://api.github.com http://127.0.0.1:8000`; add `form-action 'self'`.
- `sw.js`
  - Fetch handler: look up only in `caches.open(VERSION)`.
  - `install`: copy fonts only from caches whose name starts with `my-library-`.
  - Bump `VERSION` to the next number not used by another branch (v128 is the base).
- `specs/codemap.md`: add `isSafeId` and `disconnect`.

The cache change stops accidental or planted entries in other caches. It cannot stop a hostile script on the
same origin, which could also write the app's own cache.

## Stored data
No format change. A device that already holds a work or note with a refused id keeps it, and sync stops
until it is removed. A backup exported from such a device is refused; this can only follow a damaged or
hand-edited file.

## Constitution check
No conflicts. The CSP is narrowed, not widened.

## Order and overlap

Commits: restore checks, sync check, CSP, cache lookup, disconnect, version bump and checks.
This branch starts from 47853fa on `refactor/app-maintenance` (`app.js` split), so it merges after that branch.
Spec 005 there also changes `sync.js`. Nothing is pushed or merged.

## Verification

Throwaway Node scripts outside the repository for logic; a local server and made-up data for the browser.
No request with a real or fake key is sent to GitHub: `fetch` is replaced during sync checks.

- 1, 2: `isBackup` in Node, then a restore in the browser; counts are the same before and after.
- 3: two `syncOnce` runs against a fake API; the work is still there and nothing was uploaded.
- 4: make works and notes using every note field, export, restore into an empty origin, compare.
- 5: in the browser, a request to another HTTPS origin raises a CSP violation; the two allowed ones do not.
- 6: put a response for `app/core.js` into another cache and reload; the real file is served.
- 7: disconnect, then list storage keys: no `sync`; work and note counts unchanged.
- `node --check` on every changed script.
