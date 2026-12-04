# 001 Implementation plan

## Approach

`sw.js` already calls `skipWaiting` and `clients.claim`, so a new version takes over an open
page and the browser reports `controllerchange`. The page only has to react to it.

- On `controllerchange`, remember that an update is waiting, unless the page had no controller
  before (first visit).
- Apply it with `location.reload()` only when the app is unlocked, the route is the home screen
  and no dialog is open. Try on `controllerchange` and again on `hashchange`.
- On `visibilitychange` to visible, call `registration.update()` to look for a new version.

## Files and functions to change

- `app.js`, start section (service worker registration): add the listeners and `applyUpdate`.
- `sw.js`: bump `VERSION` (already bumped on this branch, bump again with this change).
- `specs/codemap.md`: add `applyUpdate`.

## Stored data

No change.

## Constitution check

No conflicts.

## Verification

Serve a temporary copy of the app on an unused port, so the real library is not touched, and
change `VERSION` in the copy to act as a deployment. Use placeholder data only.

- 1: stay on home, change the copy, trigger visibility, check that the new code runs.
- 2: same on another screen; no reload until going home.
- 3: first load on a fresh port logs a single navigation.
- 4: count navigations after one change: exactly one reload.
- 5: compare stored work, note and position counts before and after.
