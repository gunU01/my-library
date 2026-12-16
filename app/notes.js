// ---------- B shelf: note kinds and the note list ----------

function notePreview(note) {
  if (note.parts?.length) {
    const blocks = note.parts.reduce((sum, part) => sum + part.blocks.length, 0);
    return `파트 ${note.parts.length}개 · 블록 ${blocks}개`;
  }
  const texts = Object.values(NOTE_FORMS).flatMap(f => f.fields).map(([key]) => note.fields?.[key]);
  const first = [...texts, note.body].find(t => t?.trim());
  return first ? plainStyle(first).trim().split('\n')[0] : '';
}

// A folder in the list: its name and how many notes it holds. Automatic folders are named after a world.
function folderRow(folder, open) {
  const anchor = h('a', { href: '#/notes', onclick: event => { event.preventDefault(); open(); } },
    h('strong', {}, icon('folder'), folder.title || '이름 없음'),
    h('small', { textContent: [folder.auto ? '세계관 폴더' : '폴더', folder.notes.length + '개'].join(' · ') }));
  return h('li', { className: 'note folder' }, anchor);
}

const starred = note => (note.pinned ? '★ ' : '') + noteName(note);

function noteRow(note) {
  return h('li', { className: 'note' }, h('a', { href: '#/note/' + note.id },
    h('strong', { textContent: starred(note) }),
    h('small', { textContent: [note.kind, notePreview(note)].filter(Boolean).join(' · ') }),
    note.keywords?.length ? h('small', { className: 'tagline', textContent: tagLine(note.keywords) }) : null));
}

// A note as text only, so reading it cannot change it.
async function noteView(id) {
  pager = null;
  const note = await getNote(id);
  if (!note || note.deleted) return notesScreen();
  const all = await allNotes();
  const works = await allWorks();
  const find = other => all.find(n => n.id === other);
  const noteLink = n => h('a', { href: '#/note/' + n.id, textContent: noteName(n) });
  const parts = [];
  const section = (label, ...nodes) => { if (nodes.length) parts.push(h('h3', { textContent: label }), ...nodes); };
  const text = value => h('p', {}, ...styled(value.trim()));
  const links = (label, notes) => section(label, ...(notes.length ? [h('ul', { className: 'usedin' }, ...notes.map(n => h('li', {}, noteLink(n))))] : []));

  for (const [key, label] of NOTE_FORMS[note.kind]?.fields ?? []) if (note.fields?.[key]?.trim()) section(label, text(note.fields[key]));
  if (note.kind === '세계관') {
    links('상위 세계관', [find(note.parent)].filter(Boolean));
    links('이 세계를 바탕으로 한 세계', all.filter(n => n.kind === '세계관' && n.parent === id));
    const factions = note.factions ?? [];
    const name = f => f.name || '이름 없음';
    section('세력과 집단', ...factions.flatMap(f => [h('h4', { textContent: name(f) }), ...(f.desc ? [text(f.desc)] : []),
      ...(f.rels ?? []).map(r => [r.type, factions.find(o => o.id === r.to)]).filter(([, to]) => to).map(([type, to]) => h('small', { textContent: `${type} → ${name(to)}` }))]));
    if (!factions.length && note.fields?.groups?.trim()) section('세력과 집단', text(note.fields.groups));
    links('이 세계의 인물', all.filter(n => n.kind === '캐릭터' && n.worlds?.includes(id)));
  }
  if (note.kind === '캐릭터') {
    links('바탕이 된 인물', [find(note.origin)].filter(Boolean));
    links('이 인물에서 나온 인물', all.filter(n => n.kind === '캐릭터' && n.origin === id));
    links('소속 세계관', (note.worlds ?? []).map(find).filter(Boolean));
    const rels = (note.relations ?? []).filter(r => find(r.to));
    section('관계', ...(rels.length ? [h('ul', { className: 'usedin' }, ...rels.map(r => h('li', {}, noteLink(find(r.to)),
      h('small', { textContent: [REL_DIRS.find(([dir]) => dir === (r.dir ?? legacyDir(r.type)))?.[1], r.label].filter(Boolean).join(' ') }))))] : []));
  }
  for (const part of note.parts ?? []) {
    section(part.title || '파트', ...(part.desc ? [text(part.desc)] : []), ...part.blocks.flatMap(block => {
      const work = works.find(w => w.id === block.read?.work);
      const linked = (block.links ?? []).map(find).filter(Boolean);
      return [h('h4', { textContent: block.title || '제목 없는 블록' }), ...(block.body.trim() ? [text(block.body)] : []),
        ...(linked.length ? [h('div', { className: 'tags' }, ...linked.map(noteLink))] : []),
        ...(work ? [h('a', { href: '#/work/' + work.id, textContent: '원고 · ' + work.title })] : [])];
    }));
  }
  links('쓰인 플롯', all.filter(n => n.id !== id && n.parts?.some(p => p.blocks.some(b => b.links?.includes(id)))));
  if (note.kind !== '플롯' && note.body.trim()) {
    if (note.kind === '기타') parts.push(text(note.body)); else section('메모', text(note.body));
  }

  const article = h('article', { className: 'noteview' },
    note.image ? h('img', { src: note.image, alt: '' }) : null,
    h('h2', { textContent: starred(note) }),
    note.keywords?.length ? h('small', { textContent: tagLine(note.keywords) }) : null,
    ...parts);
  const view = h('div', { className: 'pager' }, article);
  const number = h('output', { className: 'pagenumber', ariaLabel: '페이지' });
  // The same pages as the work reader; the place is kept under the note's id.
  const controller = createPager(view, article, number, note, (page, count) => { number.hidden = count < 2; });
  const advance = direction => { controller.turn(direction); };
  const surface = h('div', { className: 'surface' }, view, number);
  const panel = settingsPanel();
  const gear = button('⚙\uFE0E', () => {
    panel.hidden = !panel.hidden;
    gear.setAttribute('aria-expanded', !panel.hidden);
  }, 'gear');
  gear.ariaLabel = '읽기 설정';
  gear.setAttribute('aria-expanded', false);
  turnGestures(surface, controller, zone => { if (!panel.hidden) gear.click(); else if (zone) advance(zone); });
  pager = { ...controller, advance, view };

  return [
    h('div', { className: 'reading notepages' },
      surface,
      h('div', { className: 'topbar' }, backLink(header(note.kind, '#/notes', link('편집', `#/note/${id}/edit`, 'button plain'), gear), '#/notes'), panel)),
  ];
}

