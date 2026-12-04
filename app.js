const app = document.getElementById('app');
const txtInput = document.getElementById('txt-input');
const backupInput = document.getElementById('backup-input');

// ---------- storage ----------

const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('my-library', 2);
  req.onupgradeneeded = () => {
    for (const name of ['works', 'notes']) {
      if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
    }
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(mode, action, name = 'works') {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = action(tx.objectStore(name));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
const allWorks = () => run('readonly', s => s.getAll());
const workIds = () => run('readonly', s => s.getAllKeys()); // without reading any episode text
const getWork = id => run('readonly', s => s.get(id));
const saveWork = work => run('readwrite', s => s.put(work)).then(libraryChanged);
const removeWork = id => run('readwrite', s => s.delete(id)).then(libraryChanged);

// The B shelf: loose notes (plot, world, characters). They never mix with the finished works.
const allNotes = () => run('readonly', s => s.getAll(), 'notes');
const getNote = id => run('readonly', s => s.get(id), 'notes');
const saveNote = note => run('readwrite', s => s.put(note), 'notes').then(libraryChanged);
const removeNote = id => run('readwrite', s => s.delete(id), 'notes').then(libraryChanged);

// Sync writes in the background, so reading a work and saving it back must not be interrupted.
// Never wait for the user while holding this.
const locked = task => navigator.locks ? navigator.locks.request('library', task) : task();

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
// Korean order with numbers read as numbers. One collator, because making one per comparison is slow.
const compareNames = new Intl.Collator('ko', { numeric: true }).compare;
const byTitle = (a, b) => compareNames(a.title, b.title);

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
  document.querySelectorAll('.toast').forEach(old => old.remove());
  const el = h('div', { className: 'toast', textContent: message, role: 'status' });
  document.body.append(el);
  setTimeout(() => vanish(el), 2500);
}

// ---------- motion ----------

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.2,.7,.2,1)';

// Folding sections (<details>) slide open and shut instead of jumping.
addEventListener('click', event => {
  const summary = event.target.closest?.('summary');
  if (!summary || still()) return;
  event.preventDefault();
  const box = summary.parentElement;
  const from = box.offsetHeight;
  const opening = !box.open || box.dataset.shutting === 'true';
  box.getAnimations().forEach(slide => slide.cancel());
  box.open = true;
  box.dataset.shutting = !opening;
  const to = opening ? box.offsetHeight : summary.offsetHeight + box.offsetHeight - box.clientHeight;
  box.style.overflow = 'hidden';
  box.animate({ height: [from + 'px', to + 'px'] }, { duration: 240, easing: EASE }).onfinish = () => {
    box.open = opening;
    box.style.overflow = '';
    delete box.dataset.shutting;
  };
});

// A tapped chip gives a little pop. Most are rebuilt by the tap, so it is found again by its words.
addEventListener('click', event => {
  const hit = event.target.closest?.('button.word, button.choicebox');
  if (!hit || still()) return;
  const alike = () => [...document.querySelectorAll('button.' + hit.classList[0])].filter(b => b.textContent === hit.textContent);
  const at = alike().indexOf(hit);
  requestAnimationFrame(() => alike()[at]?.animate({ scale: [.88, 1.07, 1] }, { duration: 260, easing: EASE }));
}, true);

// Lets something leave before it is removed: a card folds up, a chip shrinks away.
async function leave(el) {
  if (still()) return;
  el.inert = true; // no second tap while it goes
  const chip = el.matches('.chip');
  if (!chip) el.style.overflow = 'hidden';
  await el.animate(chip ? { opacity: [1, 0], scale: [1, .7] }
    : [{ height: el.offsetHeight + 'px', opacity: 1 }, { height: 0, minHeight: 0, opacity: 0, marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, borderWidth: 0 }],
  { duration: chip ? 160 : 220, easing: 'ease', fill: 'forwards' }).finished;
}

// The line under the chosen tab slides over from the tab it was under.
addEventListener('click', event => {
  const hit = event.target.closest?.('button.tab, button.genre');
  if (!hit || still()) return;
  const all = () => [...document.querySelectorAll('button.' + hit.classList[0])];
  const before = all().find(b => b.getAttribute('aria-pressed') === 'true');
  if (!before || before === hit) return;
  const from = before.getBoundingClientRect();
  const at = all().indexOf(hit);
  let frames = 30; // some screens are rebuilt a moment after the tap
  const slide = () => {
    const tab = all()[at];
    if (tab?.getAttribute('aria-pressed') !== 'true') return --frames && requestAnimationFrame(slide);
    const to = tab.getBoundingClientRect();
    tab.animate({ transform: [`translateX(${from.left - to.left}px) scaleX(${from.width / to.width})`, 'none'] },
      { duration: 260, easing: EASE, pseudoElement: '::after' });
  };
  requestAnimationFrame(slide);
}, true);

// Fades something out, then removes it.
async function vanish(el) {
  if (!still()) {
    el.inert = true;
    await el.animate({ opacity: [1, 0] }, { duration: 200, easing: 'ease', fill: 'forwards' }).finished;
  }
  el.remove();
}

// Small line icons drawn for this app.
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 7h16M4 12h16M4 17h16',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.500 6.500l4 4',
  list: 'M9 6.500h11M9 12h11M9 17.500h11M4.500 6.500h.010M4.500 12h.010M4.500 17.500h.010',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3',
  sync: 'M19 8.500A7.500 7.500 0 0 0 5.500 9M5 4.500V9h4.500M5 15.500a7.500 7.500 0 0 0 13.500-.5M19 19.500V15h-4.500',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
  save: 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14',
  restore: 'M12 15V4M7.500 8.500L12 4l4.500 4.500M5 19.500h14',
};
// h() for SVG, where everything is set as an attribute.
function svgEl(tag, attrs = {}, ...kids) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}
const icon = name => svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'icon' }, svgEl('path', { d: ICONS[name] }));

// Opens a dialog that closes on a tap outside it and leaves the page once closed.
function showDialog(dialog, closed) {
  dialog.onclick = event => { if (event.target === dialog) dialog.close(''); };
  dialog.onclose = () => {
    closed?.();
    // The answer is handled at once; the element goes only after it has slid out.
    Promise.allSettled(dialog.getAnimations().map(a => a.finished)).then(() => dialog.remove());
  };
  document.body.append(dialog);
  dialog.showModal();
}

// A confirmation sheet that rises from the bottom. Resolves true only for the confirm button.
function ask(message, { ok = '확인', cancel = '취소', danger = false } = {}) {
  return new Promise(resolve => {
    const dialog = h('dialog', { className: 'ask' });
    dialog.append(h('div', {},
      h('p', { textContent: message }),
      h('div', { className: 'row' },
        button(cancel, () => dialog.close(''), 'grow'),
        button(ok, () => dialog.close('ok'), danger ? 'danger grow' : 'primary grow'))));
    showDialog(dialog, () => resolve(dialog.returnValue === 'ok'));
  });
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
  '촘촘': { size: 12, line: 0, margin: 1 },
  '기본': { size: 13, line: 0, margin: 2 },
  '큼직': { size: 17, line: 2, margin: 2 },
};
const saved = load('settings', {});
const settings = { ...PRESETS['기본'], font: 'pretendard', wrap: 'keep-all', spread: 'auto', ...saved };
if (!saved.compact) {
  if (saved.size) settings.size = saved.size - 1;
  settings.compact = true;
}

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
  relayout();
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
    stepper('글자크기', 'size', 10, 28, v => String(v)),
    stepper('줄간격', 'line', 0, LINE_HEIGHTS.length - 1, v => `${v + 1} / ${LINE_HEIGHTS.length}`),
    stepper('좌우여백', 'margin', 0, MARGINS.length - 1, v => `${v + 1} / ${MARGINS.length}`),
    choices('글꼴', 'font', Object.entries(FONTS).map(([key, [label]]) => [key, label])),
    choices('줄바꿈', 'wrap', [['keep-all', '단어단위'], ['break-all', '글자단위']]),
    choices('넓은 화면', 'spread', [['auto', '두 쪽 보기'], ['off', '한 쪽 보기']]));
  refresh();
  return panel;
}

// ---------- screens ----------

// Works without a picture get a cover that looks like a book, with the title set on it.
function coverImage(work) {
  if (work.cover) return h('img', { className: 'cover', src: work.cover, alt: '' });
  const tone = [...work.title].reduce((sum, ch) => sum + ch.codePointAt(0), 0) % 5;
  return h('span', { className: `cover book tone${tone}`, ariaHidden: 'true' }, h('span', { textContent: work.title }));
}

// Where "continue" goes: the last opened episode, or the first one.
function resumePoint(work) {
  const last = work.episodes.find(e => e.id === load('last:' + work.id, null));
  return { last, target: last ?? work.episodes[0] };
}

// One row per work: cover, what it is, and where to continue.
function workRow(w) {
  const { last, target } = resumePoint(w);
  const readAt = load('readAt:' + w.id, 0);
  return h('li', { className: 'work' },
    h('a', { className: 'info', href: '#/work/' + w.id },
      coverImage(w),
      h('span', { className: 'about' },
        h('strong', { textContent: w.title }),
        h('small', { textContent: w.author || w.platform || genresOf(w).join(', ') }),
        h('small', { textContent: readAt ? readAgo(readAt, Date.now()) : '읽기 전' }))),
    target ? h('a', { className: 'resume', href: `#/read/${w.id}/${target.id}` },
      h('b', { textContent: last ? '이어보기 ›' : '첫화보기 ›' }),
      h('small', { textContent: target.title })) : null);
}

const backupMark = (works, notes) => JSON.stringify(works).length + (notes.length ? JSON.stringify(notes).length : 0);

function backupSection(works, notes, closeMenu) {
  const done = load('backup', null);
  const current = backupMark(works, notes);
  const state = !works.length && !notes.length ? '백업할 작품이 아직 없습니다.'
    : !done ? '아직 백업한 적이 없습니다.'
    : `마지막 백업은 ${new Date(done.at).toLocaleDateString('ko')}입니다.${done.mark === current ? '' : ' 그 뒤에 바뀐 글이 있습니다.'}`;
  const action = (name, title, onclick) => {
    const b = button('', onclick, 'menuitem');
    b.append(icon(name), title);
    return b;
  };
  const exportButton = action('save', '백업 내보내기', () => { closeMenu(); exportBackup(); });

  const collect = link('', '#/collect', 'button menuitem');
  collect.append(icon('list'), '대량 수집 (PC)');

  return h('section', { className: 'backup' },
    collect,
    exportButton,
    action('restore', '백업 복원', () => { closeMenu(); backupInput.click(); }),
    h('p', { className: 'hint', textContent: `${state} 복원할 때 내용이 다른 회차는 바꾸기 전에 물어봅니다.` }));
}

// The crawler server runs on this computer.
const CRAWLER_API_URL = (globalThis.CRAWLER_API_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '');

// ---------- bulk collection (needs the crawler server on this computer) ----------

// The server reports "code: message". These codes get a plain explanation; null keeps the server's own message.
const COLLECT_ERRORS = {
  login_required: null,
  session_expired: null,
  defender_redirect: '사이트가 확인 화면으로 보냈습니다. 몇 번 시간을 두고 다시 확인했지만 계속되어 멈췄습니다. 잠시 뒤 다시 시작하세요.',
  captcha_required: null,
  selector_timeout: '회차 목록이나 본문을 찾지 못했습니다. 작품 페이지 주소가 맞는지 확인하세요. 사이트 구조가 바뀌었을 수도 있습니다.',
  empty_content: '회차 목록이나 본문이 비어 있습니다. 작품 페이지 주소가 맞는지 확인하세요.',
  access_denied: '사이트가 접근을 막았습니다. 로그인이 필요한 작품인지 확인하세요.',
  navigation_error: '페이지를 열지 못했습니다. 인터넷 연결을 확인하고 다시 시작하세요.',
  operation_timeout: '시간이 너무 오래 걸려 멈췄습니다. 다시 시작하면 이어받습니다.',
  http_error: '사이트가 오류 응답을 보냈습니다. 잠시 뒤 다시 시작하세요.',
};
// A block message ends with the moment it happened, which stays when the rest is replaced.
function explainError(text) {
  const at = / \(차단 시각 [\d: -]+\)$/.exec(text)?.[0] ?? '';
  const message = text.slice(0, text.length - at.length);
  const [, code, rest] = /^(\w+): ([\s\S]*)$/.exec(message) ?? [];
  return (Object.hasOwn(COLLECT_ERRORS, code) ? COLLECT_ERRORS[code] ?? rest : message) + at;
}

const COLLECT_REASONS = {
  finished: '목록의 회차를 모두 처리했습니다.',
  limit_reached: '정한 수만큼 수집했습니다.',
  interrupted: '중단했습니다. 시작을 누르면 이어받습니다.',
  blocked: '접근 제한이 감지되어 멈췄습니다.',
  session_expired: '저장된 로그인이 만료되어 멈췄습니다.',
  repeated_failures: '연속으로 실패해 멈췄습니다.',
  discovery_failed: '회차 목록을 찾지 못했습니다.',
  browser_error: '수집용 브라우저에서 오류가 났습니다.',
  error: '수집을 실행하지 못했습니다.',
};

