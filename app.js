const app = document.getElementById('app');
const txtInput = document.getElementById('txt-input');
const backupInput = document.getElementById('backup-input');

// ---------- storage ----------

const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('my-library', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('works', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(mode, action) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('works', mode);
    const req = action(tx.objectStore('works'));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
const allWorks = () => run('readonly', s => s.getAll());
const getWork = id => run('readonly', s => s.get(id));
const saveWork = work => run('readwrite', s => s.put(work));
const removeWork = id => run('readwrite', s => s.delete(id));

// Small per-device values: settings, reading position, unsaved drafts.
const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const store = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not essential */ }
};
const drop = key => {
  try { localStorage.removeItem(key); } catch { /* not essential */ }
};

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- DOM ----------

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(c => c !== null && c !== false));
  return el;
}
const button = (label, onclick, className = '') => h('button', { type: 'button', textContent: label, onclick, className });
const link = (label, href, className = 'button') => h('a', { textContent: label, href, className });
const header = (title, back, ...extra) => h('header', {}, back ? link('‹', back) : null, h('h1', { textContent: title }), ...extra);
const go = hash => { location.hash = hash; };

function toast(message) {
  const el = h('div', { className: 'toast', textContent: message, role: 'status' });
  document.body.append(el);
  setTimeout(() => el.remove(), 2500);
}

// ---------- settings ----------

const FONTS = {
  pretendard: ['프리텐다드', '"App Pretendard"'],
  sandoll: ['산돌고딕 네오 (아이폰)', '"Apple SD Gothic Neo"'],
  nanum: ['나눔고딕', '"App Nanum Gothic"'],
  neo: ['나눔스퀘어 네오', '"App NanumSquare Neo"'],
};
const settings = { size: 14, font: 'pretendard', ...load('settings', {}) };

function applySettings() {
  const style = document.documentElement.style;
  style.setProperty('--size', settings.size + 'px');
  style.setProperty('--font', (FONTS[settings.font] ?? FONTS.pretendard)[1]);
}
function setSetting(patch) {
  Object.assign(settings, patch);
  store('settings', settings);
  applySettings();
}

// ---------- screens ----------

async function libraryScreen() {
  const works = (await allWorks()).sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }));
  const list = h('ul', {}, ...works.map(w => h('li', {}, h('a', { href: '#/work/' + w.id },
    w.title,
    h('small', { textContent: [w.platform, `${w.episodes.length}개 회차`].filter(Boolean).join(' · ') })))));

  return [
    header('내 서재'),
    h('div', { className: 'row' }, link('+ 새 작품', '#/new', 'button primary grow')),
    works.length ? list : h('p', { className: 'hint', textContent: '아직 작품이 없습니다. "새 작품"을 눌러 시작하세요. 백업 파일이 있다면 아래에서 복원할 수 있습니다.' }),
    h('div', { className: 'row' }, button('백업 내보내기', exportBackup), button('백업 복원', () => backupInput.click())),
    h('p', { className: 'hint', textContent: '글은 이 휴대전화에만 저장됩니다. 앱이나 브라우저 데이터를 지우면 함께 사라지니, 글을 추가한 뒤에는 백업 파일을 내보내 다른 곳에도 보관하세요.' }),
  ];
}

function workForm(work) {
  const title = h('input', { type: 'text', id: 'title', value: work?.title ?? '', required: true });
  const platform = h('input', { type: 'text', id: 'platform', value: work?.platform ?? '', placeholder: '예: 웹소설 사이트, 개인 메모' });
  const form = h('form', {},
    h('label', { htmlFor: 'title', textContent: '작품 제목' }), title,
    h('label', { htmlFor: 'platform', textContent: '연재처 (선택)' }), platform,
    h('div', { className: 'row' }, h('button', { className: 'primary grow', textContent: '저장' })));
  form.onsubmit = async event => {
    event.preventDefault();
    if (!title.value.trim()) return toast('제목을 입력하세요.');
    const saved = { id: newId(), episodes: [], ...work, title: title.value.trim(), platform: platform.value.trim() };
    await saveWork(saved);
    navigator.storage?.persist?.();
    location.replace('#/work/' + saved.id);
  };
  return [header(work ? '작품 정보 수정' : '새 작품', work ? '#/work/' + work.id : '#/'), form];
}

