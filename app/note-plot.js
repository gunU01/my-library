// ---------- note editing: a plot ----------

function notePlot({ note, all, works, saveAndGo }) {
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
      chips.replaceChildren(...linked.map(n => button(`${n.kind} · ${noteName(n)} ✕`, async event => { await leave(event.target); links.delete(n.id); drawLinks(); }, 'chip')));
      const free = linkable.filter(n => !links.has(n.id));
      picker.replaceChildren(...(linkable.length ? free.map(n => button(`+ ${n.kind} · ${noteName(n)}`, () => { links.add(n.id); drawLinks(); }, 'choicebox'))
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
        ? h('small', { textContent: block.links.map(known).filter(Boolean).map(n => noteName(n)).join(' · ') }) : null,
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
  // An open block holds its own text until it closes; commitOpen writes it into the part now.
  return { parts, known, box: plotBox, commitOpen: () => openCommit?.() };
}
