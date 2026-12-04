# 009 Implementation plan

## Approach

Add a small module that classifies and masks a refused response. The browser session keeps the response objects, writes the log entries after the visit, then raises the same error as today with the kind added to its message.

## Files and functions to change

- New `crawler/diagnostics.py`: `kind_of(request, main_frame)` (main document, inner document, background request, other resource), `mask_url`, `safe_headers`, `body_preview`, `redirect_chain`, `record(response, main_frame, stage)`.
- `crawler/crawler.py`:
  - `check_status(status, retry_after, kind=None)`: append the kind to the message; `CrawlError` code stays `access_denied`.
  - `navigate`: pass the main document kind; a tunnel or proxy failure keeps `navigation_error` and says "checking proxy".
  - `browser_session`: the `response` listener keeps every 401, 403, 429 and 451 response. `verify` logs each once, with stage `discovery` when no selector is given and `extraction` otherwise, and stops only for document, `xhr` and `fetch`, taking the first as today. Responses still unlogged are logged before the next visit and at the end.
  - `guard`: log a refused navigation as "host not allowed" and add that to the message.
  - `ConnectHandler.handle`: log a refused tunnel as "proxy" with the host and error code only.
- `crawler/test_diagnostics.py`: new tests.
- `specs/codemap.md`: add the new module.

## Log entry

One warning on the `crawler` logger: `refused_response` followed by one JSON object. A failure to read headers or body is written as "unavailable" and never changes the result of a collection.

## Stored data

No change. The stored error text of a blocked item gains the kind.

## Constitution check

No conflicts. The code comment that forbids addresses and headers in logs gets the exception described in the spec.

## Verification

- 1 to 4: `test_diagnostics.py` serves local pages through a routed test browser for a refused document, inner frame, `fetch` and script.
- 5: a navigation to an unlisted host, and a proxy failure raised from a stub `goto`.
- 6: the test puts marker values in a cookie, authorization, set-cookie, query and body token and searches the captured log.
- 7: run `test_diagnostics.py test_crawler.py test_sites.py test_jobs.py test_collector.py` with `-q`.
- No request goes to a real site. Restart the local server afterwards.
