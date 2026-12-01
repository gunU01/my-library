# Playwright crawler integration

Replace the existing app.js with the supplied app.js. Place crawler.py, server.py,
requirements.txt and test_crawler.py together in the crawler directory. Other
project files and dependencies were not supplied; merge requirements rather than
removing any existing dependencies. The new server is an API, not a static-file server.

## macOS / Linux

```sh
cd crawler
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m playwright install chromium
# Replace example.com with an actual authorized hostname (no scheme or path).
export CRAWLER_ALLOWED_HOSTS=example.com
export CRAWLER_FRONTEND_ORIGINS=http://127.0.0.1:5500
uvicorn server:app --host 127.0.0.1 --port 8000
```

Serve the existing static application separately, e.g. from its static root
`python3 -m http.server 5500 --bind 127.0.0.1`. Open http://127.0.0.1:5500.
Keep the original frontend origin to retain access to its existing browser storage.
If the old frontend was served by the previous crawler server, preserve that
frontend hosting separately; the old server source was not supplied.

The default API URL is http://127.0.0.1:8000. Override with
`globalThis.CRAWLER_API_URL = 'https://your-authorized-api.example'` in a script
loaded before app.js. HTTPS-hosted frontend and remote access require a suitable
HTTPS API and deployment configuration. Do not publicly expose the local API;
CORS is not authentication.

Use the new import mode selector: '회차 목록' for authorized crawling, 'HTML / TXT'
for the previous direct CORS-compatible import. No automatic fallback after denial.
Only explicitly authorized HTTPS hosts are permitted by the crawler. Additional
required script/API hosts can be added to the comma-separated allowlist, but
listing and detail navigations must stay on the original origin.

Defaults: 2 seconds between navigations, 20 episodes maximum, 10 seconds per
navigation/element wait, 300-second cooperative operation deadline, 1 concurrent
operation per server process. CRAWLER_REQUEST_DELAY allows 2–10 seconds;
CRAWLER_MAX_PAGES allows 1–20 episodes. The client timeout is 330 seconds.

CLI: `python crawler.py https://example.com/list result.csv`
Tests: `pip install pytest httpx` then `python -m pytest -q`.

## Verification and limitations

14 unit/API mock tests passed; Python compilation and Node syntax check passed.
Chromium executable is not installed in the test environment; real website
navigation, DOM extraction, browser cleanup, Cache Storage UI and end-to-end
integration were not exercised. No target URL or full project was supplied.
Selectors and authentication detection beyond explicit status codes remain
site-specific. DOM waiting is for first meaningful matching element, not proof
of a complete lazy-loaded/paginated list. The deadline is cooperative, not a
hard process kill; deploy isolated with OS-level egress restrictions, process
limits and authentication if moving beyond localhost. Proxy DNS/IP validation
and URL routing are defense in depth, not an independently audited security boundary.
The original import screen processes one cached item at a time; this is unchanged.
