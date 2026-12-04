# Code map

To find what to change, pick a name from these tables, locate it with `grep -n "name" file` and read only that range. Line numbers are left out because they go stale quickly.

## app/

Screen code, loaded by `index.html` as plain scripts that share one global scope. The order matters
only for code that runs while loading. A new file goes into `index.html` and `FILES` in `sw.js`.

| File | Functions |
| --- | --- |
| `core.js` | Storage `run` `saveWork` `removeWork` `saveNote` `removeNote` `locked` `load` `store`, DOM and dialogs `h` `button` `link` `header` `go` `toast` `vanish` `svgEl` `icon` `showDialog` `ask` `leave`, settings `applySettings` `setSetting` `settingsPanel`, list parts `coverImage` `resumePoint` `workRow` |
| `collect.js` | Crawler server connection `collectorRequest` `explainError` `importCollected` `collectScreen` |
| `library.js` | `openMenu` `libraryScreen` `shelfHeader` `backupSection` |
| `notes.js` | `notesScreen` `noteRow` `notePreview` `noteText` |
| `map.js` | `mapScreen` |
| `note-form.js` | `noteForm` |
| `works.js` | `workScreen` `workForm` `shrinkImage` `episodeForm` |
| `reader.js` | `readScreen` `createPager` `episodeList` |
| `search.js` | `searchScreen` `keywordTable` `tabFor` `fadeMore` `episodeText` |
| `files.js` | Shares from other apps `shareScreen` `sharedItems` `removeShared`, backup `exportBackup`, TXT and backup input handlers |
| `lock.js` | `enterApp` `lockScreen` `passphraseScreen` |
| `router.js` | `render` `relayout` |
| `sync-ui.js` | `syncDb` `syncedStore` `syncConfig` `syncNow` `libraryChanged` `showSyncText` `disconnect` |
| `main.js` | Start `applyUpdate` |

## Other app files

| File | Contents |
| --- | --- |
| `lib.js` | Pure logic: `splitEpisodes` `decodeText` `searchLibrary` `mergeWorks` `followFileOrder` `isBackup` `isSafeId` `newCollected` `collectedWork`, screen change direction `visit`, title handling `titlesMatch` `plainTitle` `sortedByNumber`, page math for the reader |
| `sync.js` | Merging `choose` `mergeWork` `mergeLibrary` `mergeNotes` `mergeProgress`, drafts `episodeMark` `changedSince`, GitHub `githubApi` `blobSha` `syncOnce` |
| `seal.js` | Access key locking `seal` `open` `isStrongPhrase` |
| `keywords.js` | Keyword data |
| `sw.js` | Offline cache, receiving shares `receiveShare` |
| `style.css` `index.html` | Styles, entry HTML and Content-Security-Policy |

## crawler/

| File | Contents |
| --- | --- |
| `server.py` | FastAPI entry point `crawl_endpoint` |
| `jobs.py` | Job API and run management `router` `Manager` |
| `collector.py` | Collection flow and storage `collect` `discover` `run_tasks` `Store` `export` |
| `crawler.py` | Browser, access checks, text extraction `crawl` `browser_session` `validate_url` `guarded_proxy` `extract_content` `restriction_signal` |
| `login.py` | Opens a browser for signing in |
| `test_*.py` | Tests for the module of the same name |
