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
const LINE_HEIGHTS = [1.35, 1.5, 1.65, 1.8, 2, 2.2];
const MARGINS = [6, 11, 16, 24, 32, 40]; // px on each side of the text
const PRESETS = {
  '촘촘': { size: 13, line: 0, margin: 1 },
  '기본': { size: 14, line: 0, margin: 2 },
  '큼직': { size: 18, line: 2, margin: 2 },
};
const settings = { ...PRESETS['기본'], font: 'pretendard', wrap: 'keep-all', ...load('settings', {}) };

function applySettings() {
  const style = document.documentElement.style;
  style.setProperty('--size', settings.size + 'px');
  style.setProperty('--font', (FONTS[settings.font] ?? FONTS.pretendard)[1]);
  style.setProperty('--line', LINE_HEIGHTS[settings.line]);
  style.setProperty('--pad', MARGINS[settings.margin] + 'px');
  style.setProperty('--wrap', settings.wrap);
}
function setSetting(patch) {
  Object.assign(settings, patch);
  store('settings', settings);
  applySettings();
}

function settingsPanel() {
  const updates = [];
  const refresh = () => updates.forEach(update => update());
  const apply = patch => { setSetting(patch); refresh(); };
  const line = (name, ...controls) => h('div', { className: 'setting' }, h('span', { textContent: name }), h('div', {}, ...controls));

  const stepper = (name, key, min, max, show) => {
    const value = h('output', {});
    const minus = button('−', () => apply({ [key]: Math.max(min, settings[key] - 1) }));
    const plus = button('+', () => apply({ [key]: Math.min(max, settings[key] + 1) }));
    minus.ariaLabel = name + ' 줄이기';
    plus.ariaLabel = name + ' 늘리기';
    updates.push(() => {
      value.textContent = show(settings[key]);
      minus.disabled = settings[key] <= min;
      plus.disabled = settings[key] >= max;
    });
    return line(name, value, minus, plus);
  };

  const choices = (name, key, options) => line(name, ...options.map(([id, label]) => {
    const b = button(label, () => apply({ [key]: id }), 'choice');
    updates.push(() => b.setAttribute('aria-pressed', settings[key] === id));
    return b;
  }));

  const panel = h('div', { className: 'panel', hidden: true },
    line('프리셋', ...Object.entries(PRESETS).map(([name, preset]) => button(name, () => apply(preset)))),
    stepper('글자크기', 'size', 11, 28, v => String(v)),
    stepper('줄간격', 'line', 0, LINE_HEIGHTS.length - 1, v => `${v + 1} / ${LINE_HEIGHTS.length}`),
    stepper('좌우여백', 'margin', 0, MARGINS.length - 1, v => `${v + 1} / ${MARGINS.length}`),
    choices('글꼴', 'font', Object.entries(FONTS).map(([key, [label]]) => [key, label])),
    choices('줄바꿈', 'wrap', [['keep-all', '단어단위'], ['break-all', '글자단위']]));
  refresh();
  return panel;
}

// ---------- screens ----------

function coverImage(work) {
  return work.cover
    ? h('img', { className: 'cover', src: work.cover, alt: '' })
    : h('span', { className: 'cover', textContent: work.title.slice(0, 1), ariaHidden: 'true' });
}

// Where "continue" goes: the last opened episode, or the first one.
function resumePoint(work) {
  const last = work.episodes.find(e => e.id === load('last:' + work.id, null));
  return { last, target: last ?? work.episodes[0] };
}