// A small sheet with its own contents; the buttons inside close it.
function sheet(title, ...nodes) {
  const dialog = h('dialog', { className: 'ask' });
  dialog.append(h('div', {}, h('p', { textContent: title }), ...nodes));
  showDialog(dialog);
  return dialog;
}

// The notes ticked for one action together; null while not choosing.
let noteChosen = null;

// `moveChoices(ids)`: the folders the chosen notes may go to, or null when their kinds differ.
function chooseBar(shown, redraw, moveChoices) {
  const act = work => async () => {
    const ids = [...noteChosen];
    if (!ids.length) return toast('노트를 먼저 골라 주세요.');
    await work(ids);
  };
  const done = async message => { noteChosen = null; await render(); toast(message); };
  const kind = act(async ids => {
    const dialog = sheet(`${ids.length}개의 종류를 바꿉니다.`, h('div', { className: 'row' }, ...NOTE_KINDS.map(name => button(name, async () => {
      dialog.close();
      await changeNotes(ids, note => ({ ...note, kind: name }));
      await done(`${ids.length}개를 ${name}(으)로 바꿨습니다.`);
    }))));
  });
  const keyword = act(async ids => {
    const input = h('input', { type: 'text', placeholder: '키워드', ariaLabel: '붙일 키워드' });
    const add = async () => {
      const words = parseTags(input.value);
      if (!words.length) return;
      dialog.close();
      await changeNotes(ids, note => {
        const have = note.keywords ?? [];
        return { ...note, keywords: [...have, ...words.filter(w => !have.some(k => tagKey(k) === tagKey(w)))] };
      });
      await done(`${ids.length}개에 키워드를 붙였습니다.`);
    };
    input.onkeydown = event => { if (event.key === 'Enter') add(); };
    const dialog = sheet(`${ids.length}개에 키워드를 붙입니다.`, input, h('div', { className: 'row' }, button('붙이기', add, 'primary grow')));
  });
  const move = act(async ids => {
    const choices = moveChoices(ids);
    if (!choices) return toast('종류가 같은 노트끼리만 한 번에 옮길 수 있어요.');
    const pick = (folder, label) => button(label, async () => {
      dialog.close();
      await moveNotes(ids, folder);
      await done(`${ids.length}개를 옮겼습니다.`);
    }, 'grow');
    const create = button('+ 새 폴더', async () => {
      dialog.close();
      const id = await createFolder(choices.kind, choices.folders);
      if (!id) return;
      await moveNotes(ids, id);
      await done(`새 폴더로 ${ids.length}개를 옮겼습니다.`);
    }, 'grow primary');
    const dialog = sheet(`${ids.length}개를 옮길 폴더를 고릅니다.`, h('div', { className: 'row' },
      create, pick('', '폴더 밖으로'), ...(choices.auto ? [pick(undefined, '자동으로')] : []),
      ...choices.folders.map(f => pick(f.id, f.title || '이름 없음'))));
  });
  const trash = act(async ids => {
    if (!await ask(`노트 ${ids.length}개를 휴지통으로 옮길까요? ${TRASH_DAYS}일 뒤 완전히 지워집니다.${syncNote()}`, { ok: '옮기기', danger: true })) return;
    await trashNotes(ids);
    await done(`${ids.length}개를 휴지통으로 옮겼습니다.`);
  });
  // The same frame as the other screens: a title bar on top, the actions in the bar at the bottom.
  const title = h('h1', {});
  const actions = [button('종류 변경', kind, 'grow'), button('폴더', move, 'grow'), button('키워드', keyword, 'grow'), button('삭제', trash, 'grow remove')];
  const all = button('전체 선택', () => {
    const notes = shown();
    const every = notes.every(n => noteChosen.has(n.id));
    for (const note of notes) if (every) noteChosen.delete(note.id); else noteChosen.add(note.id);
    redraw();
  }, 'plain pickstart');
  return {
    top: h('header', { className: 'choosetop' }, title),
    // The screen puts these two in the tab row and the list heading.
    cancel: button('취소', () => { noteChosen = null; render(); }, 'plain choosecancel'),
    all,
    bottom: h('div', { className: 'bottombar choosebar' }, h('div', { className: 'chooseactions' }, ...actions)),
    update() {
      title.textContent = noteChosen.size ? `${noteChosen.size}개 선택` : '노트 선택';
      all.textContent = shown().length && shown().every(n => noteChosen.has(n.id)) ? '전체 해제' : '전체 선택';
      for (const action of actions) action.disabled = !noteChosen.size;
    },
  };
}

