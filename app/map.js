// ---------- relationship map ----------

// The relationship map, in the style of a drama's character chart: characters in circles (a portrait if they
// have one), grouped inside dotted outlines with a name tab, joined by coloured lines that carry a word. Only
// characters with a relation appear. With two or more worlds each world gets its own box.
async function mapScreen() {
  const all = await allNotes();
  const byId = new Map(all.map(n => [n.id, n]));
  const chars = all.filter(n => n.kind === '캐릭터');
  const edges = new Map(); // one per pair and kind of relation
  for (const c of chars) for (const r of c.relations ?? []) {
    const other = byId.get(r.to);
    if (!other || other.kind !== '캐릭터') continue;
    const type = REL_TYPES[r.type] ? r.type : '기타';
    const [a, b] = [c.id, r.to].sort();
    const key = `${a}|${b}|${type}`;
    const edge = edges.get(key) ?? { a, b, type, headA: false, headB: false, labels: [] };
    const dir = r.dir ?? legacyDir(type);
    const [atOther, atOwner] = c.id === a ? ['headB', 'headA'] : ['headA', 'headB'];
    if (dir === 'to' || dir === 'both') edge[atOther] = true;
    if (dir === 'from' || dir === 'both') edge[atOwner] = true;
    if (r.label && !edge.labels.includes(r.label)) edge.labels.push(r.label);
    edges.set(key, edge);
  }
  const inMap = new Set([...edges.values()].flatMap(e => [e.a, e.b]));
  const worldOf = id => (byId.get(id).worlds ?? []).map(w => byId.get(w)).find(n => n?.kind === '세계관');
  // Looked up once: the layout below asks for a character's world hundreds of thousands of times.
  const worldKeys = new Map([...inMap].map(id => [id, worldOf(id)?.id ?? '']));
  const back = header('관계도', '#/notes');
  if (!inMap.size) {
    return [back, h('div', { className: 'empty' }, h('img', { className: 'cat', src: 'cat.svg', alt: '' }),
      h('p', {}, h('strong', { textContent: '아직 이어진 관계가 없어요' }),
        h('span', { textContent: '캐릭터 노트의 "관계"에서 다른 캐릭터와 이어 보세요.' })))];
  }
  const degree = new Map();
  for (const e of edges.values()) for (const id of [e.a, e.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const radius = () => 15;
  const subtitle = id => {
    const f = byId.get(id).fields ?? {};
    return [f.age, f.role].filter(x => x?.trim()).map(x => x.trim()).join(' / ');
  };

  // ---- Layout. Characters of one world gather inside a dotted circle; the others float outside the circles.
  // Each world is laid out on its own (best connected in the middle, the rest in rings), the worlds are set on the
  // canvas without touching, and then lines, repulsion and the circles settle everything together. No randomness.
  const keyOf = id => worldKeys.get(id);
  const near = new Map([...inMap].map(id => [id, new Set()]));
  for (const e of edges.values()) { near.get(e.a).add(e.b); near.get(e.b).add(e.a); }
  const byDegree = (a, b) => degree.get(b) - degree.get(a) || a.localeCompare(b);
  const clusters = new Map();
  for (const id of [...inMap].sort(byDegree)) {
    const key = keyOf(id);
    if (!clusters.has(key)) clusters.set(key, { key, world: key ? byId.get(key) : null, ids: [] });
    clusters.get(key).ids.push(id);
  }
  const list = [...clusters.values()].sort((a, b) => (b.key ? 1 : 0) - (a.key ? 1 : 0) || b.ids.length - a.ids.length);
  const ringLayout = ids => {
    const inside = new Set(ids), layers = [], seen = new Set();
    for (const start of ids) {
      if (seen.has(start)) continue;
      let ring = [start];
      seen.add(start);
      while (ring.length) {
        layers.push(ring);
        const next = [];
        for (const id of ring) for (const o of [...near.get(id)].filter(o => inside.has(o)).sort(byDegree)) if (!seen.has(o)) { seen.add(o); next.push(o); }
        ring = next;
      }
    }
    const radii = [0];
    for (let k = 1; k < layers.length; k++) radii.push(Math.max(radii[k - 1] + 104, layers[k].length * 104 / (2 * Math.PI)));
    const out = new Map();
    layers.forEach((ring, k) => ring.forEach((id, i) => {
      const angle = -Math.PI / 2 + k * 0.7 + (2 * Math.PI * i) / ring.length;
      out.set(id, [radii[k] * Math.cos(angle), radii[k] * Math.sin(angle)]);
    }));
    return out;
  };
  const crossCount = (a, b) => [...edges.values()].filter(e => (keyOf(e.a) === a.key && keyOf(e.b) === b.key) || (keyOf(e.a) === b.key && keyOf(e.b) === a.key)).length;
  const placed = [];
  for (const c of list) {
    c.local = ringLayout(c.ids);
    c.R = Math.max(66, ...[...c.local.values()].map(p => Math.hypot(...p))) + 62;
    if (!placed.length) { c.c = [0, 0]; placed.push(c); continue; }
    const linked = placed.filter(o => crossCount(c, o) > 0);
    const aim = (linked.length ? linked : placed).reduce((m, o) => [m[0] + o.c[0] / (linked.length || placed.length), m[1] + o.c[1] / (linked.length || placed.length)], [0, 0]);
    for (let r = 0; !c.c; r += 40) {
      const found = [];
      for (let a = 0; a < 360; a += 15) {
        const p = [aim[0] + r * Math.cos(a * Math.PI / 180), aim[1] + r * Math.sin(a * Math.PI / 180)];
        if (placed.every(o => Math.hypot(p[0] - o.c[0], p[1] - o.c[1]) >= o.R + c.R + 40)) found.push(p);
      }
      if (found.length) c.c = found.sort((p, q) => linked.reduce((m, o) => m + Math.hypot(p[0] - o.c[0], p[1] - o.c[1]), 0) - linked.reduce((m, o) => m + Math.hypot(q[0] - o.c[0], q[1] - o.c[1]), 0))[0];
    }
    placed.push(c);
  }
  const pos = new Map();
  for (const c of list) for (const [id, p] of c.local) pos.set(id, [c.c[0] + p[0], c.c[1] + p[1]]);
  const ids = [...inMap];
  const worldsOnly = list.filter(c => c.key);
  // The same position arrays as in `pos`, by index: the pair loops below run millions of times.
  const points = ids.map(id => pos.get(id));
  const circleOf = c => {
    const pts = c.ids.map(id => pos.get(id));
    const mid = [pts.reduce((m, p) => m + p[0], 0) / pts.length, pts.reduce((m, p) => m + p[1], 0) / pts.length];
    return { mid, R: Math.max(64, ...pts.map(p => Math.hypot(p[0] - mid[0], p[1] - mid[1]))) + 58 };
  };
  for (let step = 0; step < 360; step++) {
    const cool = Math.max(0.12, 1 - step / 360);
    const forces = ids.map(() => [0, 0]);
    const push = new Map(ids.map((id, i) => [id, forces[i]]));
    for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) {
      const a = points[i], b = points[k];
      let dx = a[0] - b[0], dy = a[1] - b[1];
      const d2 = Math.max(dx * dx + dy * dy, 36), d = Math.sqrt(d2), f = 13000 / d2;
      dx /= d; dy /= d;
      const to = forces[i], from = forces[k];
      to[0] += dx * f; to[1] += dy * f;
      from[0] -= dx * f; from[1] -= dy * f;
    }
    for (const e of edges.values()) {
      const [a, b] = [pos.get(e.a), pos.get(e.b)], same = keyOf(e.a) === keyOf(e.b);
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.max(Math.hypot(dx, dy), 1), f = same ? (d - 110) * 0.05 : (d - 260) * 0.006;
      push.get(e.a)[0] += dx / d * f; push.get(e.a)[1] += dy / d * f;
      push.get(e.b)[0] -= dx / d * f; push.get(e.b)[1] -= dy / d * f;
    }
    for (const c of list) {
      const mid = circleOf(c).mid;
      for (const id of c.ids) {
        const p = pos.get(id), f = push.get(id), pull = (c.key ? 0.035 : 0.006) + 0.003 * degree.get(id);
        f[0] += (mid[0] - p[0]) * pull; f[1] += (mid[1] - p[1]) * pull;
      }
    }
    for (const id of ids) {
      const p = pos.get(id), f = push.get(id);
      p[0] += Math.max(-14, Math.min(14, f[0])) * cool;
      p[1] += Math.max(-14, Math.min(14, f[1])) * cool;
    }
    // Circles never overlap each other, and a character of no world (or of another world) stays out of a circle.
    const rings = worldsOnly.map(c => ({ c, ...circleOf(c) }));
    for (let i = 0; i < rings.length; i++) for (let k = i + 1; k < rings.length; k++) {
      const [a, b] = [rings[i], rings[k]], dx = b.mid[0] - a.mid[0], dy = b.mid[1] - a.mid[1], d = Math.max(Math.hypot(dx, dy), 1), gap = (a.R + b.R + 36 - d) / 2;
      if (gap <= 0) continue;
      for (const id of a.c.ids) { const p = pos.get(id); p[0] -= dx / d * gap; p[1] -= dy / d * gap; }
      for (const id of b.c.ids) { const p = pos.get(id); p[0] += dx / d * gap; p[1] += dy / d * gap; }
    }
    for (const ring of rings) for (const id of ids) {
      if (keyOf(id) === ring.c.key) continue;
      const p = pos.get(id), dx = p[0] - ring.mid[0], dy = p[1] - ring.mid[1], d = Math.max(Math.hypot(dx, dy), 1), gap = ring.R + 52 - d;
      if (gap > 0) { p[0] += dx / d * gap; p[1] += dy / d * gap; }
    }
    // A circle with its name under it needs a box this big; characters never overlap.
    for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) {
      const a = points[i], b = points[k];
      const dx = a[0] - b[0], dy = a[1] - b[1], ox = 100 - Math.abs(dx), oy = 100 - Math.abs(dy);
      if (ox <= 0 || oy <= 0) continue;
      if (ox < oy) { const m = Math.sign(dx || 1) * ox / 2; a[0] += m; b[0] -= m; } else { const m = Math.sign(dy || 1) * oy / 2; a[1] += m; b[1] -= m; }
    }
  }
  const finalRings = worldsOnly.map(c => ({ c, ...circleOf(c) }));
  const PAD = 70;
  let [minX, minY, maxX, maxY] = [1e9, 1e9, -1e9, -1e9];
  for (const [, p] of pos) { minX = Math.min(minX, p[0] - 60); maxX = Math.max(maxX, p[0] + 60); minY = Math.min(minY, p[1] - 30); maxY = Math.max(maxY, p[1] + 62); }
  for (const r of finalRings) { minX = Math.min(minX, r.mid[0] - r.R); maxX = Math.max(maxX, r.mid[0] + r.R); minY = Math.min(minY, r.mid[1] - r.R - 14); maxY = Math.max(maxY, r.mid[1] + r.R); }
  const shift = [PAD - minX, PAD - minY];
  const spot = new Map([...pos].map(([id, p]) => [id, [p[0] + shift[0], p[1] + shift[1]]]));
  const W = maxX - minX + 2 * PAD, top = maxY - minY + 2 * PAD;
  const boxes = finalRings.map(({ c, mid, R }) => {
    const [cx, cy] = [mid[0] + shift[0], mid[1] + shift[1]];
    const label = `${c.world.title || '제목 없음'}  ${c.ids.length}`;
    const fs = Math.round(Math.min(30, Math.max(14, R * 0.085))); // a big world gets a bigger name, so it still reads zoomed out
    const tabWidth = 24 + [...label].length * fs * 0.8, tabHeight = fs * 1.9;
    return svgEl('g', {},
      svgEl('circle', { cx, cy, r: R, class: 'mapworld' }),
      svgEl('rect', { x: cx - tabWidth / 2, y: cy - R - tabHeight / 2, width: tabWidth, height: tabHeight, rx: tabHeight / 2, class: 'maptab' }),
      svgEl('text', { x: cx, y: cy - R + fs * 0.35, class: 'maptitle', style: `font-size:${fs}px` }, label));
  });

  // Lines: curved a little when two characters share more than one relation, with arrowheads by kind.
  const defs = svgEl('defs');
  for (const [type, style] of Object.entries(REL_TYPES)) {
    defs.append(svgEl('marker', { id: 'arrow-' + type, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' },
      svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: style.color })));
  }
  const pairCount = new Map();
  for (const e of edges.values()) pairCount.set(e.a + '|' + e.b, (pairCount.get(e.a + '|' + e.b) ?? 0) + 1);
  const pairSeen = new Map();
  // A line's word sits where it covers no name or circle and no other word, tried from the middle outwards.
  const taken = [...spot].map(([id, [x, y]]) => [x - 50, y - radius(id) - 2, x + 50, y + radius(id) + 36]);
  const wordSpot = (sx, sy, cx, cy, ex, ey, word) => {
    const w = [...word].length * 13 + 10;
    let first = null;
    for (const t of [0.5, 0.38, 0.62, 0.28, 0.72, 0.2, 0.8]) {
      const px = (1 - t) ** 2 * sx + 2 * (1 - t) * t * cx + t * t * ex, py = (1 - t) ** 2 * sy + 2 * (1 - t) * t * cy + t * t * ey - 4;
      const rect = [px - w / 2, py - 14, px + w / 2, py + 4];
      first ??= [px, py, rect];
      if (!taken.some(r => rect[0] < r[2] && rect[2] > r[0] && rect[1] < r[3] && rect[3] > r[1])) { taken.push(rect); return [px, py]; }
    }
    taken.push(first[2]);
    return [first[0], first[1]];
  };
  const manyEdges = edges.size > 10;
  const lineOf = new Map();
  const lines = [...edges.values()].map(e => {
    const style = REL_TYPES[e.type];
    const [x1, y1] = spot.get(e.a), [x2, y2] = spot.get(e.b);
    const d = Math.max(Math.hypot(x2 - x1, y2 - y1), 1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
    const r1 = radius(e.a) + 3, r2 = radius(e.b) + 3;
    const [sx, sy, ex, ey] = [x1 + ux * r1, y1 + uy * r1, x2 - ux * r2, y2 - uy * r2];
    const pair = e.a + '|' + e.b, k = pairSeen.get(pair) ?? 0, m = pairCount.get(pair);
    pairSeen.set(pair, k + 1);
    const bend = (k - (m - 1) / 2) * 34;
    const cx = (sx + ex) / 2 - uy * bend, cy = (sy + ey) / 2 + ux * bend;
    const attrs = { d: `M${sx},${sy} Q${cx},${cy} ${ex},${ey}`, class: 'mapedge', stroke: style.color, fill: 'none' };
    if (e.headB) attrs['marker-end'] = `url(#arrow-${e.type})`;
    if (e.headA) attrs['marker-start'] = `url(#arrow-${e.type})`;
    const word = e.labels.length ? e.labels.join(' / ') : e.type === '기타' ? '' : e.type;
    const [wx, wy] = word ? wordSpot(sx, sy, cx, cy, ex, ey, word) : [0, 0];
    Object.assign(e, { word: word || e.type, at: [wx || (sx + ex) / 2, wy || (sy + ey) / 2], color: style.color });
    // Words are not written on the lines: they would pile up. Pointing at a line (or tapping it) shows its word on top.
    const g = svgEl('g', { class: manyEdges ? 'mapedgebox quiet' : 'mapedgebox' }, svgEl('path', attrs), svgEl('path', { d: attrs.d, class: 'maphit' }));
    g.hit = g.lastChild;
    lineOf.set(e, g);
    return g;
  });

  const nodeOf = new Map();
  const nodes = [...spot].map(([id, [x, y]]) => {
    const note = byId.get(id), name = note.title || '?', r = radius(id), sub = subtitle(id);
    const g = svgEl('g', { class: 'mapnode', tabindex: 0, role: 'button', 'aria-label': name, style: `transform-origin:${x}px ${y}px` });
    if (note.image) {
      g.append(svgEl('clipPath', { id: 'clip-' + id }, svgEl('circle', { cx: x, cy: y, r })),
        svgEl('image', { href: note.image, x: x - r, y: y - r, width: r * 2, height: r * 2, 'clip-path': `url(#clip-${id})`, preserveAspectRatio: 'xMidYMid slice' }),
        svgEl('circle', { cx: x, cy: y, r, class: 'ring' }));
    } else {
      g.append(svgEl('circle', { cx: x, cy: y, r, class: 'ring plain' }), svgEl('text', { x, y: y + 4, class: 'mapname' }, [...name][0]));
    }
    g.append(svgEl('text', { x, y: y + r + 16, class: 'mapfull' }, [...name].slice(0, 9).join('')));
    if (sub) g.append(svgEl('text', { x, y: y + r + 31, class: 'mapsub' }, `(${[...sub].slice(0, 20).join('')})`));
    nodeOf.set(id, g);
    return g;
  });
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${top}`, class: 'relmap', role: 'group', 'aria-label': '캐릭터 관계도' }, defs, ...boxes, ...lines, ...nodes);

  // Legend: the kinds of relation in use, drawn the way they appear on the map.
  const usedTypes = Object.keys(REL_TYPES).filter(type => [...edges.values()].some(e => e.type === type));
  const legend = h('div', { className: 'maplegend' }, ...usedTypes.map(type => {
    const style = REL_TYPES[type];
    const sample = svgEl('svg', { viewBox: '0 0 30 12', width: 30, height: 12, 'aria-hidden': 'true' },
      svgEl('line', { x1: 2, y1: 6, x2: 28, y2: 6, stroke: style.color, 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return h('span', {}, sample, type);
  }));

  // The top layer holds the word of the line being pointed at, and the words of the picked character's lines.
  const tagRect = svgEl('rect', { rx: 5 }), tagText = svgEl('text', {});
  const tag = svgEl('g', { class: 'maptag', visibility: 'hidden' }, tagRect, tagText);
  const topLayer = svgEl('g', { class: 'maptop' }, tag);
  svg.append(topLayer);
  let tagTimer = 0;
  const hideTag = () => { clearTimeout(tagTimer); tag.setAttribute('visibility', 'hidden'); };
  const showTag = (edge, clientX, clientY) => {
    const point = svg.createSVGPoint();
    Object.assign(point, { x: clientX, y: clientY });
    const at = point.matrixTransform(svg.getScreenCTM().inverse());
    const unit = vb.w / (view.clientWidth || 1);
    tagText.textContent = edge.word === edge.type ? edge.type : `${edge.word} · ${edge.type}`;
    tagText.setAttribute('fill', edge.color);
    tagText.setAttribute('x', at.x);
    tagText.setAttribute('y', at.y - 14 * unit);
    tag.setAttribute('visibility', 'visible');
    const b = tagText.getBBox(), pad = 6 * unit;
    for (const [k, v] of Object.entries({ x: b.x - pad, y: b.y - pad / 2, width: b.width + 2 * pad, height: b.height + pad, stroke: edge.color })) tagRect.setAttribute(k, v);
  };

  // The map is a vector canvas shown through a window: wheel or pinch to zoom around the pointer, drag to move,
  // double tap to zoom in, and the buttons for a steady step. Tapping a character lights it and its relations.
  const card = h('div', { className: 'mapcard', hidden: true });
  const view = h('div', { className: 'mapview' }, svg, card);
  const box = { x: 0, y: 0, w: W, h: top }; // what is drawn
  const vb = { x: 0, y: 0, w: W, h: top };  // what the window shows
  let aspect = 1, fitW = W, tween = 0, dragged = false;
  const show = () => {
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    svg.classList.toggle('far', vb.w > fitW * 1.3); // zoomed out: drop the small print
    svg.style.setProperty('--u', (vb.w / (view.clientWidth || 1)).toFixed(4)); // one screen pixel in map units, so tags keep their size
  };
  const fitView = () => {
    const pad = 24, w = Math.max(box.w + 2 * pad, (box.h + 2 * pad) * aspect);
    fitW = w;
    return { x: box.w / 2 - w / 2, y: box.h / 2 - w / aspect / 2, w, h: w / aspect };
  };
  const zoomView = (factor, cx, cy) => { // cx, cy: a point of the window in 0..1 that stays where it is
    const w = Math.min(fitW * 3, Math.max(fitW / 9, vb.w / factor)), h = w / aspect;
    return { x: vb.x + cx * vb.w - cx * w, y: vb.y + cy * vb.h - cy * h, w, h };
  };
  const goTo = (target, ms = 280) => {
    cancelAnimationFrame(tween);
    const from = { ...vb }, start = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
    if (!ms) { Object.assign(vb, target); show(); return; } // no animation: jump straight there
    const step = now => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1, k = 1 - (1 - t) ** 3;
      for (const key of ['x', 'y', 'w', 'h']) vb[key] = from[key] + (target[key] - from[key]) * k;
      show();
      if (t < 1) tween = requestAnimationFrame(step);
    };
    tween = requestAnimationFrame(step);
  };
  const place01 = (clientX, clientY) => {
    const r = view.getBoundingClientRect();
    return [(clientX - r.left) / r.width, (clientY - r.top) / r.height];
  };
  let first = true;
  new ResizeObserver(() => {
    const r = view.getBoundingClientRect();
    if (!r.width || !r.height) return;
    aspect = r.width / r.height;
    if (first) { first = false; Object.assign(vb, fitView()); } else { fitView(); vb.h = vb.w / aspect; }
    show();
  }).observe(view);

  const pointers = new Map(); // pointerId -> { x, y, sx, sy }
  view.addEventListener('pointerdown', event => {
    if (event.button > 0) return;
    cancelAnimationFrame(tween);
    hideTag();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, sx: event.clientX, sy: event.clientY });
    dragged = false;
  });
  view.addEventListener('pointermove', event => {
    const p = pointers.get(event.pointerId);
    if (!p) return;
    const r = view.getBoundingClientRect();
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const before = Math.hypot(a.x - b.x, a.y - b.y), midBefore = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      p.x = event.clientX; p.y = event.clientY;
      const after = Math.hypot(a.x - b.x, a.y - b.y), mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      const [cx, cy] = place01(...mid);
      Object.assign(vb, zoomView(before ? after / before : 1, cx, cy));
      vb.x -= (mid[0] - midBefore[0]) / r.width * vb.w;
      vb.y -= (mid[1] - midBefore[1]) / r.height * vb.h;
      dragged = true;
      show();
      return;
    }
    if (!dragged && Math.hypot(event.clientX - p.sx, event.clientY - p.sy) < 6) return; // still a tap
    if (!dragged) { dragged = true; try { view.setPointerCapture(event.pointerId); } catch { /* not essential */ } }
    vb.x -= (event.clientX - p.x) / r.width * vb.w;
    vb.y -= (event.clientY - p.y) / r.height * vb.h;
    p.x = event.clientX; p.y = event.clientY;
    show();
  });
  const release = event => {
    pointers.delete(event.pointerId);
    if (!pointers.size) setTimeout(() => { dragged = false; }, 0); // the click that follows a drag must not pick a character
  };
  view.addEventListener('pointerup', release);
  view.addEventListener('pointercancel', release);
  view.addEventListener('wheel', event => {
    event.preventDefault();
    cancelAnimationFrame(tween);
    hideTag();
    const [cx, cy] = place01(event.clientX, event.clientY);
    Object.assign(vb, zoomView(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)), cx, cy));
    show();
  }, { passive: false });
  view.addEventListener('dblclick', event => {
    if (event.target.closest('.mapnode, .mapcard')) return;
    goTo(zoomView(1.9, ...place01(event.clientX, event.clientY)));
  });
  card.addEventListener('pointerdown', event => event.stopPropagation());

  let selected = null;
  const select = id => {
    selected = selected === id ? null : id;
    svg.classList.toggle('picked', selected !== null);
    const near = new Set([selected]);
    for (const [e, g] of lineOf) {
      const on = selected !== null && (e.a === selected || e.b === selected);
      g.classList.toggle('on', on);
      if (on) { near.add(e.a); near.add(e.b); }
    }
    for (const [nid, g] of nodeOf) { g.classList.toggle('on', near.has(nid)); g.classList.toggle('self', nid === selected); }
    card.hidden = selected === null;
    for (const old of topLayer.querySelectorAll('.seltag')) old.remove();
    hideTag();
    if (selected === null) return;
    for (const [e] of lineOf) if ((e.a === selected || e.b === selected) && e.word) topLayer.append(svgEl('text', { x: e.at[0], y: e.at[1], class: 'seltag', fill: e.color }, e.word));
    const me = byId.get(selected);
    const rels = [...edges.values()].filter(e => e.a === selected || e.b === selected)
      .map(e => `[${e.type}] ${byId.get(e.a === selected ? e.b : e.a).title || '제목 없음'}${e.labels.length ? ' · ' + e.labels.join(' / ') : ''}`);
    card.replaceChildren(h('strong', { textContent: me.title || '제목 없음' }), h('small', { textContent: [subtitle(selected), ...rels].filter(Boolean).join('\n') }),
      link('노트 열기 ›', '#/note/' + selected, 'button plain'));
  };
  for (const [edge, g] of lineOf) {
    g.hit.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && !dragged && !pointers.size) showTag(edge, event.clientX, event.clientY); });
    g.hit.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hideTag(); });
    g.hit.addEventListener('click', event => {
      if (dragged) return;
      showTag(edge, event.clientX, event.clientY);
      clearTimeout(tagTimer);
      tagTimer = setTimeout(hideTag, 2800); // a tap has no hover to end it
    });
  }
  for (const [id, g] of nodeOf) {
    g.addEventListener('click', () => { if (!dragged) select(id); });
    g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(id); } });
  }
  svg.addEventListener('click', event => { if (!dragged && selected && (event.target === svg || event.target.classList?.contains('mapworld'))) select(selected); });
  // The map fills the whole screen. Back, the counts, the zoom buttons and the legend float over it.
  const bar = h('div', { className: 'mapbar' },
    h('div', { className: 'maprow' },
      link('‹', '#/notes', 'button plain mapback'),
      h('strong', { textContent: '관계도' }),
      h('small', { textContent: `캐릭터 ${inMap.size}명 · 관계 ${edges.size}개` }),
      h('div', { className: 'mapzoom' }, button('−', () => goTo(zoomView(1 / 1.5, 0.5, 0.5)), 'plain mini'), button('+', () => goTo(zoomView(1.5, 0.5, 0.5)), 'plain mini'),
        button('맞춤', () => goTo(fitView()), 'plain mini'))),
    legend);
  return [h('div', { className: 'mapscreen' }, view, bar)];
}
