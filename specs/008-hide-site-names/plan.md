# 008 Implementation plan

## Approach

First change the current files, then rewrite history with built-in `git filter-branch`, using a replacement script kept outside the repository. No tool is installed.

## Files and functions to change

- `crawler/crawler.py`: remove `DEFAULT_ALLOWED_HOSTS`; `allowed_hosts` reads only `CRAWLER_ALLOWED_HOSTS`. Replace `LOGIN_DOMAIN` with a function that takes the host of `CRAWLER_LOGIN_URL` without a leading `www.`; `login_domain` is false when it is unset. Rename the main profile constant in `use_site` callers, `content_selector` and `collect_listing`.
- `crawler/adapters/`: rename the main adapter module to `primary.py`, the class to `PrimaryAdapter`, its name to `primary`; update `__init__.py`.
- `crawler/collector.py`: `JobStore.profile` returns `primary` for a stored value that no adapter has; update the login-wall condition and comments.
- `crawler/login.py`: read the start page from `CRAWLER_LOGIN_URL`; exit with a message naming it when unset; neutral docstring.
- `app/works.js`: neutral platform hint. `sw.js`: bump `VERSION`.
- `crawler/test_*.py`: use `example.com` and set both variables in fixtures.
- `specs/003-multi-site-crawler/`, `specs/codemap.md`: neutral wording. `specs/constitution.md`: add that no collection site is named in the repository.

## Stored data

The stored profile value of older jobs differs from the new name and is read as `primary`. Job folders, the database layout and the saved sign-in file do not change.

## Constitution check

One rule is added, as listed above. Approving this plan approves it.

## History rewrite

1. Make a bundle of all refs outside the repository.
2. Check that the other worktrees are clean, then remove them and the old local branches, so old history cannot be pushed again.
3. Run `filter-branch` on `main` with a tree filter (file contents and names) and a message filter. Authors and dates stay.
4. Search every commit and message of the new `main`. Stop without pushing if anything is found.
5. Remove `refs/original`, then `git push --force-with-lease` for `main`.
6. Edit the title and body of pull request 1.

## Local setup

In `~/.zshrc`, put all current allowed hosts in `CRAWLER_ALLOWED_HOSTS` and add `CRAWLER_LOGIN_URL`. Restart the server afterwards.

## Verification

- 1, 2: case-insensitive search of file names, `git log -p` and messages on `origin/main`.
- 3: search the output of `gh pr list --state all`.
- 4: related tests with `-q`; compare `allowed_hosts()` before and after.
- 5: test with both variables unset; run `login.py` and read its message.
- 6: test that an older stored profile is read as `primary`; check the saved sign-in is accepted without printing it.
- 7: wait for the Pages run and read `VERSION` from the published `sw.js`.