// The same row as in the list, with a check mark in front.
function chooseRow(note, redraw) {
  const row = noteRow(note);
  const link = row.querySelector('a');
  const on = noteChosen.has(note.id);
  row.classList.add('choosing');
  link.removeAttribute('href');
  link.setAttribute('role', 'checkbox');
  link.setAttribute('aria-checked', on);
  link.tabIndex = 0;
  link.onclick = () => { if (noteChosen.has(note.id)) noteChosen.delete(note.id); else noteChosen.add(note.id); redraw(); };
  link.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); link.onclick(); } };
  return row;
}

// Deleted notes, kept for a while.
async function trashScreen() {
  const notes = (await storedNotes()).filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted);
  const rows = notes.map(note => h('li', { className: 'note trashrow' },
    h('strong', { textContent: noteName(note) }),
    h('small', { textContent: `${note.kind} · ${new Date(note.deleted).toLocaleDateString('ko')} 삭제` }),
    h('div', { className: 'row' },
      button('복원', async () => {
        await changeNotes([note.id], ({ deleted, ...rest }) => rest);
        await render();
        toast('복원했습니다.');
      }, 'plain'),
      button('완전히 삭제', async () => {
        if (!await ask(`"${noteName(note)}" 노트를 완전히 지울까요? 되돌릴 수 없습니다.${syncNote()}`, { ok: '삭제', danger: true })) return;
        await locked(() => removeNote(note.id));
        await render();
      }, 'plain remove'))));
  return [
    backLink(header('휴지통', '#/notes'), '#/notes'),
    notes.length ? h('ul', {}, ...rows) : h('p', { className: 'hint', textContent: '휴지통이 비어 있습니다.' }),
    h('p', { className: 'hint', textContent: `지운 노트는 ${TRASH_DAYS}일 뒤 완전히 사라집니다.` }),
  ];
}

