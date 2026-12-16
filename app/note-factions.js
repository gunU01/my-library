// ---------- note editing: a world's factions ----------

// `values` are the form's text fields: text from the old factions field is turned into cards and removed there.
function noteFactions({ note, values }) {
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
  return { list: factions, label: factionLabel, box: factionBox, draw: drawFactions };
}
