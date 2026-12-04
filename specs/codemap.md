# Code map

To find what to change, pick a name from these tables, locate it with `grep -n "name" file` and read only that range. Line numbers are left out because they go stale quickly.

## app.js

Sections are separated by `// ---------- name ----------` comments. The `bulk collection` section holds most of the screens, not just collection.

| Area | Functions |
| --- | --- |
| Storage (IndexedDB, device settings) | `run` `saveWork` `removeWork` `saveNote` `removeNote` `locked` `load` `store` |
| DOM helpers, dialogs | `h` `button` `link` `header` `go` `toast` `vanish` `svgEl` `icon` `showDialog` `ask` `leave` `fadeMore` |
| Settings | `applySettings` `setSetting` `settingsPanel` |
| Shared list parts | `coverImage` `resumePoint` `workRow` `backupSection` |
| Collection (crawler server connection) | `collectorRequest` `explainError` `importCollected` `collectScreen` |
| Library screen | `openMenu` `libraryScreen` `shelfHeader` |
| Note list and view | `notesScreen` `noteRow` `notePreview` `noteText` |
| Relationship map | `mapScreen` |
| Note editing | `noteForm` |
| Works, episodes | `workScreen` `workForm` `shrinkImage` `episodeForm` `episodeList` |
| Reading | `readScreen` `createPager` |
| Search | `searchScreen` `keywordTable` `tabFor` `episodeText` |
| Receiving shares from other apps | `shareScreen` `sharedItems` `removeShared` |
| Router | `render` `relayout` |
| File export | `exportBackup` |
| Sync, app side | `syncDb` `syncedStore` `syncConfig` `syncNow` `libraryChanged` `showSyncText` |
| Lock | `enterApp` `lockScreen` `passphraseScreen` |
| Start, new version | `applyUpdate` |

## Other app files

| File | Contents |
| --- | --- |
| `lib.js` | Pure logic: `splitEpisodes` `decodeText` `searchLibrary` `mergeWorks` `followFileOrder` `isBackup` `newCollected` `collectedWork`, screen change direction `visit`, title handling `titlesMatch` `plainTitle` `sortedByNumber`, page math for the reader |
| `sync.js` | Merging `choose` `mergeWork` `mergeLibrary` `mergeNotes` `mergeProgress`, GitHub `githubApi` `blobSha` `syncOnce` |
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
| `crawler.py` | Browser, access checks, profile choice `crawl` `browser_session` `validate_url` `guarded_proxy` `navigate` `recognize` `read_unregistered` `restriction_signal`, page reading entry points `extract_episodes` `extract_book_info` `extract_content` `oldest_first`, saved login `login_allowed` `saved_login` |
| `detector.py` | Profile choice by DOM signatures `detect_site` `THRESHOLD` |
| `adapters/` | Site profiles: shared reading `base.py`, `primary.py`, `novel.py`, unregistered pages `generic.py` (`recognize_generic`) |
| `engines/` | DOM querying: `locator.py`, `browser_debugger.py` (hosts in `CRAWLER_DEBUGGER_HOSTS` only), choice `engine_for` |
| `login.py` | Opens a browser for signing in |
| `test_*.py` | Tests for the module of the same name; `test_sites.py` covers profiles, detection and engines with `fixtures/` |
