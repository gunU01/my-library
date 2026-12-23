// ---------- GitHub sync, app side ----------

// What the phone and the repository agreed on last time lives in its own database.
const syncDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('my-library-sync', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('state');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function syncState(mode, action) {
  const db = await syncDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('state', mode);
    const req = action(tx.objectStore('state'));
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onabort = () => reject(tx.error);
  });
}

const keyed = items => Object.fromEntries(items.map(item => [item.id, item]));
// One object store as sync sees it: everything keyed by id.
const syncedStore = (name, all) => ({
  read: async () => keyed(await all()),
  apply: change => locked(async () => {
    const current = keyed(await all());
    const next = change(current);
    // One transaction: either the whole result is stored or nothing changes.
    await run('readwrite', s => {
      for (const id of new Set([...Object.keys(current), ...Object.keys(next)])) {
        if (Sync.same(current[id], next[id])) continue;
        if (next[id]) s.put(next[id]); else s.delete(id);
      }
      return s.count();
    }, name);
  }),
});
const localLibrary = syncedStore('works', allWorks);
const localNotes = syncedStore('notes', storedNotes);

// Where each work was last read lives in this device's own storage; sync carries it between devices.
const localProgress = {
  read: async () => Object.fromEntries((await workIds())
    .map(id => [id, { last: load('last:' + id, null), at: load('readAt:' + id, 0) }])
    .filter(([, p]) => p.last && p.at)),
  apply: async map => {
    for (const [id, p] of Object.entries(map)) { store('last:' + id, p.last); store('readAt:' + id, p.at); }
  },
};

// Personal genres and keywords. Only read from the repository, never written to it.
const localLabels = {
  missing: () => !load('labels', null),
  apply: value => { store('labels', value); applyLabels(value); keywordTab = Object.keys(KEYWORDS)[0]; },
};

const SYNC_PROBLEMS = {
  offline: '인터넷에 연결되면 올립니다.',
  token: '접속 키가 만료됐거나 삭제됐어요. 새 키로 설정을 다시 해야 해요.',
  permission: '접속 키에 이 저장소의 읽기와 쓰기 권한이 없어요.',
  missing: '저장소에 접근할 수 없어요. 키를 만들 때 my-library-data 저장소를 골랐는지 확인해 주세요.',
  public: '저장소가 공개 상태라 올리지 않았어요. 비공개 저장소를 사용해 주세요.',
  broken: '저장소의 작품 파일이 손상되어 동기화를 멈췄어요. 휴대전화의 글은 그대로입니다.',
  limit: 'GitHub 요청 한도를 넘었어요. 잠시 뒤 다시 시도합니다.',
  badId: '기기나 저장소에 id가 손상된 작품 또는 노트가 있어 동기화를 멈췄어요. 휴대전화의 글은 그대로입니다.',
  emptyRepo: '저장소가 비어 있어요. 저장소에 README 파일을 먼저 만들어 주세요.',
};

// The private repository is fixed. Its access key ships with the app only in locked form
// (sealed-key.js) and is opened on each device with the passphrase.
const SYNC_REPO = 'gunU01/my-library-data';
const syncConfig = () => load('sync', null);
const syncNote = () => syncConfig() ? '\n동기화한 다른 기기에서도 삭제됩니다.' : '';

async function syncText() {
  if (!syncConfig()) return '';
  const status = load('syncStatus', {});
  const when = status.at ? `마지막 동기화: ${new Date(status.at).toLocaleString('ko')}` : '아직 동기화하지 못했어요.';
  if (syncing) return '동기화하는 중이에요.';
  const state = await syncState('readonly', s => s.get('last'));
  const waiting = !Sync.same(keyed(await allWorks()), state?.works ?? {})
    || (state?.notes !== undefined || (await storedNotes()).length) && !Sync.same(keyed(await storedNotes()), state?.notes ?? {});
  const problem = status.error ? SYNC_PROBLEMS[status.error] ?? '동기화하지 못했어요. 잠시 뒤 다시 시도합니다.' : '';
  return [problem, waiting ? '아직 올리지 않은 변경이 있어요.' : '', when].filter(Boolean).join(' ');
}
async function showSyncText() {
  if (!document.querySelector('.sync-status')) return; // working it out reads the whole library
  const text = await syncText();
  for (const el of document.querySelectorAll('.sync-status')) el.textContent = text;
}

let syncing = null;
let syncAgain = false;
let idleSyncAt = 0; // when the last sync that had nothing to upload or download ended
let syncTimer;

function libraryChanged() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow({ edited: true }), 3000);
}

// Called by the timer, tab focus, coming online, the menu and an edit. Only an edit (`edited`) may ask
// for another run while one is going or right after an idle one; the rest would repeat the same work.
function syncNow(options) {
  const edited = options?.edited === true;
  if (!unlocked || !syncConfig()) return Promise.resolve();
  if (syncing) { syncAgain ||= edited; return syncing; }
  if (!edited && Date.now() - idleSyncAt < 5000) return Promise.resolve();
  syncing = (async () => {
    // Wait one tick so that `syncing` is assigned before anything can reach `finally`.
    await null;
    try {
      do {
        syncAgain = false;
        const config = syncConfig();
        if (!config) return;
        if (!navigator.onLine) throw new Sync.SyncError('offline');
        const result = await Sync.syncOnce({
          api: Sync.githubApi(config.token),
          repo: SYNC_REPO,
          local: localLibrary,
          progress: localProgress,
          notes: localNotes,
          labels: localLabels,
          state: {
            load: () => syncState('readonly', s => s.get('last')),
            save: value => syncState('readwrite', s => s.put(value, 'last')),
          },
        });
        idleSyncAt = result.uploaded || result.downloaded ? 0 : Date.now();
        store('syncStatus', { at: Date.now() });
        // Do not redraw under someone who is reading, typing or answering a question.
        const screen = location.hash.split('/')[1] ?? '';
        if (result.downloaded && ['', 'work', 'notes'].includes(screen) && !document.querySelector('dialog[open]') && !document.activeElement?.matches('input, textarea, select')) await render();
      } while (syncAgain);
    } catch (error) {
      store('syncStatus', { ...load('syncStatus', {}), error: error.code ?? 'device' });
    } finally {
      syncing = null;
      showSyncText();
    }
  })();
  showSyncText();
  return syncing;
}

// Removes the access key from this device. Works, notes and the record of the last sync stay, so
// that connecting again does not bring back works that were deleted elsewhere.
async function disconnect() {
  if (!await ask('이 기기의 접속 키를 지울까요? 작품과 노트는 이 기기에 남고, 다시 연결하려면 암호 문장을 입력해야 해요.', { ok: '연결 해제', danger: true })) return;
  unlocked = false; // no new sync starts
  clearTimeout(syncTimer);
  await syncing; // a running sync finishes first, so it cannot write the status back
  for (const key of ['sync', 'syncStatus', 'unlocked']) drop(key);
  location.reload();
}

addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);
