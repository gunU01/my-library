// ---------- library screen, side menu and backup status ----------

// The side menu holds what is not needed while browsing: new work, backup, help.
async function openMenu(works) {
  const notes = await storedNotes();
  const dialog = h('dialog', { className: 'drawer' });
  const close = () => dialog.close();
  const closeButton = button('', close, 'plain iconbutton');
  closeButton.append(icon('close'));
  closeButton.ariaLabel = '메뉴 닫기';
  const create = link('', '#/new', 'button menuitem');
  create.append(icon('plus'), '새 작품');
  const sync = syncConfig() ? button('', () => syncNow(), 'menuitem') : null;
  sync?.append(icon('sync'), '지금 동기화');
  const leaveDevice = sync ? button('이 기기 연결 해제', () => { close(); disconnect(); }, 'menuitem') : null;
  leaveDevice?.prepend(icon('close'));
  dialog.append(h('div', {},
    h('header', {}, h('h1', { textContent: '메뉴' }), closeButton),
    create,
    ...(sync ? [sync, h('p', { className: 'hint sync-status', role: 'status' })] : []),
    backupSection(works, notes, close),
    h('details', {}, h('summary', { textContent: '메모 가져오기와 저장 안내' }),
      h('p', { className: 'hint', textContent: '삼성 노트·메모: 안드로이드에서 Chrome으로 이 앱을 설치했다면, 메모 앱의 "공유"에서 "내 서재"를 고르세요. 삼성 노트는 "텍스트 파일" 형식으로 공유합니다. 아이폰 메모는 본문을 복사해 붙여넣으세요.' }),
      h('p', { className: 'hint', textContent: '글은 이 휴대전화에 저장됩니다. GitHub 동기화를 연결하지 않았다면 앱이나 브라우저 데이터를 지울 때 함께 사라지니, 백업 파일을 다른 곳에도 보관하세요.' })),
    leaveDevice));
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
