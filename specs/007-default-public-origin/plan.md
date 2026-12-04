# 007 Implementation plan

## Approach

Add `https://gunu01.github.io` to the fallback value of `CRAWLER_FRONTEND_ORIGINS`. The existing list is already used by both the CORS middleware and `jobs.local_only`, so no other logic changes.

## Files and functions to change

- `crawler/server.py`, `origins`: append `https://gunu01.github.io` to the default string.
- `crawler/test_jobs.py`: add tests next to `test_only_local_host_and_allowed_origin`, using the `client` fixture's local base URL.
- `specs/constitution.md`, "Running and verifying": the default CORS list allows ports 5500 and 8000 and the published app.

## Stored data

No change.

## Constitution check

The rule that states the default CORS list is changed, as listed above. Approving this plan approves that edit.
`specs/006-crawler-hardening` on `security/crawler-hardening` also edits `crawler/server.py`, on other lines.

## Verification

- 1, 2, 4: tests import `server` with the variable unset and send preflights from the published app, a foreign origin and the four local addresses.
- 3: a test sets the variable to a local address only, reloads `server`, checks that the published app is refused, then restores the module.
- Run `.venv/bin/python -m pytest -q test_jobs.py test_crawler.py`. `test_unknown_job_is_empty_and_creates_nothing` already fails before this change.
- Restart the running server without the variable and send a preflight from the published app.
