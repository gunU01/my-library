# Spec-Driven Development (SDD)

Before changing code, write down what is being built and why, and get it approved. Plain Markdown files only, no tooling. Documents in this folder are written in English.

## Scope

- Write a spec for: new features, behavior changes, stored data format changes.
- Fix directly without a spec: bugs where the intended behavior is clear, wording and style touch-ups, refactoring and speed work that keeps behavior the same.

When in doubt, write a spec.

## Folders

```
specs/
  constitution.md   rules that always apply
  codemap.md        map for finding the code to change
  _template/        forms to copy
  NNN-short-name/   one feature (spec.md, plan.md, tasks.md)
```

Take the next free number starting from `001`. Name the folder with lowercase English letters and `-`.

## Steps for one feature

| Step | What to do | Output | Move on when |
| --- | --- | --- | --- |
| 1. Spec | Copy `_template/spec.md` and write the problem, behavior and acceptance criteria. No implementation details. | `spec.md` | No open questions remain and the user approves |
| 2. Plan | Check [constitution.md](constitution.md), then decide the files to change, the approach and how to verify. | `plan.md` | The user approves |
| 3. Tasks | Split into units that can be verified and committed separately. | `tasks.md` | Every acceptance criterion has a task |
| 4. Implement | Do one task at a time: verify, check it off in `tasks.md`, commit. | Code and commits | All tasks are done |
| 5. Verify | Actually check each acceptance criterion in the spec. | Status in `spec.md` set to `Done` | Criteria that could not be checked are noted as such |

If the implementation has to differ from the spec, stop, update the spec first and get it approved again.

## Commits

- Commit the approved spec, plan and tasks once before implementing.
- Commit each implementation task separately, including its check mark in `tasks.md`.

## Asking an agent

Start with "Write the spec for `<feature>`". The agent does not move to the next step without approval for the current one.

## Caution

This folder is in a public repository, and once merged into `main` it is also published on GitHub Pages. Do not put real data in it. Jekyll on Pages interprets Liquid syntax, so never double curly braces or put a curly brace next to a percent sign.
