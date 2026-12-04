# 006 Crawler hardening

Status: Implementing (Draft → Approved → Implementing → Done)

## Problem

- The single-page crawl route accepts requests under any host name, so a web page using DNS rebinding can start a crawl.
- The saved login file can be read by other accounts on this computer between being written and being locked.
- Other accounts on this computer can read the collected works in the crawler's data folder.
- A collected title or text beginning with `=`, `+`, `-` or `@` can run as a formula when an exported CSV is opened in a spreadsheet.

## Behavior

- The crawl route answers only requests addressed to `127.0.0.1` or `localhost` whose origin, when sent, is an allowed app origin. Others are refused like on the job routes. The route itself stays.
- The saved login file is readable only by its owner from the moment it exists, also when it replaces an older, more open file.
- The default data folder is readable only by its owner. An already existing one is tightened the next time a job starts or the login script runs.
- A data folder chosen with `CRAWLER_DATA_DIR` is owner-only when the crawler creates it. An existing one keeps its permissions.
- In both CSV outputs (job export and single-page crawl), a cell beginning with `=`, `+`, `-`, `@`, tab or carriage return is written with a leading `'`. This includes harmless text such as a line starting with `-`.
- Stored job data, JSONL output and what the app receives are unchanged.

## Unchanged

- Which sites and pages can be collected, and the host allow lists.
- DOM querying through the browser debugging protocol, and automatic site detection.
- Saving the login once and reusing it. The browser profile used for logging in is kept.

## Out of scope

- The debugging port opened while the login script waits. It listens on this computer only, but any local process can connect to it during that time and control the signed-in window. It is needed to read the login. The advice is to press Enter promptly and run the script only on a computer without untrusted users or programs.
- The login browser profile. It holds the login on disk; the browser already makes it owner-only and the data folder rule covers it too.
- Protection against programs running under the same account.
- Files the user exports to a place of their choice.

## Acceptance criteria

- [x] 1. A crawl request with a foreign host name or a foreign origin is refused and starts no crawl.
- [x] 2. A crawl request from an allowed app origin, or from a local script without an origin, works as before.
- [x] 3. A newly saved login file, and one saved over a world-readable file, is owner-only, and the crawler still reads it.
- [x] 4. After a job starts, an existing world-readable default data folder is owner-only.
- [x] 5. An existing custom data folder keeps its permissions; a newly created one is owner-only.
- [x] 6. Both CSV outputs prefix the listed cells with `'`, leave other cells alone, and leave the job data and JSONL as collected.
- [ ] 7. The existing crawler tests pass. (204 pass; `test_unknown_job_is_empty_and_creates_nothing` already failed before this change.)

## Open questions

None.
