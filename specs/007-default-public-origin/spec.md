# 007 Crawler allows the public app by default

Status: Approved (Draft → Approved → Implementing → Done)

## Problem

When the crawler server is started without extra settings, bulk collection from the published app fails with a "cannot connect to the server" message. The published app's address has to be set by hand on every start.

## Behavior

- A crawler server started with no origin setting accepts the published app, `https://gunu01.github.io`, as well as the local addresses it accepts today.
- Setting `CRAWLER_FRONTEND_ORIGINS` still replaces the whole list, so the published app can be left out.
- Security: every page served from `https://gunu01.github.io`, not only this app, can then ask a running crawler on this computer to collect and can read the results. The address is added because the published app is where collection is used.

## Out of scope

- Starting the server automatically.
- The private network access preflight header, which the server still refuses.

## Acceptance criteria

- [ ] 1. With no origin setting, a preflight for a job route from `https://gunu01.github.io` is accepted.
- [ ] 2. With no origin setting, a request from any other public origin is still refused.
- [ ] 3. With `CRAWLER_FRONTEND_ORIGINS` set to a list without the published app, a request from the published app is refused.
- [ ] 4. The local addresses on ports 8000 and 5500 are accepted as before.

## Open questions

None.
