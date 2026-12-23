// ---------- works and episode editing ----------

// Asks whether a text with several episode titles is saved as separate episodes.
const askSplit = (lead, parts) => ask(`${lead}${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}`, { ok: '나눠서 저장', cancel: '한 회차로 저장' });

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
  // A genre this device does not know (its labels are not synced yet) must survive an edit.
  const genres = [...new Set([...GENRES, ...genresOf(work)])];
  const genreButtons = genres.map(name => button(name, () => {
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
  const platform = h('input', { type: 'text', id: 'platform', value: work?.platform ?? '', placeholder: '예: 연재처, 개인 메모' });
  let cover = work?.cover ?? '';
  const preview = h('div', {});
  const showCover = () => preview.replaceChildren(coverImage({ cover, title: title.value || '?' }));
  const picker = h('input', { type: 'file', id: 'cover', accept: 'image/*', hidden: true, onchange: async () => {
    if (!picker.files[0]) return;
    try { cover = await shrinkImage(picker.files[0]); showCover(); } catch { alert('이미지를 읽을 수 없습니다.'); }
  } });
  showCover();
  const readFields = () => ({ title: title.value.trim(), platform: platform.value.trim(), intro: intro.value.trim(), keywords: keywords.value.trim(), cover, ...genreFields(genres.filter(g => chosen.has(g))), author: author.value.trim() });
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
      ...(/Macintosh|MacIntel/.test(navigator.userAgent + navigator.platform) && navigator.maxTouchPoints < 2 && work.episodes.length
        ? [button('TODAY로 보내기', () => {
          const source = location.origin + location.pathname.replace(/index\.html$/, '');
          const target = todayHandoff(work, source);
          if (!target) return toast('이 작품을 보낼 수 없어요. 회차 수나 용량을 확인해 주세요.');
          location.href = target;
        }, 'plain')] : []),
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
  // What this edit started from. A reopened draft keeps its own starting point.
  const base = episode && (draft ? draft.base : Sync.episodeMark(episode));
  const keepDraft = () => store(draftKey, { title: title.value, text: text.value, base });
  const count = h('small', { className: 'count' });
  const showCount = () => { count.textContent = `${text.value.length.toLocaleString()}자`; };
  showCount();
  title.oninput = keepDraft;
  text.oninput = () => { showCount(); keepDraft(); };

  let savedId = episode?.id;

  async function save() {
    if (!text.value.trim()) { toast('본문이 비어 있습니다.'); return false; }
    const body = cleanText(text.value);
    let parts = null;
    if (!episode) {
      const found = splitEpisodes(text.value);
      if (found.length > 1 && await askSplit('회차 제목이 여러 개 보입니다. ', found)) parts = found;
    }
    let keptBoth = false;
    await locked(async () => {
      const fresh = await getWork(work.id) ?? { ...work };
      const name = title.value.trim() || episode?.title || `${fresh.episodes.length + 1}화`;
      if (episode) {
        const edited = { ...episode, title: name, text: body };
        const current = fresh.episodes.find(e => e.id === episode.id);
        if (Sync.changedSince(base, current, edited)) {
          // Another device changed this episode since this edit was started: keep both versions.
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