async function libraryScreen() {
  const readAt = w => load('readAt:' + w.id, 0);
  const works = (await allWorks()).sort((a, b) => readAt(b) - readAt(a) || a.title.localeCompare(b.title, 'ko', { numeric: true }));
  const shared = await sharedItems();

  const card = w => {
    const { last, target } = resumePoint(w);
    const seen = readAt(w) ? readAgo(readAt(w), Date.now()) : null;
    return h('li', { className: 'card' },
      h('a', { className: 'info', href: '#/work/' + w.id },
        coverImage(w),
        h('span', {},
          h('strong', { textContent: w.title }),
          h('small', { textContent: w.platform || '' }),
          h('small', { textContent: [seen, `${w.episodes.length}개 회차`].filter(Boolean).join(' · ') }))),
      target ? h('a', { className: 'resume', href: `#/read/${w.id}/${target.id}` },
        h('b', { textContent: last ? '이어보기 ›' : '첫화보기 ›' }),
        h('small', { textContent: target.title })) : null);
  };

  return [
    header('보관함', null, link('+ 새 작품', '#/new', 'button plain')),
    shared.length ? h('div', { className: 'row' }, link(`공유받은 글 ${shared.length}개`, '#/share', 'button primary grow')) : null,
    h('p', { className: 'hint', textContent: `${works.length}개` }),
    works.length ? h('ul', {}, ...works.map(card)) : h('p', { className: 'hint', textContent: '아직 작품이 없습니다. "새 작품"을 눌러 시작하세요. 백업 파일이 있다면 아래에서 복원할 수 있습니다.' }),
    h('div', { className: 'row' }, button('백업 내보내기', exportBackup), button('백업 복원', () => backupInput.click())),
    h('details', {}, h('summary', { textContent: '메모 가져오기와 저장 안내' }),
    h('p', { className: 'hint', textContent: '삼성 노트·메모: 안드로이드에서 Chrome으로 이 앱을 설치했다면, 메모 앱의 "공유"에서 "내 서재"를 고르세요. 삼성 노트는 "텍스트 파일" 형식으로 공유합니다. 아이폰 메모는 본문을 복사해 붙여넣으세요.' }),
    h('p', { className: 'hint', textContent: '글은 이 휴대전화에만 저장됩니다. 앱이나 브라우저 데이터를 지우면 함께 사라지니, 글을 추가한 뒤에는 백업 파일을 내보내 다른 곳에도 보관하세요.' })),
  ];
}

// Covers are shrunk before saving so the library stays light.
async function shrinkImage(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 480 / Math.max(image.width, image.height));
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function workForm(work) {
  const title = h('input', { type: 'text', id: 'title', value: work?.title ?? '', required: true });
  const intro = h('textarea', { id: 'intro', className: 'intro', value: work?.intro ?? '', placeholder: '줄거리를 적어주세요.' });
  const keywords = h('input', { type: 'text', id: 'keywords', value: work?.keywords ?? '', placeholder: '쉼표나 #으로 구분 (예: 판타지, 회귀)' });
  const platform = h('input', { type: 'text', id: 'platform', value: work?.platform ?? '', placeholder: '예: 웹소설 사이트, 개인 메모' });
  let cover = work?.cover ?? '';
  const preview = h('div', {});
  const showCover = () => preview.replaceChildren(coverImage({ cover, title: title.value || '?' }));
  const picker = h('input', { type: 'file', id: 'cover', accept: 'image/*', hidden: true, onchange: async () => {
    if (!picker.files[0]) return;
    try { cover = await shrinkImage(picker.files[0]); showCover(); } catch { alert('이미지를 읽을 수 없습니다.'); }
  } });
  showCover();
  const form = h('form', {},
    h('label', { textContent: '표지 (선택)' }),
    h('div', { className: 'coverpick' }, preview,
      button('표지 고르기', () => picker.click()),
      button('표지 빼기', () => { cover = ''; picker.value = ''; showCover(); }, 'plain'),
      picker),
    h('label', { htmlFor: 'title', textContent: '작품명' }), title,
    h('label', { htmlFor: 'intro', textContent: '작품소개 (줄거리)' }), intro,
    h('label', { htmlFor: 'keywords', textContent: '키워드' }), keywords,
    h('label', { htmlFor: 'platform', textContent: '연재처 (선택)' }), platform,
    h('div', { className: 'bottombar' }, h('div', {}, h('button', { className: 'primary grow', textContent: '저장' }))));
  form.onsubmit = async event => {
    event.preventDefault();
    if (!title.value.trim()) return toast('제목을 입력하세요.');
    const saved = { id: newId(), episodes: [], ...work, title: title.value.trim(), platform: platform.value.trim(), intro: intro.value.trim(), keywords: keywords.value.trim(), cover };
    await saveWork(saved);
    navigator.storage?.persist?.();
    location.replace('#/work/' + saved.id);
  };
  return [header(work ? '작품 정보 수정' : '새 작품', work ? '#/work/' + work.id : '#/'), form];
}