async function collectorRequest(action, body) {
  let response;
  try {
    response = await fetch(`${CRAWLER_API_URL}/jobs/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000), cache: 'no-store', credentials: 'omit'
    });
  } catch {
    throw Object.assign(new Error('이 컴퓨터의 수집 서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.'), { offline: true });
  }
  const data = await response.json().catch(() => null);
  if (response.status === 404) throw new Error('수집 서버가 예전 버전입니다. 서버를 다시 시작하세요.');
  if (!response.ok || !data) throw new Error(data?.detail?.message ?? `HTTP ${response.status}`);
  return data;
}

// Everything is fetched first, then saved at once: a failed request never leaves half an import.
// A different work title on the page than in the library is probably the wrong target. The reader is
// asked through `confirm`; without it (the automatic import) the import stops with an error instead.
async function importCollected(url, workId, title, confirm = null) {
  const items = [];
  let after = 0, page, info = null;
  do {
    page = await collectorRequest('results', { url, after });
    items.push(...page.items);
    info = info ?? page.info ?? null; // the work's summary and keywords, once the collector has read them
    after = page.next;
  } while (page.more);
  if (!items.length) return { count: 0 };
  if (workId && info?.title) {
    const target = await getWork(workId);
    if (target && !titlesMatch(target.title, info.title)) {
      const message = `이 주소의 작품은 "${info.title}"인데 선택한 작품은 "${target.title}"입니다. 다른 작품의 회차가 섞일 수 있습니다.`;
      if (!confirm) throw new Error(message);
      if (!await confirm(message)) return { count: 0, declined: true };
    }
  }
  return locked(async () => {
    // A new work is named by the reader, or else by the title on the work's page.
    const name = plainTitle(title || info?.title || '');
    const known = workId ? null : collectedWork(await allWorks(), items);
    if (!workId && !known && !name) throw new Error('새 작품 이름을 입력하세요. 작품 페이지에서 제목을 가져오지 못했습니다.');
    const work = workId ? await getWork(workId)
      : known ?? { id: newId(), title: name, platform: '', intro: '', keywords: '', cover: '', genre: '', author: '', episodes: [] };
    if (!work) throw new Error('선택한 작품이 없습니다.');
    const episodes = newCollected(work.episodes, items, Date.now());
    const count = episodes.length - work.episodes.length;
    const patch = missingInfo(work, info, GENRES);
    // A re-sort alone changes nothing in the count, so the order is compared too.
    const reordered = episodes.some((e, i) => e !== work.episodes[i]);
    if (count || reordered || Object.keys(patch).length) await saveWork({ ...work, ...patch, episodes });
    return { count, reordered, workId: count || workId || known ? work.id : null, title: work.title };
  });
}

async function collectScreen() {
  const works = (await allWorks()).sort(byTitle);
  const form = load('collect', {});
  const remember = patch => store('collect', Object.assign(form, patch));
  const field = (id, props) => h('input', { type: 'text', id, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props });

  const url = field('collect-url', { inputMode: 'url', placeholder: '작품 페이지 주소 (https://...)', value: form.url ?? '' });
  const limit = field('collect-limit', { inputMode: 'numeric', value: form.limit ?? '3' });
  const name = field('collect-name', { placeholder: '새 작품 이름 (비우면 작품 페이지의 제목)', value: form.name ?? '' });
  const target = h('select', { id: 'collect-work' }, h('option', { value: '', textContent: '새 작품 만들기' }),
    ...works.map(w => h('option', { value: w.id, textContent: w.title })));
  target.value = works.some(w => w.id === form.workId) ? form.workId : '';
  const nameRow = h('div', { hidden: target.value !== '' }, h('label', { htmlFor: 'collect-name', textContent: '새 작품 이름' }), name);
  const bar = h('progress', { max: 100, value: 0, hidden: true, ariaLabel: '수집 진행률' });
  const message = h('p', { className: 'hint', role: 'status' });
  const detail = h('p', { className: 'hint' });
  const note = h('p', { className: 'hint' });
  const auto = h('input', { type: 'checkbox', id: 'collect-auto', checked: Boolean(form.auto) });
  let timer = 0, blocked = 0, busy = false, latest = 0, sent = 0, total = 0, importing = false;

  const address = () => url.value.trim();
  const show = data => {
    blocked = data.blocked;
    const goal = Math.min(data.limit ?? (Number(limit.value) || data.discovered), data.discovered);
    const percent = goal ? Math.min(100, Math.round(data.completed * 100 / goal)) : 0;
    // While the episode list is being read again, the stored rows are only the old ones, so a percentage would mislead.
    const listing = data.active && !data.pending && !data.running && data.completed < (data.limit ?? Number(limit.value));
    bar.hidden = !listing && !data.discovered;
    if (listing) bar.removeAttribute('value'); // indeterminate
    else bar.value = percent;
    const state = listing ? '회차 목록을 확인하는 중입니다.'
      : data.active ? '수집하는 중입니다.' : COLLECT_REASONS[data.reason] ?? (data.discovered ? '실행 중이 아닙니다.' : '아직 수집한 내용이 없습니다.');
    message.textContent = data.discovered
      ? `${state} 발견 ${data.discovered} · 제한 ${data.limit ?? limit.value} · 완료 ${data.completed} · 대기 ${data.pending} · 실패 ${data.failed} · 차단 ${data.blocked}${listing ? '' : ` · ${percent}%`}`
      : state;
    detail.textContent = !data.active && data.last_error ? `마지막 오류: ${explainError(data.last_error)}` : '';
    start.disabled = data.active;
    stop.disabled = !data.active;
    unblock.hidden = data.active || !data.blocked;
    importNew(data);
  };
  // Saved in batches of ten and once more when the job ends, so a synced library is not written for every episode.
  const importNew = async data => {
    if (!auto.checked || importing || !(data.completed - sent >= 10 || (!data.active && data.completed !== sent))) return;
    const asked = address(), workId = target.value, title = name.value.trim();
    importing = true;
    try {
      const result = await importCollected(asked, workId, title);
      if (asked !== address()) return;
      sent = data.completed;
      if (!workId && result.workId) { // the new work now exists: keep adding to it
        if (![...target.options].some(o => o.value === result.workId)) target.append(h('option', { value: result.workId, textContent: result.title }));
        target.value = result.workId;
        nameRow.hidden = true;
        remember({ workId: result.workId });
      }
      total += result.count;
      note.textContent = total ? `자동으로 ${total}개 회차를 서재에 넣었습니다.` : '';
      navigator.storage?.persist?.();
    } catch (error) {
      stopAuto(error.message);
    } finally {
      importing = false;
    }
  };
  const stopAuto = reason => {
    auto.checked = false;
    remember({ auto: false });
    note.textContent = `자동 넣기를 껐습니다. ${reason}`;
  };
  const refresh = async () => {
    clearTimeout(timer);
    const turn = ++latest; // an answer that arrives after a newer request or a new address is dropped
    if (!address()) return;
    let again = false;
    try {
      const data = await collectorRequest('status', { url: address() });
      if (turn !== latest) return;
      show(data);
      again = data.active;
    } catch (error) {
      if (turn !== latest) return;
      again = Boolean(error.offline); // keep checking until the server is back
      message.textContent = error.message;
      detail.textContent = '';
      start.disabled = false;
    }
    if (again) timer = setTimeout(() => { if (message.isConnected) refresh(); }, 2000);
  };
  const guarded = task => async () => {
    if (busy) return;
    if (!address()) return toast('주소를 입력하세요.');
    busy = true;
    try { await task(); } catch (error) { alert(error.message); } finally { busy = false; }
  };
  const begin = async unblocking => {
    const count = Number(limit.value);
    if (!Number.isInteger(count) || count < 1 || count > 1000) return toast('수집 제한은 1~1000 사이의 숫자입니다.');
    await collectorRequest('start', { url: address(), limit: count, unblock: unblocking });
    await refresh();
  };

  const start = button('시작 / 이어받기', guarded(() => begin(false)), 'primary grow');
  const stop = button('중단', guarded(async () => { await collectorRequest('stop', { url: address() }); await refresh(); }), 'grow');
  stop.disabled = true;
  const unblock = button('차단 해제 후 이어받기', guarded(async () => {
    if (await ask(`차단된 작업이 ${blocked}개 있습니다. 이 사이트에서 수집을 계속해도 되는지 확인했나요?`, { ok: '확인했고 계속하기' })) await begin(true);
  }));
  unblock.hidden = true;
  const importButton = button('완료한 회차를 서재에 넣기', guarded(async () => {
    const workId = target.value;
    importButton.disabled = true;
    try {
      const result = await importCollected(address(), workId, name.value.trim(), message => ask(message + '\n\n그래도 넣을까요?', { ok: '그래도 넣기' }));
      if (result.declined) return toast('넣지 않았습니다.');
      if (!result.count && result.reordered) return toast('회차 순서를 맞췄습니다.');
      if (!result.count) return toast('새로 넣을 회차가 없습니다.');
      remember({ workId: result.workId });
      navigator.storage?.persist?.();
      toast(`${result.count}개 회차를 넣었습니다.`);
      go('#/work/' + result.workId);
    } finally {
      importButton.disabled = false;
    }
  }), 'grow');

  url.oninput = () => {
    clearTimeout(timer);
    // A different address is a different job: do not keep the previous work selected.
    remember({ url: address(), workId: '', name: '' });
    target.value = name.value = '';
    nameRow.hidden = false;
    message.textContent = detail.textContent = '';
    bar.hidden = unblock.hidden = true;
    sent = total = 0;
    note.textContent = '';
    start.disabled = false;
    stop.disabled = true;
    latest++;
    if (address().startsWith('https://')) timer = setTimeout(() => { if (message.isConnected) refresh(); }, 700);
  };
  auto.onchange = () => {
    remember({ auto: auto.checked });
    if (auto.checked) refresh();
  };
  limit.oninput = () => remember({ limit: limit.value.trim() });
  name.oninput = () => remember({ name: name.value });
  target.onchange = () => { remember({ workId: target.value }); nameRow.hidden = target.value !== ''; };
  if (address()) refresh();

  return [
    header('대량 수집 (PC)', '#/'),
    h('p', { className: 'hint', textContent: '이 컴퓨터에서 켠 수집 서버가 필요합니다. 휴대전화에서는 쓸 수 없습니다. 수집과 저장이 허락된 글에만 사용하세요.' }),
    h('label', { htmlFor: 'collect-url', textContent: '작품 페이지 주소' }), url,
    h('label', { htmlFor: 'collect-limit', textContent: '수집 제한 (최대 1000, 처음에는 3으로 시험하세요)' }), limit,
    h('div', { className: 'row' }, start, stop),
    bar, message, detail, unblock,
    h('label', { htmlFor: 'collect-work', textContent: '넣을 작품' }), target, nameRow,
    h('label', { className: 'check' }, auto, ' 완료되면 자동으로 서재에 넣기 (이 화면을 열어 둔 동안)'), note,
    h('div', { className: 'row' }, importButton),
    h('p', { className: 'hint', textContent: '이미 넣은 회차는 건너뛰고, 새 회차는 회차 순서에 맞춰 넣습니다.' }),
  ];
}

// The side menu holds what is not needed while browsing: new work, backup, help.
async function openMenu(works) {
  const notes = await allNotes();
  const dialog = h('dialog', { className: 'drawer' });
  const close = () => dialog.close();
  const closeButton = button('', close, 'plain iconbutton');
  closeButton.append(icon('close'));
  closeButton.ariaLabel = '메뉴 닫기';
  const create = link('', '#/new', 'button menuitem');
  create.append(icon('plus'), '새 작품');
  const sync = syncConfig() ? button('', () => syncNow(), 'menuitem') : null;
  sync?.append(icon('sync'), '지금 동기화');
  dialog.append(h('div', {},
    h('header', {}, h('h1', { textContent: '메뉴' }), closeButton),
    create,
    ...(sync ? [sync, h('p', { className: 'hint sync-status', role: 'status' })] : []),
    backupSection(works, notes, close),
    h('details', {}, h('summary', { textContent: '메모 가져오기와 저장 안내' }),
      h('p', { className: 'hint', textContent: '삼성 노트·메모: 안드로이드에서 Chrome으로 이 앱을 설치했다면, 메모 앱의 "공유"에서 "내 서재"를 고르세요. 삼성 노트는 "텍스트 파일" 형식으로 공유합니다. 아이폰 메모는 본문을 복사해 붙여넣으세요.' }),
      h('p', { className: 'hint', textContent: '글은 이 휴대전화에 저장됩니다. GitHub 동기화를 연결하지 않았다면 앱이나 브라우저 데이터를 지울 때 함께 사라지니, 백업 파일을 다른 곳에도 보관하세요.' }))));
  showDialog(dialog);
  showSyncText();
}

async function libraryScreen() {
  const readAt = w => load('readAt:' + w.id, 0);
  const all = await allWorks();
  const genre = GENRES.includes(settings.genre) ? settings.genre : '';
  const works = all.filter(w => !genre || genresOf(w).includes(genre))
    .sort((a, b) => readAt(b) - readAt(a) || byTitle(a, b));
  const genreTabs = h('nav', { className: 'genres', ariaLabel: '장르' }, ...['', ...GENRES].map(name => {
    const tab = button(name || '전체', () => { setSetting({ genre: name }); tabbed = true; render(); }, 'genre');
    tab.setAttribute('aria-pressed', name === genre);
    return tab;
  }));
  const shared = await sharedItems();
  const find = link('', '#/search', 'button plain find');
  find.append(icon('search'));
  find.ariaLabel = '검색';
  find.onclick = () => { if (KEYWORDS[genre]) keywordTab = genre; };

  const menu = button('', () => openMenu([...all]), 'plain iconbutton');
  menu.append(icon('menu'));
  menu.ariaLabel = '메뉴';

  return [
    shelfHeader('A', find, menu),
    all.length ? genreTabs : null,
    shared.length ? h('div', { className: 'row' }, link(`공유받은 글 ${shared.length}개`, '#/share', 'button primary grow')) : null,
    works.length
      ? h('section', {}, h('h2', {}, genre ? genre + ' ' : '내 작품 ', h('em', { textContent: works.length })), h('ul', {}, ...works.map(workRow)))
      : h('div', { className: 'empty' },
        h('img', { className: 'cat', src: 'cat.svg', alt: '' }),
        h('p', {}, h('strong', { textContent: genre ? `아직 ${genre} 작품이 없어요` : '아직 작품이 없어요' }),
          h('span', { textContent: '새 작품은 오른쪽 위 메뉴에서 추가해 주세요.' }))),
  ];
}

// The whole title "A B 보관함" is one link to the other shelf; the letters show which shelf is open.
function shelfHeader(active, ...extra) {
  const other = active === 'A' ? 'B' : 'A';
  const letter = name => h('span', { textContent: name, className: name === active ? 'on' : 'off' });
  const bar = header('보관함', null, ...extra);
  bar.querySelector('h1').replaceChildren(h('a', { className: 'shelftitle', href: other === 'A' ? '#/' : '#/notes', ariaLabel: `${other} 보관함으로 전환` },
    letter('A'), letter('B'), '보관함'));
  return bar;
}

// Relation kinds: only the colour of the line on the map says what kind of relation it is.
const REL_TYPES = {
  애정: { color: '#ff8a98' },
  조력: { color: '#78b4ff' },
  가족: { color: '#a9cf8f' },
  적대: { color: '#ffb472' },
  기타: { color: '#8f8f8f' },
};
// The arrow is set on its own for each relation, seen from the character that names it:
// none, toward the other character, toward this one, or both.
const REL_DIRS = [['none', '—', '화살표 없음'], ['to', '→', '상대 쪽'], ['from', '←', '나 쪽'], ['both', '↔', '양쪽']];
// Relations saved before arrows were set one by one: the old kinds decided them.
const legacyDir = type => ({ 애정: 'both', 조력: 'to', 적대: 'to' })[type] ?? 'none';
const NOTE_KINDS = ['플롯', '세계관', '캐릭터', '기타'];
// Lines between a world's factions.
const FACTION_RELS = { 동맹: '#78b4ff', 적대: '#ffb472', 소속: '#a9cf8f' };

// Each kind has its own form. Short fields are one line; the rest are text areas. `body` is the free memo.
// A field is [key, label, oneLine, alwaysShown, question]. The others are added with "+ 칸 추가", answered
// from the question card, or appear once they hold text.
const NOTE_FORMS = {
  플롯: { title: ['제목', '플롯 이름'], fields: [['logline', '설명', false, true]] },
  세계관: { title: ['세계 이름', '예: 아르카디아 대륙'], fields: [
    ['worldline', '한 줄 소개', true, true],
    ['place', '시대·장소', true, false, '이 세계는 언제, 어디인가요?'],
    ['rules', '규칙과 설정 (마법·기술·법칙)', false, false, '이 세계에서 절대 어길 수 없는 규칙은 무엇인가요?'],
    ['terms', '용어', false, false, '이 세계에서만 쓰는 낱말이 있나요?']] },
  캐릭터: { title: ['이름', '캐릭터 이름'], fields: [
    ['charline', '한 줄 소개', true, true],
    ['role', '역할', true, false, '이 이야기에서 이 인물의 역할은 무엇인가요?'],
    ['age', '나이·성별', true, false, '몇 살이고, 어떤 사람으로 보이나요?'],
    ['look', '외모', false, false, '한눈에 알아볼 외모의 특징 하나는 무엇인가요?'],
    ['personality', '성격', false, false, '친구들은 이 인물을 어떤 사람이라고 할까요?'],
    ['past', '과거와 배경', false, false, '지금의 모습을 만든 사건이 있다면 무엇인가요?'],
    ['goal', '목표와 욕망', false, false, '이 인물이 가장 원하는 것은 무엇인가요?'],
    ['weak', '약점과 결핍', false, false, '가장 들키고 싶지 않은 약점은 무엇인가요?'],
    ['speech', '말투', false, false, '이 인물만의 말버릇이 있나요?']] },
  기타: { title: ['제목', '제목'], fields: [] },
};

// Starting points for a new plot: part names with a hint of what belongs in each.
const PLOT_TEMPLATES = {
  '기승전결': [['기', '인물과 세계를 보여 주고 이야기를 시작한다.'], ['승', '사건이 이어지며 갈등이 커진다.'], ['전', '반전이나 가장 큰 위기가 온다.'], ['결', '갈등이 풀리고 결말을 맺는다.']],
  '3막 구조': [['1막 · 설정', '주인공과 평소의 세계, 사건의 발단.'], ['2막 · 대립', '목표를 향한 시도와 점점 커지는 장애물.'], ['3막 · 해결', '최후의 대결과 그 뒤의 변화.']],
  '영웅의 여정': [['평범한 세계', ''], ['모험으로의 부름', ''], ['부름의 거부', ''], ['스승과의 만남', ''], ['첫 관문 통과', ''], ['시험·동료·적', ''],
    ['가장 깊은 곳으로', ''], ['시련', ''], ['보상', ''], ['돌아가는 길', ''], ['부활', ''], ['영약을 가지고 귀환', '']],
  '발단·전개·위기·절정·결말': [['발단', '인물과 배경을 소개하고 사건의 씨앗을 심는다.'], ['전개', '갈등이 자라고 인물 관계가 움직인다.'], ['위기', '갈등이 깊어지고 선택을 피할 수 없게 된다.'], ['절정', '갈등이 가장 크게 부딪히는 순간.'], ['결말', '갈등의 결과와 남은 여운.']],
  '로맨스': [['첫 만남', '두 사람이 만나는 장면. 서로에게 남기는 첫인상.'], ['가까워짐', '자주 마주치며 호감이 쌓인다.'], ['설렘', '마음을 자각하고 흔들린다.'], ['장애물', '신분, 오해, 과거, 제3자 등 둘을 막는 것.'], ['위기와 이별', '관계가 깨지거나 거리가 생기는 순간.'], ['고백과 재회', '솔직한 마음을 꺼내고 다시 만난다.'], ['결말', '두 사람이 맞이하는 관계의 모습.']],
  '미스터리·추리': [['사건 발생', '풀어야 할 사건이나 수수께끼가 나타난다.'], ['단서 수집', '조사와 탐문으로 단서를 모은다.'], ['용의자와 거짓', '의심받는 인물들과 감춰진 이야기.'], ['잘못된 추리', '틀린 결론이나 반전으로 방향이 꺾인다.'], ['결정적 단서', '모든 조각을 잇는 마지막 실마리.'], ['진상 폭로', '추리를 풀어 범인과 동기를 밝힌다.'], ['여운', '사건 뒤 인물들에게 남은 것.']],
  '스토리 서클 (8단계)': [['안락한 영역', '주인공이 지내는 평소의 세계.'], ['필요', '무언가 부족하거나 원하는 것이 생긴다.'], ['낯선 곳으로', '익숙한 곳을 떠나 새 세계에 들어선다.'], ['적응과 시련', '새 세계의 규칙을 배우며 부딪힌다.'], ['원하던 것을 얻음', '얻지만 대가가 따른다.'], ['큰 대가', '얻은 것 때문에 잃거나 무너진다.'], ['돌아옴', '원래 세계로 돌아온다.'], ['변화', '주인공이 처음과 달라진 모습.']],
  '세이브 더 캣 (15비트)': [['오프닝 이미지', '이야기 처음의 한 장면. 주인공의 출발점.'], ['주제 제시', '이야기가 말하려는 질문을 슬쩍 던진다.'], ['설정', '주인공의 일상과 결핍.'], ['기폭제', '일상을 흔드는 사건.'], ['고민', '뛰어들지 말지 망설인다.'], ['2막 진입', '새로운 세계로 발을 들인다.'], ['B 스토리', '조연이나 연애선이 시작된다.'], ['재미와 놀이', '이야기 전제가 주는 재미를 보여 준다.'], ['중간점', '승리나 패배처럼 판이 바뀌는 지점.'], ['악당이 다가옴', '압박이 조여 온다.'], ['모든 것을 잃음', '가장 낮은 곳에 떨어진다.'], ['영혼의 어두운 밤', '절망 속에서 깨닫는다.'], ['3막 진입', '답을 찾아 다시 일어선다.'], ['피날레', '배운 것을 써서 최후의 대결을 한다.'], ['마지막 이미지', '처음과 대비되는 마지막 장면.']],
  '웹소설 연재': [['1~5화 · 훅', '주인공과 설정을 보여 주고 독자를 붙잡는다.'], ['첫 목표', '당장 이루려는 목표와 걸림돌을 보여 준다.'], ['첫 사건', '작은 사건을 하나 끝내며 재미를 증명한다.'], ['성장과 보상', '능력이나 관계가 눈에 띄게 늘어난다.'], ['큰 갈등', '더 큰 적과 비밀이 드러난다.'], ['반전과 떡밥', '한 번 뒤집고 다음 이야기를 예고한다.'], ['절정', '쌓아 온 것을 한꺼번에 터뜨린다.'], ['마무리와 다음 권', '결말을 맺거나 다음 장을 연다.']],
};

function notePreview(note) {
  if (note.parts?.length) {
    const blocks = note.parts.reduce((sum, part) => sum + part.blocks.length, 0);
    return `파트 ${note.parts.length}개 · 블록 ${blocks}개`;
  }
  const texts = Object.values(NOTE_FORMS).flatMap(f => f.fields).map(([key]) => note.fields?.[key]);
  const first = [...texts, note.body].find(t => t?.trim());
  return first ? first.trim().split('\n')[0] : '';
}

function noteRow(note) {
  return h('li', { className: 'note' }, h('a', { href: '#/note/' + note.id },
    h('strong', { textContent: (note.pinned ? '★ ' : '') + (note.title || '제목 없음') }),
    h('small', { textContent: [note.kind, notePreview(note)].filter(Boolean).join(' · ') }),
    note.keywords?.length ? h('small', { className: 'tagline', textContent: note.keywords.map(k => '#' + k).join(' ') }) : null));
}

let noteQuery = '';
let noteSearchOpen = false;
let noteTags = new Set(); // keywords picked in the search, all of which a note must have

// Everything a note says, so that one search box finds it by title, text, plot block or linked name.
function noteText(note, names) {
  return [note.title, note.body, ...(note.keywords ?? []), ...Object.values(note.fields ?? {}),
    ...(note.parts ?? []).flatMap(part => [part.title, part.desc, ...part.blocks.flatMap(block => [block.title, block.body, ...block.links.map(id => names.get(id))])]),
    ...(note.factions ?? []).flatMap(f => [f.name, f.desc])]
    .filter(Boolean).join('\n').toLowerCase();
}

async function notesScreen() {
  const all = await allNotes();
  const names = new Map(all.map(n => [n.id, n.title]));
  const kind = NOTE_KINDS.includes(settings.noteKind) ? settings.noteKind : '';
  const kindTabs = h('nav', { className: 'genres', ariaLabel: '종류' }, ...['', ...NOTE_KINDS].map(name => {
    const tab = button(name || '전체', () => { setSetting({ noteKind: name }); tabbed = true; render(); }, 'genre');
    tab.setAttribute('aria-pressed', name === kind);
    return tab;
  }));
  const create = link('', '#/note/new', 'button plain iconbutton');
  create.append(icon('plus'));
  create.ariaLabel = '새 노트';
  const find = button('', async () => {
    find.disabled = true; // no second tap while the search box fades out
    const boxes = () => [...document.querySelectorAll('.notesearch, .notekeys')];
    await Promise.all(boxes().map(vanish));
    noteSearchOpen = !noteSearchOpen;
    if (!noteSearchOpen) { noteQuery = ''; noteTags = new Set(); }
    await render();
    if (!still()) boxes().forEach(box => box.animate({ opacity: [0, 1] }, 200));
    document.querySelector('.notesearch')?.focus();
  }, 'plain iconbutton');
  find.append(icon('search'));
  find.ariaLabel = noteSearchOpen ? '검색 닫기' : '검색';
  find.setAttribute('aria-pressed', noteSearchOpen);
  const list = h('div', {});
  const texts = new Map(); // each note's searchable text, put together once rather than on every letter
  const textOf = note => texts.get(note) ?? texts.set(note, noteText(note, names)).get(note);
  const hasTag = (note, tag) => (note.keywords ?? []).some(k => tagKey(k) === tagKey(tag));
  const drawList = () => {
    const words = noteQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const searching = words.length > 0 || noteTags.size > 0;
    const notes = all.filter(n => (!kind || n.kind === kind) && words.every(w => textOf(n).includes(w)) && [...noteTags].every(t => hasTag(n, t)))
      .sort((a, b) => Boolean(b.pinned) - Boolean(a.pinned) || b.updated - a.updated);
    list.replaceChildren(notes.length
      ? h('section', {}, h('h2', {}, searching ? '검색 결과 ' : kind ? kind + ' ' : '내 노트 ', h('em', { textContent: notes.length })), h('ul', {}, ...notes.map(noteRow)))
      : searching
        ? h('div', { className: 'empty' }, h('p', {}, h('strong', { textContent: '찾는 노트가 없어요' })))
        : h('div', { className: 'empty' },
          h('img', { className: 'cat', src: 'cat.svg', alt: '' }),
          h('p', {}, h('strong', { textContent: kind ? `아직 ${kind} 노트가 없어요` : '아직 노트가 없어요' }),
            h('span', { textContent: '오른쪽 위 + 로 플롯, 세계관, 캐릭터를 적어 두세요.' }))));
  };
  drawList();

  // The keyword table of the search: the preset groups of the open tab (with how many notes use each word),
  // then the words the notes use that are not in the presets. Pick several and a note must have all of them.
  const keyBox = h('div', { className: 'kw notekeys' });
  const drawKeys = () => {
    const tally = new Map();
    for (const n of all.filter(n => !kind || n.kind === kind)) for (const word of n.keywords ?? []) {
      const entry = tally.get(tagKey(word)) ?? { word, count: 0 };
      entry.count++;
      tally.set(tagKey(word), entry);
    }
    const presets = NOTE_KEYWORDS[kind] ?? [];
    const known = new Set(presets.flatMap(([, words]) => words.split(' ').map(tagKey)));
    const rows = presets.map(([group, words]) => [group, words.split(' ').map(word => ({ word, count: tally.get(tagKey(word))?.count ?? 0 }))]);
    const own = [...tally.values()].filter(t => !known.has(tagKey(t.word))).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'ko'));
    if (own.length) rows.push([presets.length ? '내 키워드' : '키워드', own]);
    keyBox.replaceChildren(...rows.map(([group, words]) => h('div', { className: 'kwrow' }, h('b', { textContent: group }),
      h('div', { className: 'words' }, ...words.map(({ word, count }) => {
        const chip = button(count ? `${word} ${count}` : word, () => {
          const have = [...noteTags].find(t => tagKey(t) === tagKey(word));
          if (have) noteTags.delete(have); else noteTags.add(word);
          drawKeys();
          drawList();
        }, count ? 'word' : 'word unused');
        chip.setAttribute('aria-pressed', [...noteTags].some(t => tagKey(t) === tagKey(word)));
        return chip;
      })))));
    keyBox.querySelectorAll('.words').forEach(fadeMore);
  };
  drawKeys();
  const search = h('input', { type: 'search', className: 'notesearch', placeholder: '노트 검색', value: noteQuery, ariaLabel: '노트 검색',
    oninput: event => { noteQuery = event.target.value; drawList(); } });
  return [
    shelfHeader('B', ...(all.some(n => n.kind === '캐릭터') ? [link('관계도', '#/map', 'button plain')] : []), ...(all.length ? [find] : []), create),
    all.length && noteSearchOpen ? search : null,
    all.length ? kindTabs : null,
    all.length && noteSearchOpen ? keyBox : null,
    list,
  ];
}

// The relationship map, in the style of a drama's character chart: characters in circles (a portrait if they
// have one), grouped inside dotted outlines with a name tab, joined by coloured lines that carry a word. Only
// characters with a relation appear. With two or more worlds each world gets its own box.
async function mapScreen() {
  const all = await allNotes();
  const byId = new Map(all.map(n => [n.id, n]));
  const chars = all.filter(n => n.kind === '캐릭터');
  const edges = new Map(); // one per pair and kind of relation
  for (const c of chars) for (const r of c.relations ?? []) {
    const other = byId.get(r.to);
    if (!other || other.kind !== '캐릭터') continue;
    const type = REL_TYPES[r.type] ? r.type : '기타';
    const [a, b] = [c.id, r.to].sort();
    const key = `${a}|${b}|${type}`;
    const edge = edges.get(key) ?? { a, b, type, headA: false, headB: false, labels: [] };
    const dir = r.dir ?? legacyDir(type);
    const [atOther, atOwner] = c.id === a ? ['headB', 'headA'] : ['headA', 'headB'];
    if (dir === 'to' || dir === 'both') edge[atOther] = true;
    if (dir === 'from' || dir === 'both') edge[atOwner] = true;
    if (r.label && !edge.labels.includes(r.label)) edge.labels.push(r.label);
    edges.set(key, edge);
  }
  const inMap = new Set([...edges.values()].flatMap(e => [e.a, e.b]));
  const worldOf = id => (byId.get(id).worlds ?? []).map(w => byId.get(w)).find(n => n?.kind === '세계관');
  // Looked up once: the layout below asks for a character's world hundreds of thousands of times.
  const worldKeys = new Map([...inMap].map(id => [id, worldOf(id)?.id ?? '']));
  const back = header('관계도', '#/notes');
  if (!inMap.size) {
    return [back, h('div', { className: 'empty' }, h('img', { className: 'cat', src: 'cat.svg', alt: '' }),
      h('p', {}, h('strong', { textContent: '아직 이어진 관계가 없어요' }),
        h('span', { textContent: '캐릭터 노트의 "관계"에서 다른 캐릭터와 이어 보세요.' })))];
  }
  const degree = new Map();
  for (const e of edges.values()) for (const id of [e.a, e.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const radius = () => 15;
  const subtitle = id => {
    const f = byId.get(id).fields ?? {};
    return [f.age, f.role].filter(x => x?.trim()).map(x => x.trim()).join(' / ');
  };

  // ---- Layout. Characters of one world gather inside a dotted circle; the others float outside the circles.
  // Each world is laid out on its own (best connected in the middle, the rest in rings), the worlds are set on the
  // canvas without touching, and then lines, repulsion and the circles settle everything together. No randomness.
  const keyOf = id => worldKeys.get(id);
  const near = new Map([...inMap].map(id => [id, new Set()]));
  for (const e of edges.values()) { near.get(e.a).add(e.b); near.get(e.b).add(e.a); }
  const byDegree = (a, b) => degree.get(b) - degree.get(a) || a.localeCompare(b);
  const clusters = new Map();
  for (const id of [...inMap].sort(byDegree)) {
    const key = keyOf(id);
    if (!clusters.has(key)) clusters.set(key, { key, world: key ? byId.get(key) : null, ids: [] });
    clusters.get(key).ids.push(id);
  }
  const list = [...clusters.values()].sort((a, b) => (b.key ? 1 : 0) - (a.key ? 1 : 0) || b.ids.length - a.ids.length);
  const ringLayout = ids => {
    const inside = new Set(ids), layers = [], seen = new Set();
    for (const start of ids) {
      if (seen.has(start)) continue;
      let ring = [start];
      seen.add(start);
      while (ring.length) {
        layers.push(ring);
        const next = [];
        for (const id of ring) for (const o of [...near.get(id)].filter(o => inside.has(o)).sort(byDegree)) if (!seen.has(o)) { seen.add(o); next.push(o); }
        ring = next;
      }
    }
    const radii = [0];
    for (let k = 1; k < layers.length; k++) radii.push(Math.max(radii[k - 1] + 104, layers[k].length * 104 / (2 * Math.PI)));
    const out = new Map();
    layers.forEach((ring, k) => ring.forEach((id, i) => {
      const angle = -Math.PI / 2 + k * 0.7 + (2 * Math.PI * i) / ring.length;
      out.set(id, [radii[k] * Math.cos(angle), radii[k] * Math.sin(angle)]);
    }));
    return out;
  };
  const crossCount = (a, b) => [...edges.values()].filter(e => (keyOf(e.a) === a.key && keyOf(e.b) === b.key) || (keyOf(e.a) === b.key && keyOf(e.b) === a.key)).length;
  const placed = [];
  for (const c of list) {
    c.local = ringLayout(c.ids);
    c.R = Math.max(66, ...[...c.local.values()].map(p => Math.hypot(...p))) + 62;
    if (!placed.length) { c.c = [0, 0]; placed.push(c); continue; }
    const linked = placed.filter(o => crossCount(c, o) > 0);
    const aim = (linked.length ? linked : placed).reduce((m, o) => [m[0] + o.c[0] / (linked.length || placed.length), m[1] + o.c[1] / (linked.length || placed.length)], [0, 0]);
    for (let r = 0; !c.c; r += 40) {
      const found = [];
      for (let a = 0; a < 360; a += 15) {
        const p = [aim[0] + r * Math.cos(a * Math.PI / 180), aim[1] + r * Math.sin(a * Math.PI / 180)];
        if (placed.every(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) >= o.R + c.R + 40)) found.push(p);
      }
      if (found.length) c.c = found.sort((p, q) => linked.reduce((m, o) => m + Math.hypot(p[0] - o.c[0], p[1] - o.c[1]), 0) - linked.reduce((m, o) => m + Math.hypot(q[0] - o.c[0], q[1] - o.c[1]), 0))[0];
    }
    placed.push(c);
  }
  const pos = new Map();
  for (const c of list) for (const [id, p] of c.local) pos.set(id, [c.c[0] + p[0], c.c[1] + p[1]]);
  const ids = [...inMap];
  const worldsOnly = list.filter(c => c.key);
  // The same position arrays as in `pos`, by index: the pair loops below run millions of times.
  const points = ids.map(id => pos.get(id));
  const circleOf = c => {
    const pts = c.ids.map(id => pos.get(id));
    const mid = [pts.reduce((m, p) => m + p[0], 0) / pts.length, pts.reduce((m, p) => m + p[1], 0) / pts.length];
    return { mid, R: Math.max(64, ...pts.map(p => Math.hypot(p[0] - mid[0], p[1] - mid[1]))) + 58 };
  };
  for (let step = 0; step < 360; step++) {
    const cool = Math.max(0.12, 1 - step / 360);
    const forces = ids.map(() => [0, 0]);
    const push = new Map(ids.map((id, i) => [id, forces[i]]));
    for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) {
      const a = points[i], b = points[k];
      let dx = a[0] - b[0], dy = a[1] - b[1];
      const d2 = Math.max(dx * dx + dy * dy, 36), d = Math.sqrt(d2), f = 13000 / d2;
      dx /= d; dy /= d;
      const to = forces[i], from = forces[k];
      to[0] += dx * f; to[1] += dy * f;
      from[0] -= dx * f; from[1] -= dy * f;
    }
    for (const e of edges.values()) {
      const [a, b] = [pos.get(e.a), pos.get(e.b)], same = keyOf(e.a) === keyOf(e.b);
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.max(Math.hypot(dx, dy), 1), f = same ? (d - 110) * 0.05 : (d - 260) * 0.006;
      push.get(e.a)[0] += dx / d * f; push.get(e.a)[1] += dy / d * f;
      push.get(e.b)[0] -= dx / d * f; push.get(e.b)[1] -= dy / d * f;
    }
    for (const c of list) {
      const mid = circleOf(c).mid;
      for (const id of c.ids) {
        const p = pos.get(id), f = push.get(id), pull = (c.key ? 0.035 : 0.006) + 0.003 * degree.get(id);
        f[0] += (mid[0] - p[0]) * pull; f[1] += (mid[1] - p[1]) * pull;
      }
    }
    for (const id of ids) {
      const p = pos.get(id), f = push.get(id);
      p[0] += Math.max(-14, Math.min(14, f[0])) * cool;
      p[1] += Math.max(-14, Math.min(14, f[1])) * cool;
    }
    // Circles never overlap each other, and a character of no world (or of another world) stays out of a circle.
    const rings = worldsOnly.map(c => ({ c, ...circleOf(c) }));
    for (let i = 0; i < rings.length; i++) for (let k = i + 1; k < rings.length; k++) {
      const [a, b] = [rings[i], rings[k]], dx = b.mid[0] - a.mid[0], dy = b.mid[1] - a.mid[1], d = Math.max(Math.hypot(dx, dy), 1), gap = (a.R + b.R + 36 - d) / 2;
      if (gap <= 0) continue;
      for (const id of a.c.ids) { const p = pos.get(id); p[0] -= dx / d * gap; p[1] -= dy / d * gap; }
      for (const id of b.c.ids) { const p = pos.get(id); p[0] += dx / d * gap; p[1] += dy / d * gap; }
    }
    for (const ring of rings) for (const id of ids) {
      if (keyOf(id) === ring.c.key) continue;
      const p = pos.get(id), dx = p[0] - ring.mid[0], dy = p[1] - ring.mid[1], d = Math.max(Math.hypot(dx, dy), 1), gap = ring.R + 52 - d;
      if (gap > 0) { p[0] += dx / d * gap; p[1] += dy / d * gap; }
    }
    // A circle with its name under it needs a box this big; characters never overlap.
    for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) {
      const a = points[i], b = points[k];
      const dx = a[0] - b[0], dy = a[1] - b[1], ox = 100 - Math.abs(dx), oy = 100 - Math.abs(dy);
      if (ox <= 0 || oy <= 0) continue;
      if (ox < oy) { const m = Math.sign(dx || 1) * ox / 2; a[0] += m; b[0] -= m; } else { const m = Math.sign(dy || 1) * oy / 2; a[1] += m; b[1] -= m; }
    }
  }
  const finalRings = worldsOnly.map(c => ({ c, ...circleOf(c) }));
  const PAD = 70;
  let [minX, minY, maxX, maxY] = [1e9, 1e9, -1e9, -1e9];
  for (const [, p] of pos) { minX = Math.min(minX, p[0] - 60); maxX = Math.max(maxX, p[0] + 60); minY = Math.min(minY, p[1] - 30); maxY = Math.max(maxY, p[1] + 62); }
  for (const r of finalRings) { minX = Math.min(minX, r.mid[0] - r.R); maxX = Math.max(maxX, r.mid[0] + r.R); minY = Math.min(minY, r.mid[1] - r.R - 14); maxY = Math.max(maxY, r.mid[1] + r.R); }
  const shift = [PAD - minX, PAD - minY];
  const spot = new Map([...pos].map(([id, p]) => [id, [p[0] + shift[0], p[1] + shift[1]]]));
  const W = maxX - minX + 2 * PAD, top = maxY - minY + 2 * PAD;
  const boxes = finalRings.map(({ c, mid, R }) => {
    const [cx, cy] = [mid[0] + shift[0], mid[1] + shift[1]];
    const label = `${c.world.title || '제목 없음'}  ${c.ids.length}`;
    const fs = Math.round(Math.min(30, Math.max(14, R * 0.085))); // a big world gets a bigger name, so it still reads zoomed out
    const tabWidth = 24 + [...label].length * fs * 0.8, tabHeight = fs * 1.9;
    return svgEl('g', {},
      svgEl('circle', { cx, cy, r: R, class: 'mapworld' }),
      svgEl('rect', { x: cx - tabWidth / 2, y: cy - R - tabHeight / 2, width: tabWidth, height: tabHeight, rx: tabHeight / 2, class: 'maptab' }),
      svgEl('text', { x: cx, y: cy - R + fs * 0.35, class: 'maptitle', style: `font-size:${fs}px` }, label));
  });

  // Lines: curved a little when two characters share more than one relation, with arrowheads by kind.
  const defs = svgEl('defs');
  for (const [type, style] of Object.entries(REL_TYPES)) {
    defs.append(svgEl('marker', { id: 'arrow-' + type, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' },
      svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: style.color })));
  }
  const pairCount = new Map();
  for (const e of edges.values()) pairCount.set(e.a + '|' + e.b, (pairCount.get(e.a + '|' + e.b) ?? 0) + 1);
  const pairSeen = new Map();
  // A line's word sits where it covers no name or circle and no other word, tried from the middle outwards.
  const taken = [...spot].map(([id, [x, y]]) => [x - 50, y - radius(id) - 2, x + 50, y + radius(id) + 36]);
  const wordSpot = (sx, sy, cx, cy, ex, ey, word) => {
    const w = [...word].length * 13 + 10;
    let first = null;
    for (const t of [0.5, 0.38, 0.62, 0.28, 0.72, 0.2, 0.8]) {
      const px = (1 - t) ** 2 * sx + 2 * (1 - t) * t * cx + t * t * ex, py = (1 - t) ** 2 * sy + 2 * (1 - t) * t * cy + t * t * ey - 4;
      const rect = [px - w / 2, py - 14, px + w / 2, py + 4];
      first ??= [px, py, rect];
      if (!taken.some(r => rect[0] < r[2] && rect[2] > r[0] && rect[1] < r[3] && rect[3] > r[1])) { taken.push(rect); return [px, py]; }
    }
    taken.push(first[2]);
    return [first[0], first[1]];
  };
  const manyEdges = edges.size > 10;
  const lineOf = new Map();
  const lines = [...edges.values()].map(e => {
    const style = REL_TYPES[e.type];
    const [x1, y1] = spot.get(e.a), [x2, y2] = spot.get(e.b);
    const d = Math.max(Math.hypot(x2 - x1, y2 - y1), 1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
    const r1 = radius(e.a) + 3, r2 = radius(e.b) + 3;
    const [sx, sy, ex, ey] = [x1 + ux * r1, y1 + uy * r1, x2 - ux * r2, y2 - uy * r2];
    const pair = e.a + '|' + e.b, k = pairSeen.get(pair) ?? 0, m = pairCount.get(pair);
    pairSeen.set(pair, k + 1);
    const bend = (k - (m - 1) / 2) * 34;
    const cx = (sx + ex) / 2 - uy * bend, cy = (sy + ey) / 2 + ux * bend;
    const attrs = { d: `M${sx},${sy} Q${cx},${cy} ${ex},${ey}`, class: 'mapedge', stroke: style.color, fill: 'none' };
    if (e.headB) attrs['marker-end'] = `url(#arrow-${e.type})`;
    if (e.headA) attrs['marker-start'] = `url(#arrow-${e.type})`;
    const word = e.labels.length ? e.labels.join(' / ') : e.type === '기타' ? '' : e.type;
    const [wx, wy] = word ? wordSpot(sx, sy, cx, cy, ex, ey, word) : [0, 0];
    Object.assign(e, { word: word || e.type, at: [wx || (sx + ex) / 2, wy || (sy + ey) / 2], color: style.color });
    // Words are not written on the lines: they would pile up. Pointing at a line (or tapping it) shows its word on top.
    const g = svgEl('g', { class: manyEdges ? 'mapedgebox quiet' : 'mapedgebox' }, svgEl('path', attrs), svgEl('path', { d: attrs.d, class: 'maphit' }));
    g.hit = g.lastChild;
    lineOf.set(e, g);
    return g;
  });

  const nodeOf = new Map();
  const nodes = [...spot].map(([id, [x, y]]) => {
    const note = byId.get(id), name = note.title || '?', r = radius(id), sub = subtitle(id);
    const g = svgEl('g', { class: 'mapnode', tabindex: 0, role: 'button', 'aria-label': name, style: `transform-origin:${x}px ${y}px` });
    if (note.image) {
      g.append(svgEl('clipPath', { id: 'clip-' + id }, svgEl('circle', { cx: x, cy: y, r })),
        svgEl('image', { href: note.image, x: x - r, y: y - r, width: r * 2, height: r * 2, 'clip-path': `url(#clip-${id})`, preserveAspectRatio: 'xMidYMid slice' }),
        svgEl('circle', { cx: x, cy: y, r, class: 'ring' }));
    } else {
      g.append(svgEl('circle', { cx: x, cy: y, r, class: 'ring plain' }), svgEl('text', { x, y: y + 4, class: 'mapname' }, [...name][0]));
    }
    g.append(svgEl('text', { x, y: y + r + 16, class: 'mapfull' }, [...name].slice(0, 9).join('')));
    if (sub) g.append(svgEl('text', { x, y: y + r + 31, class: 'mapsub' }, `(${[...sub].slice(0, 20).join('')})`));
    nodeOf.set(id, g);
    return g;
  });
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${top}`, class: 'relmap', role: 'group', 'aria-label': '캐릭터 관계도' }, defs, ...boxes, ...lines, ...nodes);

  // Legend: the kinds of relation in use, drawn the way they appear on the map.
  const usedTypes = Object.keys(REL_TYPES).filter(type => [...edges.values()].some(e => e.type === type));
  const legend = h('div', { className: 'maplegend' }, ...usedTypes.map(type => {
    const style = REL_TYPES[type];
    const sample = svgEl('svg', { viewBox: '0 0 30 12', width: 30, height: 12, 'aria-hidden': 'true' },
      svgEl('line', { x1: 2, y1: 6, x2: 28, y2: 6, stroke: style.color, 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return h('span', {}, sample, type);
  }));

  // The top layer holds the word of the line being pointed at, and the words of the picked character's lines.
  const tagRect = svgEl('rect', { rx: 5 }), tagText = svgEl('text', {});
  const tag = svgEl('g', { class: 'maptag', visibility: 'hidden' }, tagRect, tagText);
  const topLayer = svgEl('g', { class: 'maptop' }, tag);
  svg.append(topLayer);
  let tagTimer = 0;
  const hideTag = () => { clearTimeout(tagTimer); tag.setAttribute('visibility', 'hidden'); };
  const showTag = (edge, clientX, clientY) => {
    const point = svg.createSVGPoint();
    Object.assign(point, { x: clientX, y: clientY });
    const at = point.matrixTransform(svg.getScreenCTM().inverse());
    const unit = vb.w / (view.clientWidth || 1);
    tagText.textContent = edge.word === edge.type ? edge.type : `${edge.word} · ${edge.type}`;
    tagText.setAttribute('fill', edge.color);
    tagText.setAttribute('x', at.x);
    tagText.setAttribute('y', at.y - 14 * unit);
    tag.setAttribute('visibility', 'visible');
    const b = tagText.getBBox(), pad = 6 * unit;
    for (const [k, v] of Object.entries({ x: b.x - pad, y: b.y - pad / 2, width: b.width + 2 * pad, height: b.height + pad, stroke: edge.color })) tagRect.setAttribute(k, v);
  };

  // The map is a vector canvas shown through a window: wheel or pinch to zoom around the pointer, drag to move,
  // double tap to zoom in, and the buttons for a steady step. Tapping a character lights it and its relations.
  const card = h('div', { className: 'mapcard', hidden: true });
  const view = h('div', { className: 'mapview' }, svg, card);
  const box = { x: 0, y: 0, w: W, h: top }; // what is drawn
  const vb = { x: 0, y: 0, w: W, h: top };  // what the window shows
  let aspect = 1, fitW = W, tween = 0, dragged = false;
  const show = () => {
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    svg.classList.toggle('far', vb.w > fitW * 1.3); // zoomed out: drop the small print
    svg.style.setProperty('--u', (vb.w / (view.clientWidth || 1)).toFixed(4)); // one screen pixel in map units, so tags keep their size
  };
  const fitView = () => {
    const pad = 24, w = Math.max(box.w + 2 * pad, (box.h + 2 * pad) * aspect);
    fitW = w;
    return { x: box.w / 2 - w / 2, y: box.h / 2 - w / aspect / 2, w, h: w / aspect };
  };
  const zoomView = (factor, cx, cy) => { // cx, cy: a point of the window in 0..1 that stays where it is
    const w = Math.min(fitW * 3, Math.max(fitW / 9, vb.w / factor)), h = w / aspect;
    return { x: vb.x + cx * vb.w - cx * w, y: vb.y + cy * vb.h - cy * h, w, h };
  };
  const goTo = (target, ms = 280) => {
    cancelAnimationFrame(tween);
    const from = { ...vb }, start = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
    if (!ms) { Object.assign(vb, target); show(); return; } // no animation: jump straight there
    const step = now => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1, k = 1 - (1 - t) ** 3;
      for (const key of ['x', 'y', 'w', 'h']) vb[key] = from[key] + (target[key] - from[key]) * k;
      show();
      if (t < 1) tween = requestAnimationFrame(step);
    };
    tween = requestAnimationFrame(step);
  };
  const place01 = (clientX, clientY) => {
    const r = view.getBoundingClientRect();
    return [(clientX - r.left) / r.width, (clientY - r.top) / r.height];
  };
  let first = true;
  new ResizeObserver(() => {
    const r = view.getBoundingClientRect();
    if (!r.width || !r.height) return;
    aspect = r.width / r.height;
    if (first) { first = false; Object.assign(vb, fitView()); } else { fitView(); vb.h = vb.w / aspect; }
    show();
  }).observe(view);

  const pointers = new Map(); // pointerId -> { x, y, sx, sy }
  view.addEventListener('pointerdown', event => {
    if (event.button > 0) return;
    cancelAnimationFrame(tween);
    hideTag();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, sx: event.clientX, sy: event.clientY });
    dragged = false;
  });
  view.addEventListener('pointermove', event => {
    const p = pointers.get(event.pointerId);
    if (!p) return;
    const r = view.getBoundingClientRect();
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y), midBefore = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      p.x = event.clientX; p.y = event.clientY;
      const after = Math.hypot(a.x - b.x, a.y - b.y), mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const [cx, cy] = place01(...mid);
      Object.assign(vb, zoomView(before ? after / before : 1, cx, cy));
      vb.x -= (mid[0] - midBefore[0]) / r.width * vb.w;
      vb.y -= (mid[1] - midBefore[1]) / r.height * vb.h;
      dragged = true;
      show();
      return;
    }
    if (!dragged && Math.hypot(event.clientX - p.sx, event.clientY - p.sy) < 6) return; // still a tap
    if (!dragged) { dragged = true; try { view.setPointerCapture(event.pointerId); } catch { /* not essential */ } }
    vb.x -= (event.clientX - p.x) / r.width * vb.w;
    vb.y -= (event.clientY - p.y) / r.height * vb.h;
    p.x = event.clientX; p.y = event.clientY;
    show();
  });
  const release = event => {
    pointers.delete(event.pointerId);
    if (!pointers.size) setTimeout(() => { dragged = false; }, 0); // the click that follows a drag must not pick a character
  };
  view.addEventListener('pointerup', release);
  view.addEventListener('pointercancel', release);
  view.addEventListener('wheel', event => {
    event.preventDefault();
    cancelAnimationFrame(tween);
    hideTag();
    const [cx, cy] = place01(event.clientX, event.clientY);
    Object.assign(vb, zoomView(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)), cx, cy));
    show();
  }, { passive: false });
  view.addEventListener('dblclick', event => {
    if (event.target.closest('.mapnode, .mapcard')) return;
    goTo(zoomView(1.9, ...place01(event.clientX, event.clientY)));
  });
  card.addEventListener('pointerdown', event => event.stopPropagation());

  let selected = null;
  const select = id => {
    selected = selected === id ? null : id;
    svg.classList.toggle('picked', selected !== null);
    const near = new Set([selected]);
    for (const [e, g] of lineOf) {
      const on = selected !== null && (e.a === selected || e.b === selected);
      g.classList.toggle('on', on);
      if (on) { near.add(e.a); near.add(e.b); }
    }
    for (const [nid, g] of nodeOf) { g.classList.toggle('on', near.has(nid)); g.classList.toggle('self', nid === selected); }
    card.hidden = selected === null;
    for (const old of topLayer.querySelectorAll('.seltag')) old.remove();
    hideTag();
    if (selected === null) return;
    for (const [e] of lineOf) if ((e.a === selected || e.b === selected) && e.word) topLayer.append(svgEl('text', { x: e.at[0], y: e.at[1], class: 'seltag', fill: e.color }, e.word));
    const me = byId.get(selected);
    const rels = [...edges.values()].filter(e => e.a === selected || e.b === selected)
      .map(e => `[${e.type}] ${byId.get(e.a === selected ? e.b : e.a).title || '제목 없음'}${e.labels.length ? ' · ' + e.labels.join(' / ') : ''}`);
    card.replaceChildren(h('strong', { textContent: me.title || '제목 없음' }), h('small', { textContent: [subtitle(selected), ...rels].filter(Boolean).join('\n') }),
      link('노트 열기 ›', '#/note/' + selected, 'button plain'));
  };
  for (const [edge, g] of lineOf) {
    g.hit.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && !dragged && !pointers.size) showTag(edge, event.clientX, event.clientY); });
    g.hit.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hideTag(); });
    g.hit.addEventListener('click', event => {
      if (dragged) return;
      showTag(edge, event.clientX, event.clientY);
      clearTimeout(tagTimer);
      tagTimer = setTimeout(hideTag, 2800); // a tap has no hover to end it
    });
  }
  for (const [id, g] of nodeOf) {
    g.addEventListener('click', () => { if (!dragged) select(id); });
    g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(id); } });
  }
  svg.addEventListener('click', event => { if (!dragged && selected && (event.target === svg || event.target.classList?.contains('mapworld'))) select(selected); });
  // The map fills the whole screen. Back, the counts, the zoom buttons and the legend float over it.
  const bar = h('div', { className: 'mapbar' },
    h('div', { className: 'maprow' },
      link('‹', '#/notes', 'button plain mapback'),
      h('strong', { textContent: '관계도' }),
      h('small', { textContent: `캐릭터 ${inMap.size}명 · 관계 ${edges.size}개` }),
      h('div', { className: 'mapzoom' }, button('−', () => goTo(zoomView(1 / 1.5, 0.5, 0.5)), 'plain mini'), button('+', () => goTo(zoomView(1.5, 0.5, 0.5)), 'plain mini'),
        button('맞춤', () => goTo(fitView()), 'plain mini'))),
    legend);
  return [h('div', { className: 'mapscreen' }, view, bar)];
}

async function noteForm(id) {
  const note = id === 'new' ? null : await getNote(id);
  if (id !== 'new' && !note) return notesScreen();
  let kind = note?.kind ?? (NOTE_KINDS.includes(settings.noteKind) ? settings.noteKind : NOTE_KINDS[0]);
  // Text typed under one kind stays while the kind is switched back and forth.
  const values = { ...note?.fields };
  const all = await allNotes();
  const works = (await allWorks()).sort(byTitle);
  const noteId = note?.id ?? newId();
  // Character extras: which worlds the character belongs to, and who they are related to (with a word for it).
  const worldChoices = all.filter(n => n.kind === '세계관' && n.id !== noteId);
  const otherCharacters = all.filter(n => n.kind === '캐릭터' && n.id !== noteId);
  let pinned = Boolean(note?.pinned);
  // A derived note points at its source: a world at the world it is based on, a character at its character.
  let parentId = note?.parent ?? '';
  let originId = note?.origin ?? '';
  const titleOf = id => all.find(n => n.id === id)?.title || '제목 없음';
  // Saves first, then leaves for another screen.
  const saveAndGo = async hash => {
    if (!await persist()) return;
    if (!note) history.replaceState(null, '', '#/note/' + noteId); // coming back opens this note, not a second new one
    go(hash);
  };
  const openNote = id => saveAndGo('#/note/' + id);
  const noteLinks = (label, notes) => notes.length ? [h('label', { className: 'field', textContent: label }),
    h('ul', { className: 'usedin' }, ...notes.map(n => h('li', {}, h('a', { href: '#/note/' + n.id, textContent: n.title || '제목 없음' }))))] : [];
  const parentBox = h('div', {});
  const drawParent = () => {
    const options = all.filter(n => n.kind === '세계관' && n.id !== noteId && n.parent !== noteId);
    if (!options.some(n => n.id === parentId)) parentId = '';
    const select = h('select', { className: 'readselect', ariaLabel: '상위 세계관', onchange: () => { parentId = select.value; drawParent(); } },
      h('option', { value: '', textContent: '없음 (독립된 세계)' }), ...options.map(n => h('option', { value: n.id, textContent: n.title || '제목 없음' })));
    select.value = parentId;
    parentBox.replaceChildren(h('label', { className: 'field', textContent: '상위 세계관' }), select,
      ...(parentId ? [button(`상위 세계관 「${titleOf(parentId)}」 열기 ›`, () => openNote(parentId), 'plain')] : []),
      ...noteLinks('이 세계를 바탕으로 한 세계', all.filter(n => n.kind === '세계관' && n.parent === noteId)));
  };
  let keywords = [...(note?.keywords ?? [])];
  const keywordBox = h('div', { className: 'kw' });
  const hasKeyword = word => keywords.some(k => tagKey(k) === tagKey(word));
  const toggleKeyword = word => {
    keywords = hasKeyword(word) ? keywords.filter(k => tagKey(k) !== tagKey(word)) : [...keywords, word];
    drawKeywords();
  };
  const keywordPick = h('details', {}); // kept across redraws, so it stays open while words are picked
  const drawKeywords = () => {
    const scrolled = [...keywordPick.querySelectorAll('.words')].map(el => el.scrollLeft);
    const rows = NOTE_KEYWORDS[kind] ?? [];
    const own = h('input', { type: 'text', placeholder: '직접 입력하고 Enter', ariaLabel: '키워드 직접 입력', onkeydown: event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      for (const word of parseTags(own.value)) if (!hasKeyword(word)) keywords.push(word);
      drawKeywords();
      keywordBox.querySelector('input')?.focus();
    } });
    keywordBox.replaceChildren(
      h('label', { className: 'field', textContent: '키워드' }),
      h('div', { className: 'tags' }, ...keywords.map(word => button(`#${word} ✕`, async event => { await leave(event.target); toggleKeyword(word); }, 'chip'))),
      own,
      keywordPick);
    keywordPick.replaceChildren(h('summary', { textContent: '키워드 골라 넣기' }),
      ...rows.map(([group, words]) => h('div', { className: 'kwrow' }, h('b', { textContent: group }),
        h('div', { className: 'words' }, ...words.split(' ').map(word => {
          const chip = button(word, () => toggleKeyword(word), 'word');
          chip.setAttribute('aria-pressed', hasKeyword(word));
          return chip;
        })))));
    keywordPick.querySelectorAll('.words').forEach((el, i) => { el.scrollLeft = scrolled[i] ?? 0; });
  };
  const worldIds = new Set(note?.worlds);
  const relations = structuredClone(note?.relations ?? []);
  for (const r of relations) r.dir ??= legacyDir(r.type);
  let portrait = note?.image ?? '';
  const portraitPick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    if (!portraitPick.files[0]) return;
    try { portrait = await shrinkImage(portraitPick.files[0], { size: 200, square: true }); drawCharacter(); } catch { alert('이미지를 읽을 수 없습니다.'); }
  } });
  // A character's form is long, so it is split into sections that fold. The same elements are reused on every
  // redraw, so each stays open or shut as it was left.
  const section = (label, open = false) => {
    const summary = h('small', {});
    const content = h('div', {});
    return { summary, content, box: h('details', { className: 'group', open }, h('summary', {}, h('span', { textContent: label }), summary), content) };
  };
  const basicSection = section('기본 정보', true);
  const worldSection = section('세계관·바탕 인물');
  const relationSection = section('관계');
  const memoSection = section('메모', Boolean(note?.body?.trim()));
  const portraitBox = h('div', {});
  const drawCharacter = () => {
    const world = id => worldChoices.find(n => n.id === id);
    const person = id => otherCharacters.find(n => n.id === id);
    const worldPicker = h('div', { className: 'linkpick' }, ...(worldChoices.length
      ? worldChoices.filter(n => !worldIds.has(n.id)).map(n => button('+ ' + (n.title || '제목 없음'), () => { worldIds.add(n.id); drawCharacter(); }, 'choicebox'))
      : [h('p', { className: 'hint', textContent: '세계관 노트를 먼저 만들면 여기서 고를 수 있어요.' })]));
    const worldsOf = n => (n.worlds ?? []).map(w => all.find(x => x.id === w)?.title).filter(Boolean).join(', ');
    const originOptions = otherCharacters.filter(n => n.origin !== noteId);
    if (!originOptions.some(n => n.id === originId)) originId = '';
    const originSelect = h('select', { className: 'readselect', ariaLabel: '바탕이 된 인물', onchange: () => { originId = originSelect.value; drawCharacter(); } },
      h('option', { value: '', textContent: '없음 (새 인물)' }),
      ...originOptions.map(n => h('option', { value: n.id, textContent: (n.title || '제목 없음') + (worldsOf(n) ? ` · ${worldsOf(n)}` : '') })));
    originSelect.value = originId;
    const rows = relations.filter(r => person(r.to)).map(r => h('div', { className: 'relrow' },
      h('div', { className: 'relhead' },
        h('strong', { textContent: person(r.to).title || '제목 없음' }),
        button('✕', async event => { await leave(event.target.closest('.relrow')); relations.splice(relations.indexOf(r), 1); drawCharacter(); }, 'plain mini')),
      h('input', { type: 'text', value: r.label, placeholder: '관계 (예: 라이벌)', ariaLabel: '관계', oninput: event => { r.label = event.target.value; } }),
      h('small', { textContent: '종류 (선 색)' }),
      h('div', { className: 'reltypes', role: 'group', ariaLabel: '관계 종류' }, ...Object.keys(REL_TYPES).map(type => {
        const chip = button(type, () => { r.type = r.type === type ? '' : type; drawCharacter(); }, 'choicebox');
        chip.style.setProperty('--rel', REL_TYPES[type].color);
        chip.setAttribute('aria-pressed', (r.type || '기타') === type && Boolean(r.type));
        return chip;
      })),
      h('small', { textContent: '화살표 방향' }),
      h('div', { className: 'reldirs', role: 'group', ariaLabel: '화살표 방향' }, ...REL_DIRS.map(([dir, mark, name]) => {
        const chip = button('', () => { r.dir = dir; drawCharacter(); }, 'choicebox');
        chip.append(h('b', { textContent: mark, ariaHidden: 'true' }), h('small', { textContent: name.replace('화살표 ', '') }));
        chip.title = chip.ariaLabel = name;
        chip.setAttribute('aria-pressed', r.dir === dir);
        return chip;
      }))));
    const related = new Set(relations.map(r => r.to));
    const relPicker = h('div', { className: 'linkpick' }, ...(otherCharacters.length
      ? otherCharacters.filter(n => !related.has(n.id)).map(n => button('+ ' + (n.title || '제목 없음'), () => { relations.push({ to: n.id, label: '', dir: 'none' }); drawCharacter(); }, 'choicebox'))
      : [h('p', { className: 'hint', textContent: '다른 캐릭터 노트를 만들면 여기서 관계를 이을 수 있어요.' })]));
    portraitBox.replaceChildren(
      h('label', { className: 'field', textContent: '사진 (관계도에 나와요)' }),
      h('div', { className: 'portraitpick' },
        portrait ? h('img', { className: 'portrait', src: portrait, alt: '' }) : h('span', { className: 'portrait empty', textContent: [...(title.value || '?')][0] }),
        button('사진 고르기', () => portraitPick.click()), portrait ? button('빼기', () => { portrait = ''; portraitPick.value = ''; drawCharacter(); }, 'plain') : null, portraitPick));
    worldSection.content.replaceChildren(...[
      h('label', { className: 'field', textContent: '소속 세계관' }),
      h('div', { className: 'tags' }, ...[...worldIds].map(world).filter(Boolean).map(n => button(`${n.title || '제목 없음'} ✕`, async event => { await leave(event.target); worldIds.delete(n.id); drawCharacter(); }, 'chip'))),
      worldPicker,
      h('label', { className: 'field', textContent: '바탕이 된 인물' }), originSelect,
      originId ? button(`바탕 「${titleOf(originId)}」 열기 ›`, () => openNote(originId), 'plain') : null,
      ...noteLinks('이 인물에서 나온 인물', all.filter(n => n.kind === '캐릭터' && n.origin === noteId))].filter(Boolean));
    worldSection.summary.textContent = [...worldIds].map(world).filter(Boolean).map(n => n.title || '제목 없음').join(', ');
    relationSection.content.replaceChildren(
      h('p', { className: 'hint', textContent: '관계도의 선이 돼요. 종류는 선 색, 화살표는 따로 정해요.' }), ...rows, relPicker);
    relationSection.summary.textContent = rows.length ? `${rows.length}명` : '';
  };
  // A world's factions: cards joined by lines (ally / enemy / belongs to), drawn as a small diagram under the cards.
  const FACTION_COLORS = ['#ff8a98', '#78b4ff', '#a9cf8f', '#ffb472', '#c7a6ff', '#7fd6d0', '#e8d37a', '#8f8f8f'];
  const factions = structuredClone(note?.factions ?? []);
  if (note?.kind === '세계관' && !factions.length && values.groups?.trim()) {
    // Text written before factions were cards: each line becomes one card ("name: description").
    for (const line of values.groups.split(/\\n|\n/).map(l => l.trim()).filter(Boolean)) {
      const at = line.indexOf(':');
      factions.push({ id: newId(), name: at > 0 ? line.slice(0, at).trim() : line, desc: at > 0 ? line.slice(at + 1).trim() : '', rels: [] });
    }
  }
  if (factions.length) delete values.groups;
  const factionBox = h('div', {});
  const factionMap = h('div', { className: 'factionmap' });
  const factionColor = f => FACTION_COLORS[factions.indexOf(f) % FACTION_COLORS.length];
  const factionLabel = f => f.name.trim() || '이름 없음';
  // Lines are made on the diagram itself: tap one faction, then another. Tapping a line changes its kind.
  let picked = '';
  const NEXT_REL = { 동맹: '적대', 적대: '소속' };
  const drawFactionMap = () => {
    const named = factions.filter(f => f.name.trim());
    if (picked && !named.some(f => f.id === picked)) picked = '';
    if (named.length < 2) return factionMap.replaceChildren();
    const W = 340, H = 260;
    const at = new Map(named.map((f, i) => {
      const angle = -Math.PI / 2 + 2 * Math.PI * i / named.length;
      return [f.id, { x: W / 2 + Math.cos(angle) * (W / 2 - 62), y: H / 2 + Math.sin(angle) * (H / 2 - 28) }];
    }));
    const lines = [];
    for (const f of named) for (const r of f.rels) {
      const a = at.get(f.id), b = at.get(r.to);
      if (!b) continue;
      const color = FACTION_RELS[r.type] ?? FACTION_RELS.동맹;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const group = svgEl('g', { class: 'factionline' });
      group.append(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: color, 'stroke-width': 1.5, ...(r.type === '적대' ? { 'stroke-dasharray': '5 4' } : {}) }));
      if (r.type === '소속') {
        // The arrow points at the faction that is belonged to.
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
        const p = { x: a.x + (b.x - a.x) * .72, y: a.y + (b.y - a.y) * .72 };
        group.append(svgEl('polygon', { points: `${p.x + d.x * 7},${p.y + d.y * 7} ${p.x - d.x * 5 - d.y * 5},${p.y - d.y * 5 + d.x * 5} ${p.x - d.x * 5 + d.y * 5},${p.y - d.y * 5 - d.x * 5}`, fill: color }));
      }
      group.append(svgEl('text', { x: mid.x, y: mid.y, fill: color, class: 'factionrel', 'text-anchor': 'middle', 'dominant-baseline': 'central' }, r.type));
      group.append(svgEl('rect', { x: mid.x - 28, y: mid.y - 16, width: 56, height: 32, fill: 'transparent' }));
      group.onclick = () => {
        // 동맹 → 적대 → 소속 → 소속 (the other way) → no line
        if (NEXT_REL[r.type]) r.type = NEXT_REL[r.type];
        else if (!r.flipped) {
          const other = factions.find(x => x.id === r.to);
          f.rels.splice(f.rels.indexOf(r), 1);
          other.rels.push({ to: f.id, type: '소속', flipped: true });
        } else f.rels.splice(f.rels.indexOf(r), 1);
        drawFactionMap();
      };
      lines.push(group);
    }
    const boxes = named.map(f => {
      const p = at.get(f.id), w = Math.min(130, [...f.name.trim()].length * 13 + 20);
      const node = svgEl('g', { class: 'factionnode' }, svgEl('rect', { x: p.x - w / 2, y: p.y - 14, width: w, height: 28, rx: 14, fill: picked === f.id ? factionColor(f) : '#161616', stroke: factionColor(f), 'stroke-width': picked === f.id ? 3 : 1.5 }),
        svgEl('text', { x: p.x, y: p.y, class: 'factionname', fill: picked === f.id ? '#000' : '#fff', 'text-anchor': 'middle', 'dominant-baseline': 'central' }, f.name.trim()));
      node.onclick = () => {
        if (!picked || picked === f.id) picked = picked === f.id ? '' : f.id;
        else {
          const from = factions.find(x => x.id === picked);
          const linked = from.rels.some(r => r.to === f.id) || f.rels.some(r => r.to === from.id);
          if (linked) picked = f.id;
          else { from.rels.push({ to: f.id, type: '동맹' }); picked = ''; }
        }
        drawFactionMap();
      };
      return node;
    });
    const said = picked ? `"${factionLabel(factions.find(f => f.id === picked))}" 를 골랐어요. 이어 줄 세력을 누르세요.` : '두 세력을 차례로 누르면 선이 이어져요. 선을 누르면 동맹·적대·소속으로 바뀌고, 한 번 더 누르면 지워져요.';
    factionMap.replaceChildren(svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': '세력 관계도' }, ...lines, ...boxes), h('p', { className: 'hint', textContent: said }));
  };
  const drawFactions = () => {
    // The description folds open and shut in place, without redrawing the card.
    const descBox = f => {
      const preview = h('span', { className: 'descpreview', textContent: f.desc.trim().split('\n')[0] });
      const box = h('div', { className: 'descwrap' + (f.desc.trim() ? ' open' : '') }, h('div', {},
        h('textarea', { className: 'field', value: f.desc, placeholder: '어떤 세력인가요? (목적·성격·구성원)', ariaLabel: '세력 설명', oninput: event => { f.desc = event.target.value; preview.textContent = f.desc.trim().split('\n')[0]; } })));
      const toggle = h('button', { type: 'button', className: 'desctoggle', ariaExpanded: String(box.classList.contains('open')), onclick: () => {
        toggle.ariaExpanded = String(box.classList.toggle('open'));
      } }, h('i', { textContent: '▸' }), h('span', { textContent: '설명' }), preview);
      return h('div', { className: 'desc' }, toggle, box);
    };
    const card = (f, i) => h('section', { className: 'faction' },
      h('div', { className: 'factionhead' },
        h('i', { className: 'dot', style: `background:${factionColor(f)}` }),
        h('input', { type: 'text', value: f.name, placeholder: '세력 이름', ariaLabel: '세력 이름', oninput: event => { f.name = event.target.value; drawFactionMap(); } }),
        button('✕', async event => {
          const row = event.target.closest('.faction');
          if ((f.name.trim() || f.desc.trim()) && !await ask(`"${factionLabel(f)}" 세력을 지울까요?`, { ok: '지우기', danger: true })) return;
          await leave(row);
          factions.splice(factions.indexOf(f), 1);
          for (const o of factions) o.rels = o.rels.filter(r => r.to !== f.id);
          drawFactions();
        }, 'plain mini')),
      descBox(f));
    const add = h('input', { type: 'text', className: 'factionadd', placeholder: '세력 이름을 쓰고 Enter', ariaLabel: '세력 추가', onkeydown: event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (!add.value.trim()) return;
      factions.push({ id: newId(), name: add.value.trim(), desc: '', rels: [] });
      drawFactions();
      factionBox.querySelector('.factionadd').focus();
    } });
    factionBox.replaceChildren(
      h('label', { className: 'field', textContent: '세력과 집단' }),
      add,
      ...factions.map(card),
      factionMap);
    drawFactionMap();
  };
  // A plot is parts (columns) holding blocks (cards); a block can point at character and world notes.
  const parts = structuredClone(note?.parts ?? []);
  const linkable = all.filter(n => n.id !== note?.id && (n.kind === '캐릭터' || n.kind === '세계관'));
  const known = id => linkable.find(n => n.id === id);
  const plotBox = h('div', { className: 'plot' });
  const swap = (list, i, step) => {
    const j = i + step;
    if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
  };

  const openBlock = (part, block) => {
    const dialog = h('dialog', { className: 'ask blockdialog' });
    const name = h('input', { type: 'text', className: 'subtitle', value: block.title, placeholder: '블록 제목' });
    const text = h('textarea', { className: 'field', value: block.body, placeholder: '내용을 입력하세요...' });
    const links = new Set(block.links);
    const chips = h('div', { className: 'tags' });
    const picker = h('div', { className: 'linkpick' });
    const drawLinks = () => {
      const linked = [...links].map(known).filter(Boolean);
      chips.replaceChildren(...linked.map(n => button(`${n.kind} · ${n.title || '제목 없음'} ✕`, async event => { await leave(event.target); links.delete(n.id); drawLinks(); }, 'chip')));
      const free = linkable.filter(n => !links.has(n.id));
      picker.replaceChildren(...(linkable.length ? free.map(n => button(`+ ${n.kind} · ${n.title || '제목 없음'}`, () => { links.add(n.id); drawLinks(); }, 'choicebox'))
        : [h('p', { className: 'hint', textContent: '캐릭터나 세계관 노트를 먼저 만들면 여기서 연결할 수 있어요.' })]));
    };
    drawLinks();
    // A block can point at the manuscript it became: a work, and optionally one of its episodes.
    let read = works.some(w => w.id === block.read?.work) ? { ...block.read } : {};
    const workSelect = h('select', { className: 'readselect', ariaLabel: '연결할 작품' },
      h('option', { value: '', textContent: '연결 안 함' }), ...works.map(w => h('option', { value: w.id, textContent: w.title })));
    const episodeSelect = h('select', { className: 'readselect', ariaLabel: '연결할 회차' });
    const openRead = button('원고 열기 ›', async () => {
      commit();
      dialog.close();
      await saveAndGo(read.episode ? `#/read/${read.work}/${read.episode}` : '#/work/' + read.work);
    }, 'plain');
    const drawEpisodes = () => {
      const work = works.find(w => w.id === read.work);
      episodeSelect.hidden = openRead.hidden = !work;
      episodeSelect.replaceChildren(h('option', { value: '', textContent: '작품 전체' }), ...(work?.episodes ?? []).map(e => h('option', { value: e.id, textContent: e.title })));
      episodeSelect.value = read.episode ?? '';
    };
    workSelect.value = read.work ?? '';
    workSelect.onchange = () => { read = workSelect.value ? { work: workSelect.value, episode: '' } : {}; drawEpisodes(); };
    episodeSelect.onchange = () => { read.episode = episodeSelect.value; };
    drawEpisodes();
    const commit = () => {
      Object.assign(block, { title: name.value.trim(), body: text.value, links: [...links] });
      if (read.work) block.read = { ...read }; else delete block.read;
    };
    let step = 0;
    let removed = false;
    dialog.append(h('div', { className: 'blocksheet' },
      h('div', { className: 'blocktools' },
        h('span', { className: 'hint', textContent: '↰ ' + (part.title || '파트') }),
        button('위로', () => { step = -1; dialog.close(); }, 'plain'),
        button('아래로', () => { step = 1; dialog.close(); }, 'plain'),
        button('삭제', async () => {
          if ((block.title || block.body || links.size || name.value || text.value) && !await ask('이 블록을 지울까요?', { ok: '지우기', danger: true })) return;
          removed = true;
          dialog.close();
        }, 'plain remove')),
      name,
      h('label', { className: 'field', textContent: '내용' }), text,
      h('label', { className: 'field', textContent: '연결 (등장인물·세계관)' }), chips, picker,
      h('label', { className: 'field', textContent: '원고 연결 (A 보관함 작품)' }), workSelect, episodeSelect, openRead,
      h('div', { className: 'row' }, button('확인', () => dialog.close(), 'primary grow'))));
    showDialog(dialog, () => {
      const at = part.blocks.indexOf(block);
      if (removed) part.blocks.splice(at, 1);
      else {
        commit();
        swap(part.blocks, at, step);
      }
      drawPlot();
    });
  };

  const collapsed = new Set();
  const drawPlot = () => {
    const card = (part, block) => h('button', { type: 'button', className: 'block', onclick: () => openBlock(part, block) },
      h('strong', { textContent: block.title || '제목 없는 블록' }),
      h('span', { textContent: block.body.trim().split('\n')[0] }),
      block.links.map(known).filter(Boolean).length
        ? h('small', { textContent: block.links.map(known).filter(Boolean).map(n => n.title || '제목 없음').join(' · ') }) : null,
      works.some(w => w.id === block.read?.work) ? h('small', { className: 'readmark', textContent: '원고 · ' + works.find(w => w.id === block.read.work).title }) : null);
    const blocks = parts.reduce((sum, part) => sum + part.blocks.length, 0);
    const letters = parts.reduce((sum, part) => sum + part.blocks.reduce((n, block) => n + block.body.length, 0), 0);
    const allFolded = parts.length > 0 && parts.every(part => collapsed.has(part.id));
    const part = (part, at) => h('section', { className: 'part' },
      h('div', { className: 'parthead' },
        button(collapsed.has(part.id) ? '▸' : '▾', () => { collapsed.has(part.id) ? collapsed.delete(part.id) : collapsed.add(part.id); drawPlot(); }, 'plain mini'),
        h('input', { type: 'text', className: 'parttitle', value: part.title, placeholder: '파트 이름', oninput: event => { part.title = event.target.value; } }),
        h('em', { textContent: String(part.blocks.length) }),
        button('▲', () => { swap(parts, at, -1); drawPlot(); }, 'plain mini'),
        button('▼', () => { swap(parts, at, 1); drawPlot(); }, 'plain mini'),
        button('✕', async event => {
          const column = event.target.closest('.part');
          if (part.blocks.length && !await ask(`"${part.title || '파트'}" 파트와 블록 ${part.blocks.length}개를 지울까요?`, { ok: '지우기', danger: true })) return;
          await leave(column);
          parts.splice(parts.indexOf(part), 1);
          drawPlot();
        }, 'plain mini')),
      ...(collapsed.has(part.id) ? [] : [
        h('input', { type: 'text', className: 'partdesc', value: part.desc, placeholder: '파트 설명', oninput: event => { part.desc = event.target.value; } }),
        ...part.blocks.map(block => card(part, block)),
        button('+ 블록', () => { const block = { id: newId(), title: '', body: '', links: [] }; part.blocks.push(block); drawPlot(); openBlock(part, block); }, 'plain addfield')]));
    plotBox.replaceChildren(...[
      parts.length ? h('div', { className: 'plotstats' },
        h('small', { textContent: `파트 ${parts.length} · 블록 ${blocks} · ${letters.toLocaleString('ko')}자` }),
        parts.length > 1 ? button(allFolded ? '모두 펼치기' : '모두 접기', () => { parts.forEach(p => allFolded ? collapsed.delete(p.id) : collapsed.add(p.id)); drawPlot(); }, 'plain mini') : null) : null,
      ...(parts.length ? [] : [
        h('p', { className: 'hint', textContent: '템플릿으로 시작하거나, 아래에서 파트를 직접 추가하세요.' }),
        h('div', { className: 'linkpick' }, ...Object.entries(PLOT_TEMPLATES).map(([name, list]) => button(name, () => {
          parts.push(...list.map(([title, desc]) => ({ id: newId(), title, desc, blocks: [] })));
          drawPlot();
        }, 'choicebox')))]),
      ...parts.map(part),
      button('+ 새 파트', () => { parts.push({ id: newId(), title: '', desc: '', blocks: [] }); drawPlot(); plotBox.querySelectorAll('.parttitle')[parts.length - 1].focus(); }, 'plain addfield')].filter(Boolean));
  };
  drawPlot();
  const title = h('input', { type: 'text', id: 'note-title', className: 'subtitle' });
  const body = h('textarea', { id: 'note-body', className: 'body', value: note?.body ?? '' });
  const box = h('div', {});
  const added = new Set();
  const skipped = new Set();
  let asking = false; // question cards show only after the reader asks for them
  const chooser = rest => {
    const dialog = h('dialog', { className: 'ask' });
    dialog.append(h('div', {}, h('p', { textContent: '추가할 칸을 고르세요.' }),
      h('div', { className: 'genrepick' }, ...rest.map(([key, label]) => button(label, () => {
        added.add(key);
        dialog.close();
        draw();
        document.getElementById('note-' + key)?.focus();
      }, 'choicebox'))),
      h('div', { className: 'row' }, button('닫기', () => dialog.close(), 'grow'))));
    showDialog(dialog);
  };
  const used = !note ? [] : all.filter(n => n.parts).flatMap(plot => plot.parts.flatMap(part =>
    part.blocks.filter(block => block.links?.includes(note.id)).map(block => ({ plot, part, block }))));
  const questionCard = ([key, label, short, , question]) => {
    const answer = h(short ? 'input' : 'textarea', { className: 'field', placeholder: '여기에 답을 적어보세요', ariaLabel: label });
    if (short) answer.type = 'text';
    const done = () => {
      if (!answer.value.trim()) return toast('답을 적거나 건너뛰기를 눌러주세요.');
      values[key] = answer.value;
      added.add(key);
      draw();
    };
    return h('div', { className: 'question' },
      h('small', { textContent: '질문 카드' }),
      h('strong', { textContent: question }),
      answer,
      h('div', { className: 'row' }, button('건너뛰기', () => { skipped.add(key); draw(); }, 'plain grow'), button('답하기', done, 'primary grow')));
  };
  const draw = () => {
    const form = NOTE_FORMS[kind];
    const shown = form.fields.filter(([key, , , always]) => always || added.has(key) || values[key]?.trim());
    const rest = form.fields.filter(f => !shown.includes(f));
    // The next unanswered question, asked one at a time; it can be skipped.
    drawKeywords();
    if (kind === '세계관') { drawParent(); drawFactions(); }
    if (kind === '캐릭터') drawCharacter(); // after the title field exists: the portrait placeholder shows its first letter
    const asked = form.fields.find(([key, , , , question]) => question && !values[key]?.trim() && !skipped.has(key));
    const filled = form.fields.filter(([key]) => values[key]?.trim()).length;
    title.placeholder = form.title[1];
    const entries = [
      ...shown.flatMap(([key, label, short]) => {
        const input = h(short ? 'input' : 'textarea', { id: 'note-' + key, className: 'field', value: values[key] ?? '', oninput: () => { values[key] = input.value; } });
        if (short) input.type = 'text';
        return [h('label', { htmlFor: 'note-' + key, className: 'field', textContent: label }), input];
      }),
      kind === '세계관' ? parentBox : null,
      kind === '세계관' ? factionBox : null,
      NOTE_KEYWORDS[kind] ? keywordBox : null,
      rest.length ? button('+ 칸 추가', () => chooser(rest), 'plain addfield') : null,
      asked ? button(asking ? '질문 닫기' : '질문으로 채우기', async () => {
        if (asking) await leave(box.querySelector('.question'));
        asking = !asking;
        draw();
        box.querySelector('.question')?.scrollIntoView({ block: 'center' });
      }, 'plain addfield') : null,
      asking && asked ? questionCard(asked) : null,
    ].filter(Boolean);
    let content;
    if (kind === '캐릭터') {
      basicSection.content.replaceChildren(portraitBox, ...entries);
      memoSection.content.replaceChildren(body);
      content = [basicSection.box, worldSection.box, relationSection.box, memoSection.box];
    } else {
      content = [...entries,
        ...(kind === '플롯' ? [h('label', { className: 'field', textContent: '파트' }), plotBox]
          : [form.fields.length ? h('label', { htmlFor: 'note-body', className: 'field', textContent: '메모' }) : null, body])];
    }
    box.replaceChildren(...[
      form.fields.some(f => f[4]) ? h('div', { className: 'gauge', title: '채운 칸' },
        h('div', { className: 'bar' }, h('i', { style: `width:${Math.round(filled / form.fields.length * 100)}%` })),
        h('small', { textContent: `완성도 ${filled}/${form.fields.length}` })) : null,
      h('label', { htmlFor: 'note-title', className: 'field', textContent: form.title[0] }), title,
      ...content,
      ...(used.length ? [h('label', { className: 'field', textContent: '이 노트가 나오는 플롯' }),
        h('ul', { className: 'usedin' }, ...used.map(u => h('li', {}, h('a', { href: '#/note/' + u.plot.id, textContent: `${u.plot.title || '제목 없음'} › ${u.part.title || '파트'} › ${u.block.title || '블록'}` }))))] : [])].filter(Boolean));
    body.ariaLabel = form.fields.length ? '메모' : '내용';
    body.className = form.fields.length ? 'body memo' : 'body';
    body.placeholder = form.fields.length ? '' : '내용을 적어주세요.';
  };
  title.value = note?.title ?? '';
  const kindButtons = NOTE_KINDS.map(name => button(name, () => { kind = name; mark(); draw(); }, 'choicebox'));
  const mark = () => kindButtons.forEach(b => b.setAttribute('aria-pressed', b.textContent === kind));
  mark();
  draw();
  const remove = note ? button('삭제', async () => {
    if (!await ask(`"${note.title || '제목 없음'}" 노트를 지울까요?${syncNote()}`, { ok: '지우기', danger: true })) return;
    await locked(() => removeNote(note.id));
    location.replace('#/notes');
  }, 'plain remove') : null;
  const form = h('form', {},
    h('div', { className: 'genrepick' }, ...kindButtons),
    h('div', { className: 'sheet' }, box),
    h('div', { className: 'bottombar' }, h('div', {}, h('button', { className: 'primary grow', textContent: '저장' }))));
  // Saves the note as it stands. Also used before jumping to a manuscript, so nothing typed is lost.
  const persist = async () => {
    const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    if (!title.value.trim() && !body.value.trim() && !Object.keys(fields).length && !parts.length && !factions.length) { toast('제목이나 내용을 적어주세요.'); return false; }
    const saved = { id: noteId, title: title.value.trim(), body: body.value, kind, updated: Date.now() };
    if (pinned) saved.pinned = true;
    if (worldIds.size) saved.worlds = [...worldIds];
    const kept = relations.filter(r => otherCharacters.some(n => n.id === r.to));
    if (kept.length) saved.relations = kept.map(r => ({ to: r.to, label: r.label.trim(), ...(r.type ? { type: r.type } : {}), dir: r.dir }));
    if (portrait && kind === '캐릭터') saved.image = portrait;
    if (kind === '세계관' && parentId) saved.parent = parentId;
    if (kind === '캐릭터' && originId) saved.origin = originId;
    if (keywords.length && NOTE_KEYWORDS[kind]) saved.keywords = keywords;
    if (Object.keys(fields).length) saved.fields = fields;
    if (parts.length) saved.parts = parts;
    // Kept under every kind, like plot parts: switching the kind must not throw the text away.
    const named = factions.filter(f => f.name.trim() || f.desc.trim());
    const alive = new Set(named.map(f => f.id));
    if (named.length) saved.factions = named.map(f => ({ id: f.id, name: f.name.trim(), desc: f.desc.trim(), rels: f.rels.filter(r => alive.has(r.to)).map(({ to, type }) => ({ to, type })) }));
    let keptBoth = false;
    await locked(async () => {
      // Another device may have changed this note while it was open here: keep both versions.
      const current = note && await getNote(noteId);
      const content = n => ({ ...n, pinned: undefined, updated: undefined });
      keptBoth = Boolean(current) && !Sync.same(content(current), content(note)) && !Sync.same(content(current), content(saved));
      if (keptBoth) Object.assign(saved, { id: newId(), title: `${saved.title} (충돌 사본)` });
      await saveNote(saved);
    });
    if (keptBoth) alert('수정하는 동안 다른 기기에서도 이 노트가 바뀌었어요. 두 글을 모두 남겼습니다.');
    navigator.storage?.persist?.();
    return saved.id;
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (await persist()) location.replace('#/notes');
  };

  // The note as plain text, for pasting elsewhere. It reflects what is on the screen, saved or not.
  const asText = () => {
    const nameOf = id => all.find(n => n.id === id)?.title || '제목 없음';
    const lines = [`${title.value.trim() || '제목 없음'} (${kind})`, ''];
    for (const [key, label] of NOTE_FORMS[kind].fields) if (values[key]?.trim()) lines.push(`[${label}]`, values[key].trim(), '');
    if (keywords.length && NOTE_KEYWORDS[kind]) lines.push('[키워드]', keywords.map(k => '#' + k).join(' '), '');
    if (kind === '세계관' && parentId) lines.push('[상위 세계관]', titleOf(parentId), '');
    if (kind === '캐릭터' && originId) lines.push('[바탕이 된 인물]', titleOf(originId), '');
    if (kind === '세계관' && factions.length) {
      lines.push('[세력과 집단]');
      for (const f of factions) {
        lines.push(`- ${factionLabel(f)}${f.desc.trim() ? ': ' + f.desc.trim() : ''}`);
        for (const r of f.rels) { const to = factions.find(o => o.id === r.to); if (to) lines.push(`  · ${r.type} → ${factionLabel(to)}`); }
      }
      lines.push('');
    }
    if (kind === '캐릭터') {
      if (worldIds.size) lines.push('[소속 세계관]', [...worldIds].map(nameOf).join(', '), '');
      const rels = relations.filter(r => otherCharacters.some(n => n.id === r.to));
      if (rels.length) lines.push('[관계]', ...rels.map(r => `${nameOf(r.to)}${r.label ? ' - ' + r.label : ''}`), '');
    }
    for (const part of parts) {
      lines.push(`■ ${part.title || '파트'}`, ...(part.desc ? [part.desc] : []));
      for (const block of part.blocks) {
        const who = block.links.filter(known).map(nameOf);
        lines.push(`- ${block.title || '블록'}${who.length ? ` (${who.join(', ')})` : ''}`, ...(block.body.trim() ? [block.body.trim()] : []));
      }
      lines.push('');
    }
    if (body.value.trim() && kind !== '플롯') lines.push(kind === '기타' ? '' : '[메모]', body.value.trim());
    return lines.join('\n').trim();
  };
  const copy = button('복사', async () => {
    try { await navigator.clipboard.writeText(asText()); toast('텍스트로 복사했습니다.'); } catch { toast('복사하지 못했습니다.'); }
  }, 'plain');
  const duplicate = button('복제', async () => {
    const savedId = await persist();
    if (!savedId) return;
    const original = await getNote(savedId);
    const copyOf = { ...structuredClone(original), id: newId(), title: (original.title || '제목 없음') + ' (복사본)', updated: Date.now() };
    delete copyOf.pinned;
    await locked(() => saveNote(copyOf));
    toast('복제했습니다.');
    location.replace('#/note/' + copyOf.id);
  }, 'plain');
  const pin = button(pinned ? '★ 고정됨' : '☆ 고정', async () => {
    pinned = !pinned;
    pin.textContent = pinned ? '★ 고정됨' : '☆ 고정';
    // Only the pin is saved here; text still being typed waits for 저장.
    await locked(async () => { const stored = await getNote(noteId); if (stored) await saveNote({ ...stored, pinned: pinned || undefined }); });
  }, 'plain');
  const tools = note ? h('div', { className: 'notetools' }, pin, copy, duplicate, remove) : null;
  return [header(note ? '노트 수정' : '새 노트', '#/notes'), tools, form];
}

