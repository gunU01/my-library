// ---------- note editing ----------

async function noteForm(id) {
  const existing = id === 'new' ? null : await getNote(id);
  if (id !== 'new' && (!existing || existing.deleted)) return notesScreen();
  // What was typed and not saved comes back, together with the note as it was when typing began.
  const draftKey = 'notedraft:' + id;
  const draft = load(draftKey, null);
  const base = draft ? draft.base : existing;
  const note = draft?.note ?? existing;
  let kind = note?.kind ?? (NOTE_KINDS.includes(settings.noteKind) ? settings.noteKind : NOTE_KINDS[0]);
  // Text typed under one kind stays while the kind is switched back and forth.
  const values = { ...note?.fields };
  const all = await allNotes();
  const folders = await allFolders();
  const trashed = new Set((await storedNotes()).filter(n => n.deleted).map(n => n.id));
  const works = (await allWorks()).sort(byTitle);
  const noteId = note?.id ?? newId();
  // Character extras: which worlds the character belongs to, and who they are related to (with a word for it).
  const worldChoices = all.filter(n => n.kind === '세계관' && n.id !== noteId);
  const otherCharacters = all.filter(n => n.kind === '캐릭터' && n.id !== noteId);
  let pinned = Boolean(note?.pinned);
  // A parody points at its source: a world at the original world, a character at the original character.
  let parentId = note?.parent ?? '';
  let originId = note?.origin ?? '';
  const titleOf = id => all.find(n => n.id === id)?.title || '제목 없음';
  // Saves first, then leaves for another screen.
  const saveAndGo = async hash => {
    if (!await persist()) return;
    if (!existing) history.replaceState(null, '', '#/note/' + noteId); // coming back opens this note, not a second new one
    go(hash);
  };
  const openNote = id => saveAndGo('#/note/' + id);
  const noteLinks = (label, notes) => notes.length ? [h('label', { className: 'field', textContent: label }),
    h('ul', { className: 'usedin' }, ...notes.map(n => h('li', {}, h('a', { href: '#/note/' + n.id, textContent: n.title || '제목 없음' }))))] : [];
  const parentBox = h('div', {});
  const drawParent = () => {
    const options = all.filter(n => n.kind === '세계관' && n.id !== noteId && n.parent !== noteId);
    if (!trashed.has(parentId) && !options.some(n => n.id === parentId)) parentId = '';
    const select = h('select', { className: 'readselect', ariaLabel: '상위 세계관', onchange: () => { parentId = select.value; drawParent(); } },
      h('option', { value: '', textContent: '없음 (원작이거나 독립된 세계)' }), ...options.map(n => h('option', { value: n.id, textContent: n.title || '제목 없음' })));
    select.value = parentId;
    parentBox.replaceChildren(h('label', { className: 'field', textContent: '상위 세계관 (패러디라면 원작)' }), select,
      ...(parentId ? [button(`원작 「${titleOf(parentId)}」 열기 ›`, () => openNote(parentId), 'plain')] : []),
      ...noteLinks('이 세계를 바탕으로 한 세계', all.filter(n => n.kind === '세계관' && n.parent === noteId)));
  };
  let keywords = [...(note?.keywords ?? [])];
  const keywordBox = h('div', { className: 'kw' });
  const keywordTitle = h('summary', {});
  const keywordFold = h('details', { className: 'keywordfold' }, keywordTitle, keywordBox);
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
    keywordTitle.textContent = keywords.length ? `키워드 ${keywords.length}` : '+ 키워드';
    keywordBox.replaceChildren(
      h('label', { className: 'field', textContent: '키워드' }),
      h('div', { className: 'tags' }, ...keywords.map(word => button(`#${word} ✕`, async event => { await leave(event.target); toggleKeyword(word); }, 'chip'))),
      own,
      rows.length ? keywordPick : '');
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
  const worldSection = section('세계관·원작');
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
    if (!trashed.has(originId) && !originOptions.some(n => n.id === originId)) originId = '';
    const originSelect = h('select', { className: 'readselect', ariaLabel: '원작 인물', onchange: () => { originId = originSelect.value; drawCharacter(); } },
      h('option', { value: '', textContent: '없음 (원작 인물이거나 새 인물)' }),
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
      h('label', { className: 'field', textContent: '원작 인물 (패러디 버전이라면)' }), originSelect,
      originId ? button(`원작 「${titleOf(originId)}」 열기 ›`, () => openNote(originId), 'plain') : null,
      ...noteLinks('이 인물의 패러디 버전', all.filter(n => n.kind === '캐릭터' && n.origin === noteId))].filter(Boolean));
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

  let openCommit = null;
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
    openCommit = commit;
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
      openCommit = null;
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
      h('span', { textContent: plainStyle(block.body).trim().split('\n')[0] }),
      block.links.map(known).filter(Boolean).length
        ? h('small', { textContent: block.links.map(known).filter(Boolean).map(n => n.title || '제목 없음').join(' · ') }) : null,
      works.some(w => w.id === block.read?.work) ? h('small', { className: 'readmark', textContent: '원고 · ' + works.find(w => w.id === block.read.work).title }) : null);
    const blocks = parts.reduce((sum, part) => sum + part.blocks.length, 0);
    const letters = parts.reduce((sum, part) => sum + part.blocks.reduce((n, block) => n + plainStyle(block.body).length, 0), 0);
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
    content = [...content, keywordFold];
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
  // Where the note sits: undefined follows the automatic rule, '' is loose, an id is a chosen folder.
  let folder = note?.folder;
  const folderChoices = () => {
    const auto = kind === '플롯' || kind === '캐릭터';
    return [{ id: '', title: '폴더 밖' }, ...(auto ? [{ id: undefined, title: '자동 (연결된 세계관)' }] : []),
      ...folders.filter(f => f.tab === kind), ...(auto ? worldChoices : [])];
  };
  let kindSheet = null;
  const kindButtons = NOTE_KINDS.map(name => button(name, () => {
    kind = name;
    if (!folderChoices().some(c => c.id === folder)) folder = undefined; // the chosen folder belongs to another tab
    mark(); draw(); kindSheet.close();
  }, 'choicebox'));
  let folderSheet = null;
  const folderChip = button('', () => {
    folderSheet = sheet('폴더', h('div', { className: 'genrepick' }, ...folderChoices().map(c => button(c.title || '이름 없음', () => {
      folder = c.id; mark(); folderSheet.close();
    }, 'choicebox'))));
  }, 'kindchip');
  const kindChip = button('', () => { kindSheet = sheet('노트 종류', h('div', { className: 'genrepick' }, ...kindButtons)); }, 'kindchip');
  const mark = () => {
    kindChip.textContent = kind + ' ▾';
    folderChip.textContent = '폴더: ' + (folderChoices().find(c => c.id === folder)?.title ?? (folder === undefined ? '폴더 밖' : '없음')) + ' ▾';
    kindButtons.forEach(b => b.setAttribute('aria-pressed', b.textContent === kind));
  };
  mark();
  draw();
  const remove = existing ? button('삭제', async () => {
    if (!await ask(`"${existing.title || '제목 없음'}" 노트를 휴지통으로 옮길까요? ${TRASH_DAYS}일 뒤 완전히 지워집니다.${syncNote()}`, { ok: '옮기기', danger: true })) return;
    finish();
    await trashNotes([existing.id]);
    location.replace('#/notes');
  }, 'plain remove') : null;
  const form = h('form', { id: 'noteform' }, kindChip, folderChip, h('div', { className: 'sheet noteedit' }, box));
  const save = h('button', { className: 'primary save', textContent: '저장' });
  save.setAttribute('form', 'noteform');
  // Saves the note as it stands. Also used before jumping to a manuscript, so nothing typed is lost.
  const build = () => {
    openCommit?.(); // an open plot block holds its own text until it closes
    const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    const saved = { id: noteId, title: title.value.trim(), body: body.value, kind, updated: Date.now() };
    if (note?.source) saved.source = note.source;
    if (pinned) saved.pinned = true;
    if (folder !== undefined) saved.folder = folder;
    if (worldIds.size) saved.worlds = [...worldIds];
    const kept = relations.filter(r => trashed.has(r.to) || otherCharacters.some(n => n.id === r.to));
    if (kept.length) saved.relations = kept.map(r => ({ to: r.to, label: r.label.trim(), ...(r.type ? { type: r.type } : {}), dir: r.dir }));
    if (portrait && kind === '캐릭터') saved.image = portrait;
    if (kind === '세계관' && parentId) saved.parent = parentId;
    if (kind === '캐릭터' && originId) saved.origin = originId;
    if (keywords.length) saved.keywords = keywords;
    if (Object.keys(fields).length) saved.fields = fields;
    if (parts.length) saved.parts = parts;
    // Kept under every kind, like plot parts: switching the kind must not throw the text away.
    const named = factions.filter(f => f.name.trim() || f.desc.trim());
    const alive = new Set(named.map(f => f.id));
    if (named.length) saved.factions = named.map(f => ({ id: f.id, name: f.name.trim(), desc: f.desc.trim(), rels: f.rels.filter(r => alive.has(r.to)).map(({ to, type }) => ({ to, type })) }));
    return saved;
  };
  const persist = async () => {
    const saved = build();
    if (!saved.title && !saved.body.trim() && !saved.fields && !saved.parts && !saved.factions) { toast('제목이나 내용을 적어주세요.'); return false; }
    let keptBoth = false;
    await locked(async () => {
      // Another device may have changed this note while it was open here: keep both versions.
      const current = base && await getNote(noteId);
      const content = n => ({ ...n, pinned: undefined, updated: undefined });
      keptBoth = Boolean(current) && !Sync.same(content(current), content(base)) && !Sync.same(content(current), content(saved));
      if (keptBoth) Object.assign(saved, { id: newId(), title: `${saved.title} (충돌 사본)` });
      await saveNote(saved);
    });
    if (keptBoth) alert('수정하는 동안 다른 기기에서도 이 노트가 바뀌었어요. 두 글을 모두 남겼습니다.');
    finish();
    navigator.storage?.persist?.();
    return saved.id;
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const savedId = await persist();
    if (!savedId) return;
    // Opened from the view screen: step back to it. Otherwise (a new note or a copy) show it in its place.
    if (trail[trail.length - 2] === '#/note/' + savedId) history.back();
    else location.replace('#/note/' + savedId);
  };

  // The note as plain text, for pasting elsewhere. It reflects what is on the screen, saved or not.
  const asText = () => {
    const nameOf = id => all.find(n => n.id === id)?.title || '제목 없음';
    const lines = [`${title.value.trim() || '제목 없음'} (${kind})`, ''];
    for (const [key, label] of NOTE_FORMS[kind].fields) if (values[key]?.trim()) lines.push(`[${label}]`, values[key].trim(), '');
    if (keywords.length) lines.push('[키워드]', keywords.map(k => '#' + k).join(' '), '');
    if (kind === '세계관' && parentId) lines.push('[상위 세계관]', titleOf(parentId), '');
    if (kind === '캐릭터' && originId) lines.push('[원작 인물]', titleOf(originId), '');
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
    return plainStyle(lines.join('\n')).trim();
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
    location.replace(`#/note/${copyOf.id}/edit`);
  }, 'plain');
  const pin = button(pinned ? '★ 고정됨' : '☆ 고정', async () => {
    pinned = !pinned;
    pin.textContent = pinned ? '★ 고정됨' : '☆ 고정';
    // Only the pin is saved here; text still being typed waits for 저장.
    await locked(async () => { const stored = await getNote(noteId); if (stored) await saveNote({ ...stored, pinned: pinned || undefined }); });
  }, 'plain');
  // The draft: written while the form is open, removed once the note is saved or thrown away.
  const asKept = () => { const { updated, ...rest } = build(); return JSON.stringify(rest); };
  let untouched = null;
  let timer = 0;
  let over = false;
  const keep = () => {
    if (over || !form.isConnected) return;
    if (!draft && asKept() === untouched) drop(draftKey);
    else store(draftKey, { note: build(), base });
  };
  function finish() {
    over = true;
    clearInterval(timer);
    removeEventListener('hashchange', keep);
    document.removeEventListener('visibilitychange', keep);
    drop(draftKey);
  }
  setTimeout(() => {
    untouched = asKept();
    let shown = false;
    timer = setInterval(() => {
      if (form.isConnected) { shown = true; keep(); } else if (shown) { clearInterval(timer); removeEventListener('hashchange', keep); document.removeEventListener('visibilitychange', keep); }
    }, 1000);
    addEventListener('hashchange', keep);
    document.addEventListener('visibilitychange', keep);
  });
  const restored = draft ? h('div', { className: 'row draftnote' }, h('p', { className: 'hint grow', textContent: '저장하지 않은 글을 불러왔어요.' }),
    button('버리기', async () => {
      if (!await ask('저장하지 않은 글을 버릴까요?', { ok: '버리기', danger: true })) return;
      finish();
      await render();
    }, 'plain')) : null;
  const more = existing ? button('⋯', () => {
    const tools = h('div', { className: 'notetools' }, pin, copy, duplicate, remove);
    const dialog = sheet('노트 도구', tools);
    tools.onclick = () => dialog.close();
  }, 'plain more') : null;
  if (more) more.ariaLabel = '노트 도구';
  return [backLink(header(existing ? '노트 수정' : '새 노트', '#/notes', ...[more, save].filter(Boolean)), existing ? '#/note/' + noteId : '#/notes'), restored, form];
}