// Removes what has been in the trash too long.
async function emptyOldTrash() {
  const limit = Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000;
  for (const note of await storedNotes()) if (note.deleted < limit) await locked(() => removeNote(note.id));
}

// The side menu of the B shelf, like the A shelf's: what is not needed while browsing.
// Asks for a folder name. Resolves the trimmed name, or null when cancelled.
function askFolderName(message, value = '') {
  return new Promise(resolve => {
    const input = h('input', { type: 'text', value, placeholder: '폴더 이름', ariaLabel: '폴더 이름' });
    const dialog = sheet(message, input, h('div', { className: 'row smallrow' },
      button('취소', () => dialog.close('')), button('저장', () => dialog.close('ok'), 'primary')));
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? input.value.trim() : null));
    input.focus();
  });
}

// Whether `name` can name a folder of this tab: not empty and not used by another folder there.
const folderNameOk = (name, kind, folders, own = '') => {
  if (!name) return false;
  if (folders.some(f => f.tab === kind && f.id !== own && f.title === name)) { toast('같은 이름의 폴더가 있어요.'); return false; }
  return true;
};

// Asks for a name and makes the folder in this tab. Resolves its id, or null when nothing was made.
async function createFolder(kind, folders) {
  const name = await askFolderName(`${kind} 탭에 새 폴더를 만듭니다.`);
  if (!folderNameOk(name, kind, folders)) return null;
  const id = newId();
  await saveFolder(name, kind, id);
  return id;
}

// Picks notes of the tab to put into this folder.
function addToFolder(folder, notes) {
  if (!notes.length) return toast('담을 노트가 없어요.');
  const picked = new Set();
  const add = button('담기', async () => {
    dialog.close();
    await moveNotes([...picked], folder.id);
    await render();
    toast(`${picked.size}개를 담았습니다.`);
  }, 'primary');
  add.disabled = true;
  const rows = notes.map(note => {
    const row = button(noteName(note), () => {
      if (picked.has(note.id)) picked.delete(note.id); else picked.add(note.id);
      row.classList.toggle('current', picked.has(note.id));
      row.setAttribute('aria-pressed', picked.has(note.id));
      add.disabled = !picked.size;
    }, 'listrow');
    row.setAttribute('aria-pressed', false);
    return row;
  });
  const dialog = sheet(`'${folder.title}'에 담을 노트를 고릅니다.`, h('div', { className: 'addlist' }, ...rows),
    h('div', { className: 'row smallrow' }, button('취소', () => dialog.close()), add));
}

function openNotesMenu(hasCharacters, trashCount, kind, folders) {
  const dialog = h('dialog', { className: 'drawer' });
  const close = () => dialog.close();
  const closeButton = iconed(button('', close, 'plain iconbutton'), 'close', '메뉴 닫기');
  const item = (node, name, title) => { node.append(icon(name), title); return node; };
  dialog.append(h('div', {},
    h('header', {}, h('h1', { textContent: '메뉴' }), closeButton),
    hasCharacters ? item(link('', '#/map', 'button menuitem'), 'list', '관계도') : null,
    kind ? item(button('', async () => {
      close();
      if (await createFolder(kind, folders)) await render();
    }, 'menuitem'), 'plus', '새 폴더') : null,
    item(button('', () => { close(); noteInput.click(); }, 'menuitem'), 'restore', '노트 가져오기'),
    item(link('', '#/trash', 'button menuitem'), 'trash', trashCount ? `휴지통 ${trashCount}` : '휴지통')));
  showDialog(dialog);
}