// Covers are shrunk before saving so the library stays light.
async function shrinkImage(file, { size = 480, square = false } = {}) {
  const image = await createImageBitmap(file);
  if (square) {
    // A portrait: the middle square of the picture, shrunk to `size`.
    const side = Math.min(image.width, image.height), out = Math.min(size, side);
    const canvas = h('canvas', { width: out, height: out });
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, out, out);
    return canvas.toDataURL('image/jpeg', 0.8);
  }
  const scale = Math.min(1, size / Math.max(image.width, image.height));
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

async function workForm(work) {
  const title = h('input', { type: 'text', id: 'title', value: work?.title ?? '' });
  const intro = h('textarea', { id: 'intro', className: 'intro', value: work?.intro ?? '', placeholder: '줄거리를 적어주세요.' });
  const keywords = h('input', { type: 'text', id: 'keywords', value: work?.keywords ?? '', placeholder: '쉼표나 #으로 구분 (예: 판타지, 회귀)' });
  // A new work starts in the genre tab the reader came from.
  const chosen = new Set(work ? genresOf(work) : settings.genre ? [settings.genre] : []);
  const genreButtons = GENRES.map(name => button(name, () => {
    if (chosen.has(name)) chosen.delete(name);
    else { chosen.add(name); if (KEYWORDS[name]) { keywordTab = name; picker2.redraw(); } }
    markGenre();
  }, 'choicebox'));
  const markGenre = () => genreButtons.forEach(b => b.setAttribute('aria-pressed', chosen.has(b.textContent)));
  markGenre();
  keywordTab = [...chosen].find(g => KEYWORDS[g]) ?? keywordTab;
  const author = h('input', { type: 'text', id: 'author', value: work?.author ?? '', placeholder: '이 작품에 쓴 필명' });
  const addedTags = () => parseTags(keywords.value);
  const picker2 = keywordTable({
    selected: addedTags,
    own: parseTags(work?.keywords),
    toggle: word => {
      const rest = addedTags().filter(t => tagKey(t) !== tagKey(word));
      keywords.value = (rest.length === addedTags().length ? [...rest, word] : rest).join(', ');
    },
  });
  keywords.oninput = () => picker2.redraw();
  const platform = h('input', { type: 'text', id: 'platform', value: work?.platform ?? '', placeholder: '예: 웹소설 사이트, 개인 메모' });
  let cover = work?.cover ?? '';
  const preview = h('div', {});
  const showCover = () => preview.replaceChildren(coverImage({ cover, title: title.value || '?' }));
  const picker = h('input', { type: 'file', id: 'cover', accept: 'image/*', hidden: true, onchange: async () => {
    if (!picker.files[0]) return;
    try { cover = await shrinkImage(picker.files[0]); showCover(); } catch { alert('이미지를 읽을 수 없습니다.'); }
  } });
  showCover();
  const readFields = () => ({ title: title.value.trim(), platform: platform.value.trim(), intro: intro.value.trim(), keywords: keywords.value.trim(), cover, ...genreFields(GENRES.filter(g => chosen.has(g))), author: author.value.trim() });
  const opened = readFields();
  const form = h('form', {}, ...[
    h('label', { textContent: '표지 (선택)' }),
    h('div', { className: 'coverpick' }, preview,
      button('표지 고르기', () => picker.click()),
      button('표지 빼기', () => { cover = ''; picker.value = ''; showCover(); }, 'plain'),
      picker),
    h('label', { htmlFor: 'title', textContent: '작품명' }), title,
    h('label', { htmlFor: 'author', textContent: '작가명 (필명)' }), author,
    h('label', { textContent: '장르 (여러 개 선택 가능)' }), h('div', { className: 'genrepick' }, ...genreButtons),
    h('label', { htmlFor: 'intro', textContent: '작품소개 (줄거리)' }), intro,
    h('label', { htmlFor: 'keywords', textContent: '키워드' }), keywords,
    h('details', {}, h('summary', { textContent: '키워드 골라 넣기' }), picker2),
    h('label', { htmlFor: 'platform', textContent: '연재처 (선택)' }), platform,
    h('div', { className: 'bottombar' }, h('div', {}, h('button', { className: 'primary grow', textContent: '저장' })))].filter(Boolean));
  form.onsubmit = async event => {
    event.preventDefault();
    if (!title.value.trim()) return toast('제목을 입력하세요.');
    const fields = readFields();
    // Only what was changed here is written, so a change that arrived from another device meanwhile stays.
    if (work) for (const key of Object.keys(fields)) if (Sync.same(fields[key], opened[key])) delete fields[key];
    const saved = await locked(async () => {
      const current = work ? await getWork(work.id) ?? work : { id: newId(), episodes: [] };
      const next = { ...current, ...fields };
      await saveWork(next);
      return next;
    });
    navigator.storage?.persist?.();
    location.replace('#/work/' + saved.id);
  };
  return [header(work ? '작품 정보 수정' : '새 작품', work ? '#/work/' + work.id : '#/'), form];
}

