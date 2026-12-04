# Rules that always apply

Every spec and plan follows these rules. To change a rule, edit this document and get it approved before implementing.

## Data

- Never silently throw away written text. When neither side can be chosen, as in a sync conflict, keep both.
- Existing IndexedDB data, backup files and files in the private repository must stay readable in new versions.
- Real work and note data lives only in the browser's IndexedDB and the private repository. This repository is public, so never put genre, work or character names in code, specs, examples, tests or commit messages. Use made-up placeholders when an example is needed.
- No collection site is named in this repository: hosts and sign-in addresses come from local environment variables, and examples use `example.com` or `example.org`.

## Security

- Sync uploads only to a private repository.
- The access key ships in the app only in locked form, and the passphrase is stored nowhere.
- GitHub requests are never answered from the service worker cache.
- To widen the Content-Security-Policy in `index.html`, state the reason in the spec.

## App structure

- This is a static web app with no build step. To add a tool or external library, state the reason in the spec.
- Keep pure logic that does not depend on the screen in `lib.js`, usable through `module.exports` as well.
- When an app file changes, bump `VERSION` in `sw.js`. Add new app files to `FILES` too.

## Running and verifying

- UI: serve with `python3 -m http.server 5500 --bind 127.0.0.1`. The crawler's default CORS list allows only local ports 5500 and 8000 and the published app, `https://gunu01.github.io`.
- Crawler tests: in `crawler/`, run `.venv/bin/python -m pytest -q test_collector.py`. `test_crawler.py` and `test_jobs.py` need `httpx`.
- JavaScript: the repository has no tests. Check syntax with `node --check <file>` and check changed behavior in the browser. Do not delete or overwrite real data while checking.

## Commits

- Commit each sub-task separately.
- Write commit messages in English.
- Push only when asked. `main` deploys straight to GitHub Pages.