let noteQuery = '';
let noteSearchOpen = false;
let openFolder = ''; // the folder shown in the open tab, '' for the tab's own list
let noteTags = new Set(); // keywords picked in the search, all of which a note must have

// Everything a note says, so that one search box finds it by title, text, plot block or linked name.
function noteText(note, names) {
  return [note.title, note.body, ...(note.keywords ?? []), ...Object.values(note.fields ?? {}),
    ...(note.parts ?? []).flatMap(part => [part.title, part.desc, ...part.blocks.flatMap(block => [block.title, block.body, ...block.links.map(id => names.get(id))])]),
    ...(note.factions ?? []).flatMap(f => [f.name, f.desc])]
    .filter(Boolean).map(plainStyle).join('\n').toLowerCase();
}

async function notesScreen() {
  await emptyOldTrash();
  const all = await allNotes();
  const folders = await allFolders();
  const trashCount = (await storedNotes()).filter(n => n.deleted).length;
  let shown = [];
  let choosing = null;
  const names = new Map(all.map(n => [n.id, n.title]));
  const kind = NOTE_KINDS.includes(settings.noteKind) ? settings.noteKind : '';
  const kindTabs = h('nav', { className: 'genres', ariaLabel: '종류' }, ...['', ...NOTE_KINDS].map(name => {
    const tab = button(name || '전체', () => { setSetting({ noteKind: name }); openFolder = ''; tabbed = true; render(); }, 'genre');
    tab.setAttribute('aria-pressed', name === kind);
    return tab;
  }));
  const create = iconed(link('', '#/note/new', 'button plain iconbutton'), 'plus', '새 노트');
  const find = iconed(button('', async () => {
    find.disabled = true; // no second tap while the search box fades out
    const boxes = () => [...document.querySelectorAll('.notesearch, .notekeys')];
    await Promise.all(boxes().map(vanish));
    noteSearchOpen = !noteSearchOpen;
    if (!noteSearchOpen) { noteQuery = ''; noteTags = new Set(); }
    await render();
    if (!still()) boxes().forEach(box => box.animate({ opacity: [0, 1] }, 200));
    document.querySelector('.notesearch')?.focus();
  }, 'plain iconbutton'), 'search', noteSearchOpen ? '검색 닫기' : '검색');
  find.setAttribute('aria-pressed', noteSearchOpen);
  const menu = iconed(button('', () => openNotesMenu(all.some(n => n.kind === '캐릭터'), trashCount, kind, folders), 'plain iconbutton'), 'menu', '메뉴');
  const list = h('div', {});
  const texts = new Map(); // each note's searchable text, put together once rather than on every letter
  const textOf = note => texts.get(note) ?? texts.set(note, noteText(note, names)).get(note);
  const hasTag = (note, tag) => (note.keywords ?? []).some(k => tagKey(k) === tagKey(tag));
  // Going into a folder brings its notes in from the right, going back from the left.
  const showFolder = id => {
    const from = id ? 28 : -28;
    openFolder = id;
    drawList();
    if (!still()) list.animate({ opacity: [0, 1], transform: [`translateX(${from}px)`, 'none'] }, { duration: 240, easing: 'cubic-bezier(.2,.7,.2,1)' });
  };
  const byRecent = (a, b) => Boolean(b.pinned) - Boolean(a.pinned) || b.updated - a.updated;
  const drawList = () => {
    const words = noteQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const searching = words.length > 0 || noteTags.size > 0;
    const notes = all.filter(n => (!kind || n.kind === kind) && words.every(w => textOf(n).includes(w)) && [...noteTags].every(t => hasTag(n, t)))
      .sort(byRecent);
    // One tab with no search shows folders first, then the loose notes; 전체 and search results stay flat.
    const groups = kind && !searching ? groupNotes(all, folders, kind) : null;
    if (groups && !groups.folders.some(f => f.id === openFolder)) openFolder = '';
    const folder = groups?.folders.find(f => f.id === openFolder);
    const rows = groups ? [...(folder ? folder.notes : groups.loose)].sort(byRecent) : notes;
    shown = rows;
    const folderRows = groups && !folder ? groups.folders.map(f => folderRow(f, () => showFolder(f.id))) : [];
    const tool = (name, label, onclick) => {
      const node = button('', onclick, 'plain headicon');
      node.append(icon(name));
      node.ariaLabel = node.title = label;
      return node;
    };
    // Choosing needs something to choose, so an empty list offers no select button.
    const pick = noteChosen ? choosing?.all ?? '' : rows.length ? tool('select', '선택', () => { noteChosen = new Set(); render(); }) : '';
    const addHere = folder && (() => addToFolder(folder, all.filter(n => n.kind === kind && !folder.notes.includes(n)).sort(byRecent)));
    const rename = async () => {
      const name = await askFolderName('폴더 이름을 바꿉니다.', folder.title);
      if (!folderNameOk(name, kind, folders, folder.id)) return;
      await saveFolder(name, kind, folder.id);
      await render();
    };
    const remove = async () => {
      if (!await ask(`'${folder.title}' 폴더를 지울까요? 안의 노트 ${rows.length}개는 지워지지 않아요.`, { ok: '지우기', danger: true })) return;
      await deleteFolder(folder.id);
      openFolder = '';
      await render();
    };
    const heading = folder
      ? h('h2', { className: 'headrow' }, tool('prev', '목록으로', () => showFolder('')), folder.title, h('em', { textContent: rows.length }),
        h('span', { className: 'spacer' }),
        ...(noteChosen ? [] : [tool('plus', '노트 담기', addHere), ...(folder.auto ? [] : [tool('edit', '이름 바꾸기', rename), tool('trash', '폴더 삭제', remove)])]),
        pick)
      : h('h2', { className: 'headrow' }, searching ? '검색 결과' : kind || '내 노트', h('em', { textContent: notes.length }),
        h('span', { className: 'spacer' }),
        ...(groups && !noteChosen ? [tool('newfolder', '새 폴더', async () => { if (await createFolder(kind, folders)) await render(); })] : []),
        pick);
    const hint = folder && !rows.length ? h('p', { className: 'emptyfolder', textContent: '빈 폴더에요' }) : null;
    list.replaceChildren(notes.length || folderRows.length
      ? h('section', {}, heading, h('ul', {}, ...folderRows, ...rows.map(noteChosen ? note => chooseRow(note, drawList) : noteRow)), hint)
      : searching
        ? h('div', { className: 'empty' }, h('p', {}, h('strong', { textContent: '찾는 노트가 없어요' })))
        : h('div', { className: 'empty' },
          h('img', { className: 'cat', src: 'cat.svg', alt: '' }),
          h('p', {}, h('strong', { textContent: kind ? `아직 ${kind} 노트가 없어요` : '아직 노트가 없어요' }),
            h('span', { textContent: '오른쪽 위 + 로 플롯, 세계관, 캐릭터를 적어 두세요.' }))));
    choosing?.update();
  };
  // Where chosen notes may go: the manual folders of their tab, and for 플롯 and 캐릭터 also the worlds.
  const moveChoices = ids => {
    const kinds = new Set(all.filter(n => ids.includes(n.id)).map(n => n.kind));
    if (kinds.size !== 1) return null;
    const [k] = kinds;
    const auto = k === '플롯' || k === '캐릭터';
    return { auto, kind: k, folders: [...folders.filter(f => f.tab === k), ...(auto ? all.filter(n => n.kind === '세계관') : [])] };
  };
  if (noteChosen) {
    choosing = chooseBar(() => shown, () => drawList(), moveChoices);
    kindTabs.append(choosing.cancel);
  }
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
    choosing ? choosing.top : shelfHeader('B', ...(all.length ? [find] : []), create, menu),
    all.length && noteSearchOpen ? search : null,
    all.length ? kindTabs : null,
    all.length && noteSearchOpen ? keyBox : null,
    list,
    choosing?.bottom,
  ];
}
