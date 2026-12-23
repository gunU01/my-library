# Code map

To find what to change, pick a name from these tables, locate it with `grep -n "name" file` and read only that range. Line numbers are left out because they go stale quickly.

## app/

Screen code, loaded by `index.html` as plain scripts that share one global scope. The order matters
only for code that runs while loading. A new file goes into `index.html` and `FILES` in `sw.js`.

| File | Functions |
| --- | --- |
| `core.js` | Storage `run` `saveWork` `removeWork` `saveNote` `removeNote` `storedNotes` `changeNotes` `trashNotes` `allFolders` `saveFolder` `moveNotes` `deleteFolder` `locked` `load` `store`, DOM and dialogs `h` `button` `link` `iconed` `header` `go` `backLink` `toast` `vanish` `svgEl` `icon` `showDialog` `ask` `leave`, settings `applySettings` `setSetting` `settingsPanel`, list parts `coverImage` `resumePoint` `workRow` |
| `collect.js` | Crawler server connection `collectorRequest` `explainError` `importCollected` `collectScreen` |
| `library.js` | `openMenu` `libraryScreen` `shelfHeader` `backupSection` |
| `note-data.js` | Fixed data of the B shelf `REL_TYPES` `REL_DIRS` `legacyDir` `NOTE_KINDS` `FACTION_RELS` `NOTE_FORMS` `PLOT_TEMPLATES` |
| `notes.js` | `notesScreen` `folderRow` `askFolderName` `createFolder` `addToFolder` `folderNameOk` `noteRow` `notePreview` `noteText` `noteView`, trash and choosing `openNotesMenu` `trashScreen` `emptyOldTrash` `chooseBar` `chooseRow` `sheet` (frame of the choosing screen) |
| `rich.js` | Bold and color in notes `styled` `richBox` `selected` |
| `map.js` | `mapScreen` |
| `note-character.js` | Character part of the note editor `noteCharacter` |
| `note-factions.js` | A world's factions in the note editor `noteFactions` |
| `note-plot.js` | Plot board in the note editor `notePlot` |
| `note-form.js` | `noteForm` |
| `works.js` | `workScreen` `workForm` `shrinkImage` `episodeForm` |
| `reader.js` | `readScreen` `createPager` `turnGestures` `episodeList` |
| `search.js` | `searchScreen` `keywordTable` `tabFor` `fadeMore` `episodeText` |
| `files.js` | Shares from other apps `shareScreen` `sharedItems` `removeShared`, memo import `importNotes`, backup `exportBackup`, TXT and backup input handlers |
| `lock.js` | `enterApp` `lockScreen` `passphraseScreen` |
| `router.js` | `render` `screenNodes` `relayout` |
| `sync-ui.js` | `syncDb` `syncedStore` `localLabels` `syncConfig` `syncNow` `libraryChanged` `showSyncText` `disconnect` |
| `main.js` | Start `applyUpdate` |

## Other app files

| File | Contents |
| --- | --- |
| `lib.js` | Pure logic: `splitEpisodes` `decodeText` `searchLibrary` `mergeWorks` `followFileOrder` `isBackup` `isSafeId` `worldOf` `groupNotes` `newCollected` `collectedWork`, screen change direction `visit`, memo import `noteTitle` `planImport`, title handling `titlesMatch` `plainTitle` `sortedByNumber`, stored text and labels `cleanText` `dropTxt` `noteName` `tagLine`, note text marks `parseMarks` `writeMarks` `styleRuns` `plainStyle`, page math for the reader |
| `sync.js` | Merging `choose` `mergeWork` `mergeLibrary` `mergeNotes` `mergeProgress`, drafts `episodeMark` `changedSince`, GitHub `githubApi` `blobSha` `syncOnce` |
| `seal.js` | Access key locking `seal` `open` `isStrongPhrase` |
| `keywords.js` | General genres and keyword data, `applyLabels` (personal ones, synced from the private repository) |
| `sw.js` | Offline cache, receiving shares `receiveShare` |
| `android/` | Android shell around the app files: `MainActivity` (`asset` `receive` `deliver` `save`), `build.sh` |
| `ios/` | iPhone shell around the app files: `LibraryController` in `App.swift`, `build.sh` |
| `style.css` `index.html` | Styles, entry HTML and Content-Security-Policy |

## crawler/

| File | Contents |
| --- | --- |
| `server.py` | FastAPI entry point `crawl_endpoint` |
| `jobs.py` | Job API and run management `router` `Manager` |
| `collector.py` | Collection flow `collect` `discover` `run_tasks` `export` |
| `store.py` | SQLite storage of one job `Store` |
| `crawler.py` | Browser, access checks, profile choice `crawl` `browser_session` `validate_url` `guarded_proxy` `navigate` `recognize` `read_unregistered`, page reading entry points `extract_episodes` `extract_book_info` `extract_content` `oldest_first`, saved login `login_allowed` `saved_login`, data folder `private_folder`, CSV `save_csv` `csv_cell` |
| `walls.py` | Login, captcha and check screens `raise_wall` `login_wall` `captcha_wall` `defender_redirect` `restriction_signal` `access_wall` |
| `errors.py` | `CrawlError` |
| `diagnostics.py` | Which request was refused, and its masked log entry `record` `kind_of` `mask_url` `body_preview` |
| `detector.py` | Profile choice by DOM signatures `detect_site` `THRESHOLD` |
| `adapters/` | Site profiles: shared reading `base.py`, `primary.py`, `novel.py`, unregistered pages `generic.py` (`recognize_generic`) |
| `engines/` | DOM querying: `locator.py`, `browser_debugger.py` (hosts in `CRAWLER_DEBUGGER_HOSTS` only), choice `engine_for` |
| `login.py` | Opens a browser for signing in `save_login` |
| `test_*.py` | Tests for the module of the same name; `test_sites.py` covers profiles, detection and engines with `fixtures/` |