function workScreen(work) {
  const { last, target } = resumePoint(work);
  const tags = parseTags(work.keywords);

  const rows = h('ul', {});
  const order = button('', () => { setSetting({ newestFirst: !settings.newestFirst }); fill(); }, 'plain order');
  const byNumber = button('번호순 정렬', async () => {
    const sorted = sortedByNumber(work.episodes);
    if (sorted.every((e, i) => e === work.episodes[i])) return toast('이미 번호순입니다.');
    if (!await ask('회차를 제목의 번호순으로 다시 정렬할까요? 번호가 없는 회차는 제자리에 둡니다.', { ok: '정렬' })) return;
    await locked(async () => {
      const fresh = await getWork(work.id);
      if (!fresh) return;
      await saveWork({ ...fresh, episodes: sortedByNumber(fresh.episodes) });
      work.episodes = sortedByNumber(work.episodes);
    });
    fill();
    toast('번호순으로 정렬했습니다.');
  }, 'plain');
  const fill = () => {
    order.textContent = settings.newestFirst ? '↓↑ 최신화부터' : '↓↑ 1화부터';
    const episodes = settings.newestFirst ? [...work.episodes].reverse() : work.episodes;
    rows.replaceChildren(...episodes.map(e => h('li', { className: e === last ? 'episode current' : 'episode' },
      h('a', { href: `#/read/${work.id}/${e.id}` },
        h('span', { className: 'about' }, h('strong', { textContent: e.title }),
          h('small', { textContent: [`${e.text.length.toLocaleString()}자`, e.added && new Date(e.added).toLocaleDateString('ko')].filter(Boolean).join(' · ') }))))));
  };
  fill();

  const episodesView = h('div', { className: 'tabview' },
    h('div', { className: 'between' },
      link('+ 붙여넣기', '#/add/' + work.id, 'button plain'),
      button('+ TXT 파일', () => { txtInput.dataset.work = work.id; txtInput.click(); }, 'plain'),
      byNumber,
      order),
    work.episodes.length ? rows : h('p', { className: 'hint', textContent: '아직 회차가 없습니다.' }));
  const infoView = h('div', { className: 'tabview', hidden: true },
    h('p', { className: 'summary', textContent: work.intro || '작품소개가 없습니다.' }),
    h('div', { className: 'tags' }, ...tags.map(t => button('#' + t, () => { search.query = ''; search.tags = [t]; keywordTab = tabFor(t, genresOf(work)) ?? keywordTab; go('#/search'); }, 'chip'))),
    h('div', { className: 'row' }, link('작품 정보 수정', '#/rename/' + work.id), button('작품 삭제', async () => {
      if (!await ask(`"${work.title}"과 ${work.episodes.length}개 회차를 삭제할까요? 되돌릴 수 없습니다.${syncNote()}`, { ok: '삭제', danger: true })) return;
      await locked(() => removeWork(work.id));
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
        h('small', { textContent: [work.author, genresOf(work).join(', '), work.platform, `총 ${work.episodes.length}화`].filter(Boolean).join(' · ') }))),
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
  const keepDraft = () => store(draftKey, { title: title.value, text: text.value });
  const count = h('small', { className: 'count' });
  const showCount = () => { count.textContent = `${text.value.length.toLocaleString()}자`; };
  showCount();
  title.oninput = keepDraft;
  text.oninput = () => { showCount(); keepDraft(); };

  let savedId = episode?.id;

  async function save() {
    if (!text.value.trim()) { toast('본문이 비어 있습니다.'); return false; }
    const body = text.value.replace(/\r\n?/g, '\n').trimEnd();
    let parts = null;
    if (!episode) {
      const found = splitEpisodes(text.value);
      if (found.length > 1 && await ask(`회차 제목이 여러 개 보입니다. ${found.length}개 회차로 나눌까요?\n\n${found.slice(0, 5).map(p => p.title).join('\n')}`, { ok: '나눠서 저장', cancel: '한 회차로 저장' })) parts = found;
    }
    let keptBoth = false;
    await locked(async () => {
      const fresh = await getWork(work.id) ?? { ...work };
      const name = title.value.trim() || episode?.title || `${fresh.episodes.length + 1}화`;
      if (episode) {
        const edited = { ...episode, title: name, text: body };
        const current = fresh.episodes.find(e => e.id === episode.id);
        if (current && !Sync.same(current, episode) && !Sync.same(current, edited)) {
          // Another device changed this episode while it was open here: keep both versions.
          keptBoth = true;
          savedId = newId();
          fresh.episodes = fresh.episodes.flatMap(e => e === current ? [e, { ...edited, id: savedId, title: `${name} (충돌 사본)` }] : [e]);
        } else {
          fresh.episodes = current ? fresh.episodes.map(e => e === current ? edited : e) : [...fresh.episodes, edited];
        }
      } else {
        const added = parts
          ? parts.map(p => ({ id: newId(), added: Date.now(), ...p }))
          : [{ id: newId(), title: name, added: Date.now(), text: body }];
        fresh.episodes = [...fresh.episodes, ...added];
      }
      await saveWork(fresh);
    });
    if (keptBoth) alert('수정하는 동안 다른 기기에서도 이 회차가 바뀌었어요. 두 글을 모두 남겼습니다.');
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
    h('div', { className: 'bottombar' }, h('div', {},
      episode ? null : button('저장 후 다음 회차', async () => {
        if (await save()) { await render(); toast('저장했습니다.'); }
      }, 'outline'),
      button('저장', async () => { if (await save()) location.replace(episode ? `#/read/${work.id}/${savedId}` : back); }, 'primary grow'))),
  ];
}

const PAGE_GAP = 40;
let openAt = null; // 'start' or 'end' when moving between episodes; otherwise the saved place
let pager = null; // the open reader

// Splits the text into screen-sized pages with CSS columns, so no line is ever cut in half.
function createPager(view, article, number, episode, moved) {
  let page = 0;
  let count = 1; // spreads: what one swipe moves
  let columns = 1; // single pages, what the page number counts
  let perView = 1;
  const step = () => view.clientWidth + PAGE_GAP;

  function show(target) {
    page = Math.max(0, Math.min(count - 1, target));
    article.style.transform = `translateX(${-page * step()}px)`;
    number.textContent = pageLabel(page, perView, columns);
    const ratio = count > 1 ? page / (count - 1) : 0;
    store('pos:' + episode.id, ratio);
    moved(page, count, count > 1 ? ratio : 1);
  }
  // Re-count after the size, font or screen changes, staying at the same place in the text.
  function layout(ratio = count > 1 ? page / (count - 1) : 0) {
    perView = columnsPerView(innerWidth, settings.spread);
    document.documentElement.dataset.spread = perView; // widens the reading area before it is measured
    if (!view.clientWidth) return;
    article.classList.remove('turning');
    const width = columnWidth(view.clientWidth, PAGE_GAP, perView);
    article.style.columnWidth = width + 'px';
    columns = columnCount(article.scrollWidth, width, PAGE_GAP);
    if (perView > 1) { // a short text leaves the second column of the last spread empty: do not count it
      const range = document.createRange();
      range.selectNodeContents(article);
      const left = article.getBoundingClientRect().left;
      const end = Math.max(0, ...Array.from(range.getClientRects(), rect => rect.right - left));
      columns = Math.min(columns, usedColumns(end, width, PAGE_GAP));
    }
    count = spreadCount(columns, perView);
    show(Math.round(ratio * (count - 1)));
  }
  function start(at) {
    layout(at === 'end' ? 1 : at === 'start' ? 0 : load('pos:' + episode.id, 0));
    const hit = article.querySelector('mark');
    if (hit) show(Math.floor((hit.getBoundingClientRect().left - article.getBoundingClientRect().left) / step()));
  }
  const turn = direction => {
    if (page + direction < 0 || page + direction >= count) return false;
    article.classList.add('turning');
    show(page + direction);
    return true;
  };
  // The page follows a sideways drag, and gives only a third of the way past either end.
  const drag = dx => {
    const edge = dx > 0 ? page === 0 : page === count - 1;
    article.classList.remove('turning');
    article.style.transform = `translateX(${-page * step() + (edge ? dx / 3 : dx)}px)`;
  };
  const settle = () => {
    article.classList.add('turning');
    show(page);
  };
  return { start, layout: () => layout(), turn, show, drag, settle };
}

function episodeList(work, episode, open) {
  const dialog = h('dialog', { className: 'ask episodes' });
  const rows = work.episodes.map(e => {
    const row = button(e.title, () => { dialog.close(); if (e !== episode) open(e, 'start'); }, e === episode ? 'listrow current' : 'listrow');
    if (e === episode) row.setAttribute('aria-current', 'true');
    return row;
  });
  dialog.append(h('div', {}, h('h2', { textContent: '회차 목록' }), h('div', { className: 'listrows' }, ...rows)));
  showDialog(dialog);
  rows[work.episodes.indexOf(episode)].scrollIntoView({ block: 'center' });
}

function readScreen(work, episode) {
  const index = work.episodes.indexOf(episode);
  const open = (target, at) => {
    openAt = at;
    document.documentElement.dataset.turn = work.episodes.indexOf(target) > index ? 'next' : 'prev';
    location.replace(`#/read/${work.id}/${target.id}`);
  };
  store('last:' + work.id, episode.id);
  store('readAt:' + work.id, Date.now());
  libraryChanged(); // so the other devices hear where this one is

  const panel = settingsPanel();
  const gear = button('⚙\uFE0E', () => {
    panel.hidden = !panel.hidden;
    gear.setAttribute('aria-expanded', !panel.hidden);
  }, 'gear');
  gear.ariaLabel = '읽기 설정';
  gear.setAttribute('aria-expanded', false);

  const edit = link('', `#/edit/${work.id}/${episode.id}`, 'button plain iconbutton');
  edit.append(icon('edit'));
  edit.ariaLabel = '이 회차 수정';
  const remove = button('', async () => {
    if (!await ask(`"${episode.title}"을 삭제할까요? 되돌릴 수 없습니다.${syncNote()}`, { ok: '삭제', danger: true })) return;
    await locked(async () => {
      const fresh = await getWork(work.id);
      if (fresh) await saveWork({ ...fresh, episodes: fresh.episodes.filter(e => e.id !== episode.id) });
    });
    location.replace('#/work/' + work.id);
  }, 'plain iconbutton');
  remove.append(icon('trash'));
  remove.ariaLabel = '이 회차 삭제';

  const article = h('article', {}, ...episodeText(episode));
  const view = h('div', { className: 'pager' }, article);
  const number = h('output', { className: 'pagenumber', ariaLabel: '페이지' });
  const slider = h('input', { type: 'range', min: 0, ariaLabel: '페이지 이동' });
  const percent = h('output', {});
  const controller = createPager(view, article, number, episode, (page, count, ratio) => {
    slider.max = Math.max(1, count - 1);
    slider.value = count > 1 ? page : 1;
    slider.disabled = count < 2;
    slider.style.setProperty('--done', ratio * 100 + '%');
    percent.textContent = Math.round(ratio * 100) + '%';
  });
  slider.oninput = () => controller.show(Number(slider.value));

  // One step forward or back: a page, or the neighbouring episode at the ends.
  function advance(direction) {
    if (controller.turn(direction)) return;
    const target = work.episodes[index + direction];
    if (target) open(target, direction > 0 ? 'start' : 'end');
    else toast(direction > 0 ? '마지막 화입니다.' : '첫 화입니다.');
  }
  function tap(zone) {
    if (!panel.hidden) { gear.click(); return; }
    if (zone === 0) app.classList.toggle('immersed');
    else { app.classList.add('immersed'); advance(zone); }
  }

  let down = null;
  let swiped = false;
  const surface = h('div', { className: 'surface' }, view, number);
  let dragging = false;
  const release = () => {
    if (dragging) controller.settle(); // back to its page; a turn then carries on from where the finger left it
    down = null;
    dragging = false;
  };
  surface.onpointerdown = event => { down = { x: event.clientX, y: event.clientY }; swiped = false; };
  surface.onpointermove = event => {
    if (!down || still()) return;
    if (!event.buttons) return release(); // a mouse let go outside the page
    const dx = event.clientX - down.x;
    if (!dragging) {
      if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(event.clientY - down.y) || String(getSelection())) return;
      dragging = swiped = true; // a drag is never a tap
    }
    controller.drag(dx);
  };
  surface.onpointerup = event => {
    if (!down) return;
    const dx = event.clientX - down.x;
    const far = Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(event.clientY - down.y);
    release();
    if (far) { swiped = true; tap(dx < 0 ? 1 : -1); }
  };
  surface.onpointercancel = release;
  surface.onclick = event => {
    if (swiped || getSelection().toString()) return;
    const box = surface.getBoundingClientRect();
    const third = Math.floor((event.clientX - box.left) / (box.width / 3));
    tap(third <= 0 ? -1 : third >= 2 ? 1 : 0);
  };

  const tool = (name, label, onclick) => {
    const b = button('', onclick, 'tool');
    b.append(icon(name), h('span', { textContent: label }));
    return b;
  };
  const jump = (offset, name, label) => {
    const target = work.episodes[index + offset];
    const b = tool(name, label, () => open(target, 'start'));
    b.disabled = !target;
    return b;
  };

  const screen = h('div', { className: 'reading' },
    surface,
    h('div', { className: 'topbar' }, header(episode.title, '#/work/' + work.id, edit, remove, gear), panel),
    h('nav', { className: 'bottombar reader' },
      h('div', { className: 'progress' }, slider, percent),
      h('div', { className: 'tools' },
        tool('list', '목록', () => episodeList(work, episode, open)),
        jump(-1, 'prev', '이전'), jump(1, 'next', '다음'))));

  if (!load('tapHint', false)) {
    const hint = button('', () => { store('tapHint', true); vanish(hint); }, 'taphint');
    hint.append(...['왼쪽\n이전', '가운데\n메뉴', '오른쪽\n다음'].map(text => h('span', { textContent: text })));
    screen.append(hint);
  }

  pager = { ...controller, advance, view };
  return [screen];
}

// ---------- search ----------

// A keyword row scrolls sideways. A fade on its right edge says there is more, and goes at the end.
const markMore = row => row.classList.toggle('more', row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
const moreWatch = new ResizeObserver(entries => entries.forEach(entry => markMore(entry.target)));
function fadeMore(row) {
  row.addEventListener('scroll', () => markMore(row), { passive: true });
  moreWatch.observe(row); // also marks it once it is first laid out
}

// The table used both to filter a search and to tag a work.
// selected() lists chosen keywords, toggle() flips one, and counts (search only) says how many works use each.
let keywordTab = Object.keys(KEYWORDS)[0];

// The tab whose table holds this keyword. The work's own genres win when several tables have it.
function tabFor(tag, genres) {
  const holds = name => KEYWORDS[name]?.some(([, words]) => words.split(' ').some(w => tagKey(w) === tagKey(tag)));
  return genres.find(holds) ?? Object.keys(KEYWORDS).find(holds) ?? genres.find(g => KEYWORDS[g]) ?? null;
}
function keywordTable({ selected, toggle, counts, own }) {
  const table = h('div', { className: 'kw' });
  const draw = () => {
    const chosen = new Set(selected().map(tagKey));
    const preset = new Set(Object.values(KEYWORDS).flat().flatMap(([, words]) => words.split(' ')).map(tagKey));
    const mine = own.filter(t => !preset.has(tagKey(t)));
    const rows = KEYWORDS[keywordTab].map(([name, words]) => [name, words.split(' ')]);
    if (mine.length) rows.unshift(['내 키워드', mine]);
    const scrolled = new Map([...table.querySelectorAll('.words')].map(el => [el.dataset.name, el.scrollLeft]));

    table.replaceChildren(
      h('div', { className: 'tabs' }, ...Object.keys(KEYWORDS).map(name => {
        const tab = button(name, () => { keywordTab = name; draw(); }, 'tab');
        tab.setAttribute('aria-pressed', name === keywordTab);
        return tab;
      })),
      ...rows.map(([name, words]) => h('div', { className: 'kwrow' },
        h('b', { textContent: name }),
        h('div', { className: 'words' }, ...words.map(word => {
          const count = counts?.get(tagKey(word)) ?? 0;
          const b = button(word, () => { toggle(word); draw(); }, counts && !count ? 'word unused' : 'word');
          if (count) b.append(h('em', { textContent: count }));
          b.setAttribute('aria-pressed', chosen.has(tagKey(word)));
          return b;
        })))));
    for (const el of table.querySelectorAll('.words')) {
      el.dataset.name = el.previousSibling.textContent;
      el.scrollLeft = scrolled.get(el.dataset.name) ?? 0;
      fadeMore(el);
    }
  };
  draw();
  table.redraw = draw;
  return table;
}

// Kept while the app is open so that coming back from a result shows the same search.
const search = { query: '', tags: [], sort: 'recent' };
let findOnOpen = null; // a search hit the reader should scroll to

async function searchScreen() {
  const works = await allWorks();
  const counts = new Map();
  const own = new Map();
  for (const w of works) {
    for (const [key, tag] of new Map(parseTags(w.keywords).map(t => [tagKey(t), t]))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      own.set(key, tag);
    }
  }

  const results = h('div', { ariaLive: 'polite' });
  const picked = h('div', { className: 'picked' });
  const input = h('input', { type: 'search', value: search.query, placeholder: '제목, 작가명, 본문 검색', ariaLabel: '검색어', enterKeyHint: 'search' });

  const toggle = word => {
    const i = search.tags.findIndex(t => tagKey(t) === tagKey(word));
    if (i < 0) search.tags.push(word); else search.tags.splice(i, 1);
    show();
  };
  const table = keywordTable({ selected: () => search.tags, toggle, counts, own: [...own.values()] });

  function show() {
    picked.replaceChildren(...search.tags.map(tag => {
      const chip = button(`#${tag} ✕`, async () => { await leave(chip); toggle(tag); table.redraw(); }, 'chip');
      chip.ariaLabel = tag + ' 해제';
      return chip;
    }));
    if (search.tags.length) picked.append(button('전체해제', () => { search.tags = []; table.redraw(); show(); }, 'plain'));

    if (!search.query.trim() && !search.tags.length) {
      results.replaceChildren(h('p', { className: 'empty', textContent: '검색어를 입력하거나 키워드를 고르세요.' }));
      return;
    }
    const found = searchLibrary(works, search.query, search.tags);
    const readAt = w => load('readAt:' + w.id, 0);
    found.works.sort((a, b) => (search.sort === 'recent' ? readAt(b) - readAt(a) : 0) || byTitle(a, b));

    const parts = [];
    if (found.works.length) {
      const sort = h('select', { ariaLabel: '정렬', onchange: () => { search.sort = sort.value; show(); } },
        h('option', { value: 'recent', textContent: '최근 본 순' }),
        h('option', { value: 'title', textContent: '제목순' }));
      sort.value = search.sort;
      parts.push(h('div', { className: 'resulthead' }, h('h2', {}, '작품 ', h('em', { textContent: found.works.length })), sort),
        h('ul', {}, ...found.works.map(workRow)));
    }
    if (found.episodes.length) {
      parts.push(h('div', { className: 'resulthead' }, h('h2', {}, '회차 ', h('em', { textContent: found.episodes.length + (found.more ? '+' : '') }))),
        h('ul', {}, ...found.episodes.map(({ work, episode, snippet }) => h('li', { className: 'hit' },
          h('a', { href: `#/read/${work.id}/${episode.id}`, onclick: () => { findOnOpen = snippet ? { id: episode.id, query: search.query.trim() } : null; } },
            h('small', { textContent: work.title }), h('strong', { textContent: episode.title }),
            snippet ? h('p', { textContent: snippet }) : null)))));
      if (found.more) parts.push(h('p', { className: 'hint', textContent: '처음 50개만 보여줍니다. 검색어를 더 길게 입력해 보세요.' }));
    }
    results.replaceChildren(...(parts.length ? parts : [h('p', { className: 'empty', textContent: search.tags.length > 1 ? '고른 키워드를 모두 가진 작품에서 찾지 못했습니다. 키워드를 줄여 보세요.' : '찾는 결과가 없습니다.' })]));
  }

  let timer;
  input.oninput = () => {
    search.query = input.value;
    clearTimeout(timer);
    timer = setTimeout(show, 150);
  };
  input.onkeydown = event => { if (event.key === 'Enter') input.blur(); };
  show();

  return [
    h('div', { className: 'topbar' }, h('header', {}, link('‹', '#/'), input)),
    table,
    picked,
    results,
  ];
}

// The reader's text, with the searched words marked when opened from a search result.
function episodeText(episode) {
  const query = findOnOpen?.id === episode.id ? findOnOpen.query.normalize('NFC') : '';
  findOnOpen = null;
  const body = query ? episode.text.normalize('NFC') : episode.text;
  const at = query ? body.toLowerCase().indexOf(query.toLowerCase()) : -1;
  return at < 0 ? [body] : [body.slice(0, at), h('mark', { textContent: body.slice(at, at + query.length) }), body.slice(at + query.length)];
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
  const works = (await allWorks()).sort(byTitle);

  const choose = work => async () => {
    const draftKey = `draft:${work.id}:new`;
    if (load(draftKey, null) && !await ask('이 작품에 작성 중인 새 회차가 있습니다. 공유받은 글로 바꿀까요?', { ok: '바꾸기' })) return;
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
        if (!await ask('공유받은 글을 버릴까요? 원래 앱의 메모는 그대로 남습니다.', { ok: '버리기', danger: true })) return;
        await removeShared(item.key);
        await render();
      })),
  ];
}

