# 008 No collection site names in the public repository

Status: Implementing (Draft → Approved → Implementing → Done)

## Problem

The public repository names the site the crawler was built for, in code, file names, tests, documents, one input hint in the app, commit messages and a pull request. The owner does not want any collection site to be named there.

## Behavior

- The repository names no collection site: not in files, file names, commit messages or the title and body of pull requests.
- The allowed hosts and the sign-in address of the main site come only from local environment variables. The code has no built-in site.
- With those variables set, collecting, signing in and previously collected jobs work as before.
- Without them, the server starts, refuses every address with the "allowed hosts" message, and the sign-in script says which variable is missing.
- The main site profile gets a neutral name.
- The platform input in the app shows a hint without a site name.
- The commit history of `main` is rewritten so that no commit contains the names, and is force pushed. Commit IDs change.

## Order

- Spec 006 is finished and is merged into `main` first.
- A local backup of the repository is made before the rewrite and kept off the public remote.
- Other sessions and worktrees of this repository are not in use during the rewrite.

## Out of scope

- Removing what GitHub keeps outside the owner's reach: the commit references of merged pull requests, cached views and copies made by others. Removing those needs a request to GitHub support.
- Deleting and recreating the repository.
- Local data, local logs and shell settings, other than adding the new variables.

## Acceptance criteria

- [ ] 1. A search of the files and file names on `main` finds no site name.
- [ ] 2. A search of every commit and commit message reachable from the remote branches and tags finds no site name.
- [ ] 3. Pull request titles and bodies contain no site name.
- [ ] 4. With the variables set, the related tests pass and the allowed hosts are the same as before the change.
- [ ] 5. With no variables, every address is refused and the sign-in script names the missing variable.
- [ ] 6. A job and a saved sign-in created before the change are still read.
- [ ] 7. The published app loads after the force push.

## Open questions

None.
