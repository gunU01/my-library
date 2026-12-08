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
  if (screen !== 'notes') noteChosen = null;
  if (!['notes', 'note', 'trash'].includes(screen)) { noteSearchOpen = false; noteQuery = ''; noteTags = new Set(); }
  const work = workId ? await getWork(workId) : null;
  const episode = work?.episodes.find(e => e.id === episodeId);

  let nodes;
  if (screen === 'new') nodes = await workForm();
  else if (screen === 'share') nodes = await shareScreen();
  else if (screen === 'search') nodes = await searchScreen();
  else if (screen === 'collect') nodes = await collectScreen();
  else if (screen === 'notes') nodes = await notesScreen();
  else if (screen === 'map') nodes = await mapScreen();
  else if (screen === 'trash') nodes = await trashScreen();
  else if (screen === 'note' && workId) nodes = workId === 'new' || episodeId === 'edit' ? await noteForm(workId) : await noteView(workId);
  else if (screen === 'rename' && work) nodes = await workForm(work);
  else if (screen === 'work' && work) nodes = workScreen(work);
  else if (screen === 'add' && work) nodes = episodeForm(work);
  else if (screen === 'edit' && episode) nodes = episodeForm(work, episode);
  else if (screen === 'read' && episode) nodes = readScreen(work, episode);
  else nodes = await libraryScreen();

  if (seq !== renderSeq) return;
  const reader = screen === 'read' && Boolean(episode);
  const paged = reader || (screen === 'note' && workId !== 'new' && episodeId !== 'edit');
  if (!paged) pager = null;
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
    if (paged && pager) { pager.start(openAt); openAt = null; }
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