// ---------- router and reading position ----------

let renderSeq = 0;
let shownHash = null;
let paintedHash = ''; // the screen that is in the page right now
let trail = [];
const places = new Map(); // how far each screen was scrolled when it was left
history.scrollRestoration = 'manual';
// List items rise in when a screen is entered or its tab changes, not on every redraw.
let tabbed = false;
let entered;

const relayout = () => requestAnimationFrame(() => pager?.layout());
addEventListener('resize', relayout);
document.fonts.addEventListener('loadingdone', relayout);
addEventListener('keydown', event => {
  if (!pager || !pager.view.isConnected || document.querySelector('dialog[open], .lock')) return;
  // The page slider uses the arrows itself, and with a modifier key they belong to the browser.
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input, textarea, select')) return;
  if (event.key === 'ArrowRight') pager.advance(1);
  else if (event.key === 'ArrowLeft') pager.advance(-1);
});

async function render() {
  if (!unlocked) return;
  const seq = ++renderSeq;
  const [, screen = '', workId, episodeId] = location.hash.split('/');
  if (!['notes', 'note'].includes(screen)) { noteSearchOpen = false; noteQuery = ''; noteTags = new Set(); }
  const work = workId ? await getWork(workId) : null;
  const episode = work?.episodes.find(e => e.id === episodeId);

  let nodes;
  if (screen === 'new') nodes = await workForm();
  else if (screen === 'share') nodes = await shareScreen();
  else if (screen === 'search') nodes = await searchScreen();
  else if (screen === 'collect') nodes = await collectScreen();
  else if (screen === 'notes') nodes = await notesScreen();
  else if (screen === 'map') nodes = await mapScreen();
  else if (screen === 'note' && workId) nodes = await noteForm(workId);
  else if (screen === 'rename' && work) nodes = await workForm(work);
  else if (screen === 'work' && work) nodes = workScreen(work);
  else if (screen === 'add' && work) nodes = episodeForm(work);
  else if (screen === 'edit' && episode) nodes = episodeForm(work, episode);
  else if (screen === 'read' && episode) nodes = readScreen(work, episode);
  else nodes = await libraryScreen();

  if (seq !== renderSeq) return;
  const reader = screen === 'read' && Boolean(episode);
  if (!reader) pager = null;
  const hash = location.hash || '#/';
  const { trail: walked, move } = visit(trail, hash);
  trail = walked;
  // Between two episodes of a work, the reader has already chosen which way the page slides.
  if (move !== 'same' && !(reader && paintedHash.startsWith(`#/read/${workId}/`))) {
    const turn = paintedHash && { forward: 'deeper', back: 'out' }[move];
    if (turn) document.documentElement.dataset.turn = turn;
    else delete document.documentElement.dataset.turn;
  }
  const place = move === 'back' && ['', 'notes', 'search'].includes(screen) ? places.get(hash) ?? 0 : 0;
  const enter = tabbed || move === 'forward' || move === 'side';
  tabbed = false;
  const paint = () => {
    if (enter || move === 'back') {
      clearTimeout(entered);
      app.classList.toggle('entering', enter);
      if (enter) entered = setTimeout(() => app.classList.remove('entering'), 800);
    }
    // The reader opens with its menus hidden; a tap in the middle shows them.
    app.classList.toggle('immersed', reader);
    app.replaceChildren(...nodes.filter(Boolean));
    paintedHash = hash;
    scrollTo({ top: place, behavior: 'instant' });
    if (screen === 'work') app.querySelector('li.episode.current')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (reader) { pager.start(openAt); openAt = null; }
    if (screen === 'search') {
      for (const word of app.querySelectorAll('.words [aria-pressed="true"]')) {
        const row = word.parentElement;
        row.scrollLeft += word.getBoundingClientRect().left - row.getBoundingClientRect().left - 8;
      }
    }
  };
  const moved = shownHash !== location.hash;
  shownHash = location.hash;
  if (moved && !document.hidden && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const transition = document.startViewTransition(paint);
    // The browser may cancel the animation (for example when the app goes to the background).
    // The screen is still painted, so that is not an error to report.
    transition.ready.catch(() => {});
    transition.finished.catch(() => {});
    await transition.updateCallbackDone;
  } else {
    paint();
  }
}

