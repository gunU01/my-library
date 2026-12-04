# 006 Implementation plan

## Approach

Four small independent changes, standard library only. No allow list, engine or detection code is touched.

## Files and functions to change

- `crawler/server.py` `crawl_endpoint`: add `dependencies=[Depends(jobs.local_only(origins))]` to the route.
- `crawler/crawler.py`:
  - new `DATA_DIR` (the default data folder), used by `SESSION_FILE`.
  - new `private_folder(folder)`: create with mode 0o700; if it is `DATA_DIR`, also `chmod` it to 0o700.
  - new `csv_cell(value)`: prefix `'` to a string starting with `=`, `+`, `-`, `@`, tab or carriage return.
  - `save_csv`: pass every cell through `csv_cell`.
- `crawler/jobs.py` `database`: use `crawler.DATA_DIR`. `Manager.start`: replace `mkdir` with `private_folder`.
- `crawler/collector.py` `export`: pass CSV cells through `csv_cell`; JSONL keeps the original rows.
- `crawler/login.py`:
  - new `save_login(state)`: write to a `tempfile.mkstemp` file (created 0o600) in the same folder, then `os.replace` it onto `SESSION_FILE`; remove the temporary file on failure.
  - `main`: use `private_folder` and `save_login`.
- `specs/codemap.md`: add the new function names.

## Stored data

No change. Job databases, JSONL and the session file keep their format. Only permissions and CSV text differ.

## Constitution check

No conflicts. No app file changes, so `sw.js` `VERSION` stays.

## Verification

Run from the worktree's `crawler/` with the main checkout's `.venv`. Tests use temporary folders only.

1. `test_crawler.py`: foreign `Host` and foreign `Origin` give 403 and `server.crawl` is not called.
2. `test_crawler.py`: local host with an allowed origin, and without an origin, succeed. The existing route test gets a local `base_url`.
3. `test_crawler.py`: `save_login` on a new path and over a 0o644 file gives 0o600; `saved_login` reads it; no temporary file remains.
4. `test_jobs.py`: with `DATA_DIR` patched to a 0o755 temporary folder, starting a job makes it 0o700.
5. `test_jobs.py`: an existing custom folder keeps 0o755; a missing one is created 0o700.
6. `test_crawler.py` for `save_csv`, `test_collector.py` for `export`: listed cells are prefixed, others and JSONL are not.
7. `pytest -q test_crawler.py test_jobs.py test_collector.py test_sites.py`.

Not covered by tests: a real login in Chrome and crawling a real site. Running `login.py` needs the user's own sign-in.
