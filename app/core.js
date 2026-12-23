// ---------- storage, DOM helpers, motion, settings and shared list parts ----------

const app = document.getElementById('app');
const txtInput = document.getElementById('txt-input');
const backupInput = document.getElementById('backup-input');
const noteInput = document.getElementById('note-input');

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
// Sync and backups carry every stored note; screens see only those that are not in the trash.
const storedNotes = () => run('readonly', s => s.getAll(), 'notes');
// A folder is stored as a note of kind '폴더', so sync and backups carry it; the screens read it apart.
const allNotes = async () => (await storedNotes()).filter(n => !n.deleted && n.kind !== '폴더');
const allFolders = async () => (await storedNotes()).filter(n => !n.deleted && n.kind === '폴더');
const TRASH_DAYS = 30;
const getNote = id => run('readonly', s => s.get(id), 'notes');
const saveNote = note => run('readwrite', s => s.put(note), 'notes').then(libraryChanged);
const removeNote = id => run('readwrite', s => s.delete(id), 'notes').then(libraryChanged);
const putNotes = notes => run('readwrite', s => { for (const note of notes) s.put(note); return s.count(); }, 'notes');
// Changes several stored notes in one go: `change` gets each note and returns what to store.
const changeNotes = (ids, change) => locked(async () => {
  const picked = (await storedNotes()).filter(n => ids.includes(n.id));
  await putNotes(picked.map(note => ({ ...change(note), updated: Date.now() })));
  libraryChanged();
});
const trashNotes = ids => changeNotes(ids, note => ({ ...note, deleted: Date.now() }));
const saveFolder = (title, tab, id = newId()) => saveNote({ id, kind: '폴더', title, body: '', tab, updated: Date.now() });
// `folder`: a folder id, '' for loose, undefined to follow the automatic rule again.
const moveNotes = (ids, folder) => changeNotes(ids, note => ({ ...note, folder }));
// Deleting a folder keeps its notes: they are made loose first, then the record goes.
const deleteFolder = async id => {
  const members = (await allNotes()).filter(n => n.folder === id).map(n => n.id);
  if (members.length) await moveNotes(members, '');
  await removeNote(id);
};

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
// A back button that returns to the screen this one was opened from; `fallback` when there is none.
function backLink(bar, fallback) {
  const back = bar.querySelector('a');
  back.href = fallback;
  back.onclick = event => { if (trail.length > 1) { event.preventDefault(); history.back(); } };
  return bar;
}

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
  list: 'M9 6.500h11M9 12h11M9 17.500h11M4.500 6.500h.010M4.500 12h.010M4.500 17.500h.010',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3',
  sync: 'M19 8.500A7.500 7.500 0 0 0 5.500 9M5 4.500V9h4.500M5 15.500a7.500 7.500 0 0 0 13.500-.5M19 19.500V15h-4.500',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
  save: 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14',
  restore: 'M12 15V4M7.500 8.500L12 4l4.500 4.500M5 19.500h14',
  edit: 'M4.500 19.500l1-4L16 5a2.100 2.100 0 0 1 3 3L8.500 18.500zM14 7l3 3',
  select: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM8.500 12.200l2.500 2.500 4.500-5',
  newfolder: 'M3.500 7a2 2 0 0 1 2-2h3.700l2 2.500h7.300a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 10.500v6M9 13.500h6',
  folder: 'M3.500 7a2 2 0 0 1 2-2h3.700l2 2.500h7.300a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
};
// h() for SVG, where everything is set as an attribute.
function svgEl(tag, attrs = {}, ...kids) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}
const icon = name => svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'icon' }, svgEl('path', { d: ICONS[name] }));
// A button or link that shows only an icon still needs a name for screen readers.
const iconed = (node, name, label) => { node.append(icon(name)); node.ariaLabel = label; return node; };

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
applyLabels(load('labels', null)); // the copy from the last sync, before any screen is drawn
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
