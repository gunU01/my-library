# 코드 지도

고칠 곳을 찾을 때 이 표에서 이름을 고르고, `grep -n "이름" 파일`로 위치를 찾아 그 범위만 읽는다. 줄 번호는 금방 어긋나므로 적지 않는다.

## app.js

구역은 `// ---------- 이름 ----------` 주석으로 나뉜다. `bulk collection` 구역에는 수집 말고도 대부분의 화면이 들어 있다.

| 영역 | 함수 |
| --- | --- |
| 저장소(IndexedDB, 기기 설정) | `run` `saveWork` `removeWork` `saveNote` `removeNote` `locked` `load` `store` |
| DOM 도우미, 대화상자 | `h` `button` `link` `header` `go` `toast` `svgEl` `icon` `showDialog` `ask` |
| 설정 | `applySettings` `setSetting` `settingsPanel` |
| 목록 공통 | `coverImage` `resumePoint` `workRow` `backupSection` |
| 수집(크롤러 서버 연결) | `collectorRequest` `explainError` `importCollected` `undoImport` `collectScreen` |
| 서재 화면 | `openMenu` `libraryScreen` `shelfHeader` |
| 노트 목록과 보기 | `notesScreen` `noteRow` `notePreview` `noteText` |
| 관계 지도 | `mapScreen` |
| 노트 편집 | `noteForm` |
| 작품, 회차 | `workScreen` `workForm` `shrinkImage` `episodeForm` `episodeList` |
| 읽기 | `readScreen` `createPager` |
| 검색 | `searchScreen` `keywordTable` `tabFor` `episodeText` |
| 다른 앱에서 공유받기 | `shareScreen` `sharedItems` `removeShared` |
| 라우터 | `render` `relayout` |
| 파일 내보내기 | `exportBackup` |
| 동기화 화면 쪽 | `syncDb` `syncedStore` `syncConfig` `syncNow` `libraryChanged` `showSyncText` |
| 잠금 | `enterApp` `lockScreen` `passphraseScreen` |

## 그 밖의 앱 파일

| 파일 | 내용 |
| --- | --- |
| `lib.js` | 순수 로직: `splitEpisodes` `decodeText` `searchLibrary` `mergeWorks` `followFileOrder` `isBackup` `newCollected` `importRecord` `undoneImport`, 제목 처리 `titlesMatch` `plainTitle` `sortedByNumber`, 읽기 화면의 쪽 계산 |
| `sync.js` | 병합 `choose` `mergeWork` `mergeLibrary` `mergeNotes` `mergeProgress`, GitHub `githubApi` `blobSha` `syncOnce` |
| `seal.js` | 접근 키 잠금 `seal` `open` `isStrongPhrase` |
| `keywords.js` | 키워드 데이터 |
| `sw.js` | 오프라인 캐시, 공유받기 `receiveShare` |
| `style.css` `index.html` | 스타일, 진입 HTML과 Content-Security-Policy |

## crawler/

| 파일 | 내용 |
| --- | --- |
| `server.py` | FastAPI 진입점 `crawl_endpoint` |
| `jobs.py` | 작업 API와 실행 관리 `router` `Manager` |
| `collector.py` | 수집 흐름과 저장 `collect` `discover` `run_tasks` `Store` `export` |
| `crawler.py` | 브라우저, 접근 검사, 본문 추출 `crawl` `browser_session` `validate_url` `guarded_proxy` `extract_content` `restriction_signal` |
| `login.py` | 로그인용 브라우저 실행 |
| `test_*.py` | 같은 이름 모듈의 테스트 |
