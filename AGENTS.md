# my-library

A static web app with a local crawler (`crawler/`).

Read [specs/constitution.md](specs/constitution.md) before working.

## Reading rules (token saving)

- Use [specs/codemap.md](specs/codemap.md) to find the code to change.
- Never read `style.css`, `app/note-form.js`, `app/map.js` or `crawler/test_collector.py` in full. Search by name and read only that range.
- If the plan names the functions to change, read anything else only when needed.
- Keep each spec and plan under 60 lines.
- Run only the related test files, with `-q`. When checking the UI, prefer reading text over screenshots.
- Use subagents and parallel sessions only when the user asks.
- If adding or renaming a function makes the code map wrong, fix it in the same commit.

## Output rules (token saving)

- Never print backup JSON, JSONL or database contents in full. Use a script to print counts and only the fields you need.
- For SQLite, run `COUNT(*)` first, then select only the needed columns with `LIMIT 10`.
- For git, start with `log --oneline -5` and `diff --stat`, then open only the files you need.
- Trim long command output with `-q`, `head`, `tail` or `cut`.
- In the browser, query only the elements you are checking.

## Workflow

New features, behavior changes and stored data format changes follow the order in [specs/README.md](specs/README.md) (spec → plan → tasks → implementation → verification). Get the user's approval for the spec and for the plan before moving to the next step.
