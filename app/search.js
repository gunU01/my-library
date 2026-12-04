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