function workScreen(work) {
  const { last, target } = resumePoint(work);
  const tags = (work.keywords ?? '').split(/[,#]/).map(t => t.trim()).filter(Boolean);

  const episodeList = h('ul', {});
  const order = button('', () => { setSetting({ newestFirst: !settings.newestFirst }); fill(); }, 'plain');
  const fill = () => {
    order.textContent = settings.newestFirst ? '↓↑ 최신화부터' : '↓↑ 1화부터';
    const episodes = settings.newestFirst ? [...work.episodes].reverse() : work.episodes;
    episodeList.replaceChildren(...episodes.map(e => h('li', { className: e === last ? 'episode current' : 'episode' },
      h('a', { href: `#/read/${work.id}/${e.id}` },
        h('span', {}, h('strong', { textContent: e.title }),
          h('small', { textContent: [`${e.text.length.toLocaleString()}자`, e.added && new Date(e.added).toLocaleDateString('ko')].filter(Boolean).join(' · ') })),
        h('b', { textContent: '보기' })))));
  };
  fill();

  const episodesView = h('div', {},
    h('div', { className: 'row between' },
      link('+ 붙여넣기', '#/add/' + work.id, 'button grow'),
      button('+ TXT 파일', () => { txtInput.dataset.work = work.id; txtInput.click(); }, 'grow'),
      order),
    work.episodes.length ? episodeList : h('p', { className: 'hint', textContent: '아직 회차가 없습니다.' }));
  const infoView = h('div', { hidden: true },
    h('p', { className: 'summary', textContent: work.intro || '작품소개가 없습니다.' }),
    h('div', { className: 'tags' }, ...tags.map(t => h('span', { textContent: '#' + t }))),
    h('div', { className: 'row' }, link('작품 정보 수정', '#/rename/' + work.id), button('작품 삭제', async () => {
      if (!confirm(`"${work.title}"과 ${work.episodes.length}개 회차를 삭제할까요? 되돌릴 수 없습니다.`)) return;
      await removeWork(work.id);
      go('#/');
    })));

  const tabs = [['회차', episodesView], ['작품 정보', infoView]].map(([label, view], i) => {
    const tab = button(label, () => {
      tabs.forEach(t => t.setAttribute('aria-pressed', t === tab));
      episodesView.hidden = view !== episodesView;
      infoView.hidden = view !== infoView;
    }, 'tab');
    tab.setAttribute('aria-pressed', i === 0);
    return tab;
  });

  return [
    header('', '#/', link('수정', '#/rename/' + work.id, 'button plain')),
    h('div', { className: 'hero' },
      coverImage(work),
      h('div', {},
        h('h2', { textContent: work.title }),
        h('small', { textContent: [work.platform, `총 ${work.episodes.length}화`].filter(Boolean).join(' · ') }))),
    h('div', { className: 'tabs' }, ...tabs),
    episodesView,
    infoView,
    target ? h('div', { className: 'bottombar' },
      h('a', { className: 'button primary', href: `#/read/${work.id}/${target.id}` },
        h('span', {}, last ? '이어보기' : '첫화보기', h('small', { textContent: target.title })))) : null,
  ];
}

function episodeForm(work, episode) {
  const draftKey = `draft:${work.id}:${episode?.id ?? 'new'}`;
  const draft = load(draftKey, null);
  const initial = { ...episode, ...draft };
  const title = h('input', { type: 'text', id: 'title', className: 'subtitle', ariaLabel: '소제목', value: initial.title ?? '', placeholder: '소제목을 입력하세요.' });
  const text = h('textarea', { id: 'text', className: 'body', ariaLabel: '본문', value: initial.text ?? '', placeholder: '본문을 입력하거나 붙여넣으세요.' });
  const afterword = h('textarea', { id: 'afterword', className: 'afterword', value: initial.afterword ?? '', placeholder: '작품 후기를 입력하세요.' });
  const keepDraft = () => store(draftKey, { title: title.value, text: text.value, afterword: afterword.value });
  const count = h('small', { className: 'count' });
  const showCount = () => { count.textContent = `${text.value.length.toLocaleString()}자`; };
  showCount();
  title.oninput = afterword.oninput = keepDraft;
  text.oninput = () => { showCount(); keepDraft(); };

  async function save() {
    if (!text.value.trim()) { toast('본문이 비어 있습니다.'); return false; }
    const fresh = await getWork(work.id);
    const extra = { afterword: afterword.value.trim() };
    const fallback = `${fresh.episodes.length + 1}화`;
    let added = [{ id: episode?.id ?? newId(), title: title.value.trim() || episode?.title || fallback, added: episode ? episode.added : Date.now(), text: text.value.replace(/\r\n?/g, '\n').trimEnd(), ...extra }];
    if (episode) {
      fresh.episodes = fresh.episodes.map(e => e.id === episode.id ? added[0] : e);
    } else {
      const parts = splitEpisodes(text.value);
      if (parts.length > 1 && confirm(`회차 제목이 여러 개 보입니다. ${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}\n\n"취소"를 누르면 한 회차로 저장합니다.`)) {
        // The afterword belongs to the last episode of the pasted block.
        added = parts.map((p, i) => ({ id: newId(), added: Date.now(), ...p, afterword: i === parts.length - 1 ? extra.afterword : '' }));
      }
      fresh.episodes.push(...added);
    }
    await saveWork(fresh);
    drop(draftKey);
    return true;
  }

  const back = episode ? `#/read/${work.id}/${episode.id}` : '#/work/' + work.id;
  return [
    h('div', { className: 'topbar' }, header(episode ? '회차 수정' : '회차 추가', back)),
    draft ? h('div', { className: 'notice' },
      h('span', { textContent: '저장하지 않은 내용을 불러왔습니다.' }),
      button('버리기', () => { drop(draftKey); render(); }, 'plain')) : null,
    h('div', { className: 'sheet' }, title, text, count),
    h('div', { className: 'sheet' }, h('label', { htmlFor: 'afterword', className: 'section', textContent: '작품후기' }), afterword),
    h('div', { className: 'bottombar' }, h('div', {},
      episode ? null : button('저장 후 다음 회차', async () => {
        if (await save()) { await render(); toast('저장했습니다.'); }
      }, 'outline'),
      button('저장', async () => { if (await save()) location.replace(back); }, 'primary grow'))),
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
  store('readAt:' + work.id, Date.now());

  const panel = settingsPanel();
  const gear = button('⚙\uFE0E', () => {
    panel.hidden = !panel.hidden;
    gear.setAttribute('aria-expanded', !panel.hidden);
  }, 'gear');
  gear.ariaLabel = '읽기 설정';
  gear.setAttribute('aria-expanded', false);

  return [
    h('div', { className: 'topbar' }, header(episode.title, '#/work/' + work.id, gear), panel),
    h('article', { textContent: episode.text }),
    episode.afterword ? h('section', { className: 'note' }, h('strong', { textContent: '작품후기' }), h('p', { textContent: episode.afterword })) : null,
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

// ---------- shared from other apps ----------

// The service worker puts text shared from Samsung Notes or a memo app here.
async function sharedItems() {
  if (!('caches' in window)) return [];
  const cache = await caches.open('shared-inbox');
  const keys = [...await cache.keys()].sort((a, b) => a.url.localeCompare(b.url));
  return Promise.all(keys.map(async key => ({ key, ...await (await cache.match(key)).json() })));
}
const removeShared = async key => (await caches.open('shared-inbox')).delete(key);

async function shareScreen() {
  const items = await sharedItems();
  const item = items[0];
  if (!item) return [header('공유받은 글', '#/'), h('p', { className: 'hint', textContent: '공유받은 글이 없습니다.' })];
  const works = (await allWorks()).sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }));

  const choose = work => async () => {
    const draftKey = `draft:${work.id}:new`;
    if (load(draftKey, null) && !confirm('이 작품에 작성 중인 새 회차가 있습니다. 공유받은 글로 바꿀까요?')) return;
    store(draftKey, { title: item.title, text: item.text });
    // Keep the shared copy unless the draft really was stored.
    if (load(draftKey, null)?.text !== item.text) return alert('글이 너무 커서 옮기지 못했습니다. TXT 파일로 저장한 뒤 "TXT 파일 추가"를 사용하세요.');
    await removeShared(item.key);
    go('#/add/' + work.id);
  };

  return [
    header('공유받은 글', '#/'),
    items.length > 1 ? h('p', { className: 'hint', textContent: `${items.length}개 중 첫 번째 글입니다.` }) : null,
    h('p', { className: 'summary preview', textContent: [item.title, item.text.slice(0, 200)].filter(Boolean).join('\n') }),
    h('p', { className: 'hint', textContent: works.length ? '넣을 작품을 선택하세요. 확인하고 저장할 수 있습니다.' : '작품을 먼저 만드세요. 만든 뒤 내 서재 첫 화면에서 이 글을 다시 열 수 있습니다.' }),
    h('div', { className: 'row' }, ...works.map(w => button(w.title, choose(w), 'grow'))),
    h('div', { className: 'row' },
      link('+ 새 작품', '#/new'),
      button('이 글 버리기', async () => {
        if (!confirm('공유받은 글을 버릴까요? 원래 앱의 메모는 그대로 남습니다.')) return;
        await removeShared(item.key);
        await render();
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
  else if (screen === 'share') nodes = await shareScreen();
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
      work.episodes.push(...parts.map(p => ({ id: newId(), added: Date.now(), ...p })));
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