// The old screen is still in the DOM when this fires, so the position is still accurate.
addEventListener('hashchange', () => {
  places.set(paintedHash, scrollY);
  document.querySelectorAll('dialog').forEach(d => d.close(''));
  render();
});

// ---------- files ----------

txtInput.onchange = async () => {
  const files = [...txtInput.files].sort((a, b) => compareNames(a.name, b.name));
  txtInput.value = '';
  if (!files.length) return;
  try {
    const workId = txtInput.dataset.work;
    const added = [];
    for (const file of files) {
      const text = decodeText(await file.arrayBuffer());
      if (!text.trim()) continue;
      const name = file.name.replace(/\.txt$/i, '');
      let parts = splitEpisodes(text);
      if (!(parts.length > 1 && await ask(`${file.name}: ${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}`, { ok: '나눠서 저장', cancel: '한 회차로 저장' }))) {
        parts = [{ title: name, text: text.replace(/\r\n?/g, '\n').trimEnd() }];
      }
      added.push(...parts.map(p => ({ id: newId(), added: Date.now(), ...p })));
    }
    await locked(async () => {
      const work = await getWork(workId);
      await saveWork({ ...work, episodes: [...work.episodes, ...added] });
    });
    await render();
    toast(`${added.length}개 회차를 추가했습니다.`);
  } catch (error) {
    alert('파일을 추가하지 못했습니다: ' + error.message);
  }
};