function workScreen(work) {
  const lastId = load('last:' + work.id, null);
  const resume = work.episodes.find(e => e.id === lastId) ?? work.episodes[0];

  return [
    header(work.title, '#/', link('수정', '#/rename/' + work.id)),
    resume ? h('div', { className: 'row' }, link(lastId ? '이어 읽기' : '처음부터 읽기', `#/read/${work.id}/${resume.id}`, 'button primary grow')) : null,
    h('div', { className: 'row' },
      link('붙여넣어 추가', '#/add/' + work.id, 'button grow'),
      button('TXT 파일 추가', () => { txtInput.dataset.work = work.id; txtInput.click(); }, 'grow')),
    h('ul', {}, ...work.episodes.map(e => h('li', {}, h('a', {
      href: `#/read/${work.id}/${e.id}`,
      className: e.id === lastId ? 'current' : '',
    }, e.title, h('small', { textContent: `${e.text.length.toLocaleString()}자` }))))),
    h('div', { className: 'row' }, button('작품 삭제', async () => {
      if (!confirm(`"${work.title}"과 ${work.episodes.length}개 회차를 삭제할까요? 되돌릴 수 없습니다.`)) return;
      await removeWork(work.id);
      go('#/');
    })),
  ];
}

function episodeForm(work, episode) {
  const draftKey = `draft:${work.id}:${episode?.id ?? 'new'}`;
  const draft = load(draftKey, null);
  const title = h('input', { type: 'text', id: 'title', value: draft?.title ?? episode?.title ?? '', placeholder: `${work.episodes.length + 1}화` });
  const text = h('textarea', { id: 'text', value: draft?.text ?? episode?.text ?? '', placeholder: '여기에 본문을 붙여넣으세요.' });
  const keepDraft = () => store(draftKey, { title: title.value, text: text.value });
  title.oninput = text.oninput = keepDraft;

  async function save() {
    if (!text.value.trim()) { toast('본문이 비어 있습니다.'); return false; }
    const fresh = await getWork(work.id);
    let added = [{ id: episode?.id ?? newId(), title: title.value.trim() || title.placeholder, text: text.value.replace(/\r\n?/g, '\n').trimEnd() }];
    if (episode) {
      fresh.episodes = fresh.episodes.map(e => e.id === episode.id ? added[0] : e);
    } else {
      const parts = splitEpisodes(text.value);
      if (parts.length > 1 && confirm(`회차 제목이 여러 개 보입니다. ${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}\n\n"취소"를 누르면 한 회차로 저장합니다.`)) {
        added = parts.map(p => ({ id: newId(), ...p }));
      }
      fresh.episodes.push(...added);
    }
    await saveWork(fresh);
    drop(draftKey);
    return true;
  }

  const back = episode ? `#/read/${work.id}/${episode.id}` : '#/work/' + work.id;
  return [
    header(episode ? '회차 수정' : '회차 추가', back),
    draft ? h('p', { className: 'hint', textContent: '저장하지 않은 내용을 불러왔습니다.' }) : null,
    h('label', { htmlFor: 'title', textContent: '회차 제목' }), title,
    h('label', { htmlFor: 'text', textContent: '본문' }), text,
    h('div', { className: 'row' },
      button('저장', async () => { if (await save()) location.replace(back); }, 'primary grow'),
      episode ? null : button('저장하고 다음 회차', async () => {
        if (await save()) { await render(); toast('저장했습니다.'); }
      }, 'grow'),
      draft ? button('임시 내용 버리기', () => { drop(draftKey); render(); }) : null),
  ];
}

