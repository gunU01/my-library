// ---------- reading ----------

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

// Swipes and taps on a paged text. `tap` gets -1, 0 or 1 for the left, middle or right.
function turnGestures(surface, controller, tap) {
  let down = null;
  let swiped = false;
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
    // A link keeps its tap; the end of a swipe over one must not open it.
    if (event.target.closest('a')) { if (swiped) event.preventDefault(); return; }
    if (swiped || getSelection().toString()) return;
    const box = surface.getBoundingClientRect();
    const third = Math.floor((event.clientX - box.left) / (box.width / 3));
    tap(third <= 0 ? -1 : third >= 2 ? 1 : 0);
  };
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

  const surface = h('div', { className: 'surface' }, view, number);
  turnGestures(surface, controller, tap);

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
