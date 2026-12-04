# 003 Implementation plan

## Approach

`crawler.py` keeps everything about safety and the browser: URL and address checks, proxy, request filter, spacing, status and wall checks, session. Site knowledge moves into adapters and DOM querying into engines. No `models.py`, `config.py`, `security.py`, `extractors/` or `tests/` folder: each would hold little or only move guarded code.

- **Engines** only locate elements and run the given extraction script on them: `run(page, selector, script, arg)`. `locator` uses `page.locator().evaluate_all`. `browser_debugger` uses a Playwright CDP session (`DOM.querySelectorAll`, `DOM.resolveNode`, `Runtime.callFunctionOn`), so both run the same script. It never enters shadow roots or frames and opens no debugging port.
- **Engine choice**: `browser_debugger` when the host is in `CRAWLER_DEBUGGER_HOSTS` and in the allowed hosts, else `locator`. Chosen when the session opens. Its errors become `engine_error`; nothing retries with the other engine.
- **Adapters** hold name, signatures, link and content selectors, link rules and work info selectors. They import nothing from `crawler`; the URL check is passed in.
- **Listing visit** (`visit(url, None, deadline)`): open, check status, poll detection until a profile reaches the threshold or the timeout passes. On a match, run the present waits with its selectors. Otherwise run `raise_wall` and `restriction_signal` first, then the generic reader, then fail with `unrecognized_structure` (naming blocked data hosts as today).
- **Detected profile** is kept on the page object. Without one, functions act as `primary`, so present callers keep working.
- **Generic confidence**: exactly one non-empty `h1`; exactly one group of 3 or more same-origin links differing only in one number of the path, which also gives the order; on episode pages exactly one `article` (else one `main`) with 200 or more characters.
- **Login**: the saved session is used only for `example.org` hosts, and only its `example.org` cookies and storage are loaded.

## Files and functions to change

| File | Change |
| --- | --- |
| `crawler/adapters/` `__init__.py` `base.py` `primary.py` `novel.py` `generic.py` | New. Selectors and link filtering move out of `crawler.py` |
| `crawler/engines/` `__init__.py` `base.py` `locator.py` `browser_debugger.py` | New. `engine_for(host, allowed)` |
| `crawler/detector.py` | New. `detect(page, engine)`: share of signatures, `THRESHOLD = 0.7`, tie raises `unrecognized_structure` |
| `crawler/crawler.py` | `navigate` (adapter link check, listing detection), `wait_until_settled`, `load_lazy_episodes`, `extract_episodes`, `extract_book_info`, `extract_content` (delegate), `oldest_first` (uses `order` when all have it, else `sortno`), `browser_session` (engine, viewer redirect check per adapter, cookie filter), `crawl_rows`, new `login_allowed` |
| `crawler/collector.py` | `browser_source` (`profile` on the source, login gate), `Store.__init__` `Store.add` new `Store.profile`, `collect` (save and restore profile) |
| `crawler/jobs.py` | `results` returns the stored order, else `listing_order` |
| `crawler/test_sites.py`, `crawler/fixtures/` | New tests and made-up pages on reserved `.test` or `example.com` hosts |
| `specs/codemap.md`, `crawler/requirements.txt` | New files; test client dependency |

`server.py` and `login.py` stay.

## Stored data

Two nullable columns, added on open like the present ones: `job.profile` and `episodes.ord`. A database without a profile resumes as `primary`. `jobs.results` reads old databases without `ord`. Export fields and result keys do not change.

## Constitution check

No conflicts. No app file changes, so `sw.js` stays. No new runtime library.

One change to the spec: the saved-login limit means the present account tests, which use `example.com`, must use a `example.org` fixture address. Criterion 1 is read as allowing that.

## Verification

- 1: `pytest -q test_collector.py test_crawler.py test_jobs.py` (baseline: 96 pass in `test_collector.py`; the other two need `httpx2`, not installed).
- 2, 3, 6, 8: browser tests on fixtures, comparing episodes, order, text and info; the generic case also checks an empty database.
- 4, 5: detection tests with signatures removed one at a time and on two hosts.
- 7: link filter tests per adapter.
- 9: wall and status fixtures; assert request log and that generic and the other engine were not called.
- 10: engine choice by host, same output from both engines, a closed shadow root is not read.
- 11: build a database with the present schema, resume, export, read job results.
- 12: refused addresses with `sync_playwright` patched to fail if called.