async function exportBackup() {
  const works = await allWorks();
  const notes = await allNotes();
  if (!works.length && !notes.length) return toast('백업할 내용이 없습니다.');
  const name = `my-library-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ app: 'my-library', works, notes })], name, { type: 'application/json' });
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  store('backup', { at: Date.now(), mark: backupMark(works, notes) });
  await render();
  toast('백업 파일을 내보냈습니다.');
}

backupInput.onchange = async () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* reported below */ }
  if (!isBackup(data)) return alert('이 앱의 백업 파일이 아니거나 파일이 손상되었습니다.');
  try {
    // Ask about revised episodes first; the lock is never held while waiting for an answer.
    const { revisions } = mergeWorks(await allWorks(), data.works);
    let approved = [];
    if (revisions.length) {
      const names = revisions.slice(0, 5).map(r => `${r.workTitle} · ${r.before.title}`).join('\n');
      const more = revisions.length > 5 ? `\n외 ${revisions.length - 5}개` : '';
      if (await ask(`파일과 내용이 다른 회차가 ${revisions.length}개 있어요.\n\n${names}${more}\n\n바꾸면 지금 글은 사라집니다. 휴대전화에서 고친 글이 있다면 그대로 두세요.`,
        { ok: '파일 내용으로 바꾸기', cancel: '지금 글 두기', danger: true })) approved = revisions;
    }
    const result = await locked(async () => {
      const merged = mergeWorks(await allWorks(), data.works, approved);
      for (const work of merged.changed) await saveWork(work);
      return merged;
    });
    // Notes of the B shelf: a note that exists here with other text stays, and the file's version is kept as a copy.
    let noteCount = 0;
    if (data.notes?.length) {
      await locked(async () => {
        const local = keyed(await allNotes());
        const next = Sync.mergeNotes({}, keyed(data.notes), local);
        const changed = Object.keys(next).filter(id => !Sync.same(local[id], next[id]));
        noteCount = changed.length;
        await run('readwrite', s => { for (const id of changed) s.put(next[id]); return s.count(); }, 'notes');
      });
      if (noteCount) libraryChanged();
    }
    await render();
    const done = [
      noteCount && `${noteCount}개 노트 복원`,
      result.added && `${result.added}개 회차 추가`,
      result.replaced && `${result.replaced}개 회차 내용 변경`,
      result.reordered && '회차 순서 정리',
    ].filter(Boolean);
    toast(done.length ? `복원했습니다: ${done.join(', ')}` : result.changed.length ? '복원했습니다.' : '새로 복원할 내용이 없습니다.');
  } catch (error) {
    alert('백업을 복원하지 못했습니다: ' + error.message);
  }
};

// ---------- GitHub sync ----------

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
const localNotes = syncedStore('notes', allNotes);

// Where each work was last read lives in this device's own storage; sync carries it between devices.
const localProgress = {
  read: async () => Object.fromEntries((await workIds())
    .map(id => [id, { last: load('last:' + id, null), at: load('readAt:' + id, 0) }])
    .filter(([, p]) => p.last && p.at)),
  apply: async map => {
    for (const [id, p] of Object.entries(map)) { store('last:' + id, p.last); store('readAt:' + id, p.at); }
  },
};

const SYNC_PROBLEMS = {
  offline: '인터넷에 연결되면 올립니다.',
  token: '접속 키가 만료됐거나 삭제됐어요. 새 키로 설정을 다시 해야 해요.',
  permission: '접속 키에 이 저장소의 읽기와 쓰기 권한이 없어요.',
  missing: '저장소에 접근할 수 없어요. 키를 만들 때 my-library-data 저장소를 골랐는지 확인해 주세요.',
  public: '저장소가 공개 상태라 올리지 않았어요. 비공개 저장소를 사용해 주세요.',
  broken: '저장소의 작품 파일이 손상되어 동기화를 멈췄어요. 휴대전화의 글은 그대로입니다.',
  limit: 'GitHub 요청 한도를 넘었어요. 잠시 뒤 다시 시도합니다.',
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
    || (state?.notes !== undefined || (await allNotes()).length) && !Sync.same(keyed(await allNotes()), state?.notes ?? {});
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
let syncTimer;

function libraryChanged() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 3000);
}

function syncNow() {
  if (!unlocked || !syncConfig()) return Promise.resolve();
  if (syncing) { syncAgain = true; return syncing; }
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
          state: {
            load: () => syncState('readonly', s => s.get('last')),
            save: value => syncState('readwrite', s => s.put(value, 'last')),
          },
        });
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

addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

// ---------- lock ----------

// Asked once per device. With a sealed key the passphrase also connects sync. Without one,
// the 4-digit code is only a light barrier: it is visible in the public source.
const PIN = '9999';
// A new sealed key (for example after the old one expired) asks again once.
const LOCK_ID = SEALED_KEY ? SEALED_KEY.iv : PIN;
let unlocked = load('unlocked', null) === LOCK_ID && (!SEALED_KEY || load('sync', null) !== null);

function enterApp() {
  unlocked = true;
  store('unlocked', LOCK_ID);
  render().then(syncNow);
}

function passphraseScreen() {
  const message = h('p', { role: 'status', textContent: '암호 문장을 입력해 주세요. 이 기기에서는 처음 한 번만 물어봐요.' });
  // A plain text box on purpose: password fields and masking get in the way of Korean input.
  const input = h('input', { type: 'text', id: 'phrase', ariaLabel: '암호 문장', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  input.setAttribute('autocorrect', 'off');
  const submit = h('button', { className: 'primary', textContent: '들어가기' });
  const form = h('form', {}, input, submit);
  const screen = h('div', { className: 'lock' }, h('h1', { textContent: '내 서재' }), message, form);

  form.onsubmit = async event => {
    event.preventDefault();
    if (!input.value.trim() || submit.disabled) return;
    submit.disabled = true;
    message.textContent = '확인하는 중이에요.';
    const key = await Seal.open(SEALED_KEY, input.value);
    submit.disabled = false;
    if (!key) {
      message.textContent = '암호 문장이 맞지 않아요. 다시 입력해 주세요.';
      form.classList.remove('wrong');
      void form.offsetWidth; // restart the shake
      form.classList.add('wrong');
      input.select();
      return;
    }
    store('sync', { token: key });
    store('syncStatus', {});
    if (load('sync', null)?.token !== key) {
      message.textContent = '이 브라우저에서는 저장할 수 없어요. 개인정보 보호 모드를 끄고 다시 열어 주세요.';
      return;
    }
    navigator.storage?.persist?.();
    vanish(screen);
    enterApp();
  };
  document.body.append(screen);
}

function lockScreen() {
  let typed = '';
  const dots = h('div', { className: 'dots' }, ...Array.from(PIN, () => h('i', {})));
  const message = h('p', { role: 'status', textContent: '비밀번호 4자리를 입력해 주세요.' });
  const fill = () => [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i < typed.length));

  function press(key) {
    if (key === '⌫') typed = typed.slice(0, -1);
    else if (typed.length < PIN.length) typed += key;
    dots.classList.remove('wrong');
    fill();
    if (typed.length < PIN.length) return;
    if (typed === PIN) {
      removeEventListener('keydown', onKey);
      vanish(screen);
      enterApp();
      return;
    }
    typed = '';
    fill();
    void dots.offsetWidth; // restart the shake
    dots.classList.add('wrong');
    message.textContent = '비밀번호가 맞지 않아요. 다시 입력해 주세요.';
  }
  function onKey(event) {
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') press('⌫');
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map(key => {
    if (!key) return h('span', {});
    const b = button(key, () => press(key), 'key');
    if (key === '⌫') b.ariaLabel = '지우기';
    return b;
  });
  const screen = h('div', { className: 'lock' }, h('h1', { textContent: '내 서재' }), message, dots, h('div', { className: 'keypad' }, ...keys));
  addEventListener('keydown', onKey);
  document.body.append(screen);
}

// ---------- start ----------

addEventListener('unhandledrejection', event => alert('저장하거나 불러오지 못했습니다: ' + event.reason?.message));
applySettings();
if (unlocked) render().then(syncNow);
else if (SEALED_KEY) passphraseScreen();
else lockScreen();
if ('serviceWorker' in navigator) {
  // The page keeps running the code it started with, so a new version needs a reload. It waits for
  // the home screen with no dialog open, where nothing typed or being read can be interrupted.
  let controlled = Boolean(navigator.serviceWorker.controller); // false on a first visit
  let updated = false;
  const applyUpdate = () => {
    if (updated && unlocked && !(location.hash.split('/')[1] ?? '') && !document.querySelector('dialog[open]')) location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    updated ||= controlled;
    controlled = true;
    applyUpdate();
  });
  addEventListener('hashchange', applyUpdate);
  navigator.serviceWorker.register('sw.js').then(registration => {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) registration.update().catch(() => {}); // offline: try again next time
    });
  });
}