function readScreen(work, episode) {
  const index = work.episodes.indexOf(episode);
  const step = offset => {
    const target = work.episodes[index + offset];
    const b = button(offset < 0 ? '‹ 이전 화' : '다음 화 ›', () => location.replace(`#/read/${work.id}/${target?.id}`), 'grow');
    b.disabled = !target;
    return b;
  };
  store('last:' + work.id, episode.id);

  return [
    header(episode.title, '#/work/' + work.id),
    h('div', { className: 'row' },
      button('가−', () => setSetting({ size: Math.max(11, settings.size - 1) })),
      button('가+', () => setSetting({ size: Math.min(28, settings.size + 1) })),
      h('select', { ariaLabel: '글꼴', className: 'grow', onchange: event => setSetting({ font: event.target.value }) },
        ...Object.entries(FONTS).map(([key, [label]]) => h('option', { value: key, textContent: label, selected: key === settings.font })))),
    h('article', { textContent: episode.text }),
    h('div', { className: 'row' }, step(-1), step(1)),
    h('div', { className: 'row' },
      link('이 회차 수정', `#/edit/${work.id}/${episode.id}`),
      button('이 회차 삭제', async () => {
        if (!confirm(`"${episode.title}"을 삭제할까요? 되돌릴 수 없습니다.`)) return;
        const fresh = await getWork(work.id);
        fresh.episodes = fresh.episodes.filter(e => e.id !== episode.id);
        await saveWork(fresh);
        location.replace('#/work/' + work.id);
      })),
  ];
}

// ---------- router and reading position ----------

let reading = null; // episode id while the reader is open
let renderSeq = 0;

const ratio = () => {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? scrollY / max : 0;
};
const savePosition = () => { if (reading) store('pos:' + reading, ratio()); };

let scrollTimer;
addEventListener('scroll', () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(savePosition, 200);
}, { passive: true });
addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', savePosition);

async function render() {
  const seq = ++renderSeq;
  clearTimeout(scrollTimer);
  reading = null;
  const [, screen = '', workId, episodeId] = location.hash.split('/');
  const work = workId ? await getWork(workId) : null;
  const episode = work?.episodes.find(e => e.id === episodeId);

  let nodes;
  if (screen === 'new') nodes = workForm();
  else if (screen === 'rename' && work) nodes = workForm(work);
  else if (screen === 'work' && work) nodes = workScreen(work);
  else if (screen === 'add' && work) nodes = episodeForm(work);
  else if (screen === 'edit' && episode) nodes = episodeForm(work, episode);
  else if (screen === 'read' && episode) nodes = readScreen(work, episode);
  else nodes = await libraryScreen();

  if (seq !== renderSeq) return;
  app.replaceChildren(...nodes.filter(Boolean));
  scrollTo(0, 0);
  if (screen === 'read' && episode) {
    scrollTo(0, load('pos:' + episode.id, 0) * (document.documentElement.scrollHeight - innerHeight));
    reading = episode.id;
  }
}

// The old screen is still in the DOM when this fires, so the position is still accurate.
addEventListener('hashchange', () => { savePosition(); render(); });

// ---------- files ----------

txtInput.onchange = async () => {
  const files = [...txtInput.files].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  txtInput.value = '';
  if (!files.length) return;
  try {
    const work = await getWork(txtInput.dataset.work);
    let count = 0;
    for (const file of files) {
      const text = decodeText(await file.arrayBuffer());
      if (!text.trim()) continue;
      const name = file.name.replace(/\.txt$/i, '');
      let parts = splitEpisodes(text);
      if (!(parts.length > 1 && confirm(`${file.name}: ${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}\n\n"취소"를 누르면 한 회차로 저장합니다.`))) {
        parts = [{ title: name, text: text.replace(/\r\n?/g, '\n').trimEnd() }];
      }
      work.episodes.push(...parts.map(p => ({ id: newId(), ...p })));
      count += parts.length;
    }
    await saveWork(work);
    await render();
    toast(`${count}개 회차를 추가했습니다.`);
  } catch (error) {
    alert('파일을 추가하지 못했습니다: ' + error.message);
  }
};

async function exportBackup() {
  const works = await allWorks();
  if (!works.length) return toast('백업할 작품이 없습니다.');
  const name = `my-library-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ app: 'my-library', works })], name, { type: 'application/json' });
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

backupInput.onchange = async () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!isBackup(data)) throw new Error('not a backup');
    const { changed, added } = mergeWorks(await allWorks(), data.works);
    for (const work of changed) await saveWork(work);
    await render();
    toast(changed.length ? `${added}개 회차를 복원했습니다.` : '새로 복원할 내용이 없습니다.');
  } catch {
    alert('이 앱의 백업 파일이 아니거나 파일이 손상되었습니다.');
  }
};

// ---------- start ----------

addEventListener('unhandledrejection', event => alert('저장하거나 불러오지 못했습니다: ' + event.reason?.message));
applySettings();
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
