// ---------- note editing: a character ----------

// The parts of the form only a character has: portrait, worlds, original character and relations.
// `initial` gives the title as typed so far, for the empty portrait.
function noteCharacter({ note, noteId, all, trashed, worldChoices, otherCharacters, titleOf, openNote, noteLinks, initial }) {
  let originId = note?.origin ?? '';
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
      ? worldChoices.filter(n => !worldIds.has(n.id)).map(n => button('+ ' + noteName(n), () => { worldIds.add(n.id); drawCharacter(); }, 'choicebox'))
      : [h('p', { className: 'hint', textContent: '세계관 노트를 먼저 만들면 여기서 고를 수 있어요.' })]));
    const worldsOf = n => (n.worlds ?? []).map(w => all.find(x => x.id === w)?.title).filter(Boolean).join(', ');
    const originOptions = otherCharacters.filter(n => n.origin !== noteId);
    if (!trashed.has(originId) && !originOptions.some(n => n.id === originId)) originId = '';
    const originSelect = h('select', { className: 'readselect', ariaLabel: '원작 인물', onchange: () => { originId = originSelect.value; drawCharacter(); } },
      h('option', { value: '', textContent: '없음 (원작 인물이거나 새 인물)' }),
      ...originOptions.map(n => h('option', { value: n.id, textContent: noteName(n) + (worldsOf(n) ? ` · ${worldsOf(n)}` : '') })));
    originSelect.value = originId;
    const rows = relations.filter(r => person(r.to)).map(r => h('div', { className: 'relrow' },
      h('div', { className: 'relhead' },
        h('strong', { textContent: noteName(person(r.to)) }),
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
      ? otherCharacters.filter(n => !related.has(n.id)).map(n => button('+ ' + noteName(n), () => { relations.push({ to: n.id, label: '', dir: 'none' }); drawCharacter(); }, 'choicebox'))
      : [h('p', { className: 'hint', textContent: '다른 캐릭터 노트를 만들면 여기서 관계를 이을 수 있어요.' })]));
    portraitBox.replaceChildren(
      h('label', { className: 'field', textContent: '사진 (관계도에 나와요)' }),
      h('div', { className: 'portraitpick' },
        portrait ? h('img', { className: 'portrait', src: portrait, alt: '' }) : h('span', { className: 'portrait empty', textContent: [...(initial() || '?')][0] }),
        button('사진 고르기', () => portraitPick.click()), portrait ? button('빼기', () => { portrait = ''; portraitPick.value = ''; drawCharacter(); }, 'plain') : null, portraitPick));
    worldSection.content.replaceChildren(...[
      h('label', { className: 'field', textContent: '소속 세계관' }),
      h('div', { className: 'tags' }, ...[...worldIds].map(world).filter(Boolean).map(n => button(`${noteName(n)} ✕`, async event => { await leave(event.target); worldIds.delete(n.id); drawCharacter(); }, 'chip'))),
      worldPicker,
      h('label', { className: 'field', textContent: '원작 인물 (패러디 버전이라면)' }), originSelect,
      originId ? button(`원작 「${titleOf(originId)}」 열기 ›`, () => openNote(originId), 'plain') : null,
      ...noteLinks('이 인물의 패러디 버전', all.filter(n => n.kind === '캐릭터' && n.origin === noteId))].filter(Boolean));
    worldSection.summary.textContent = [...worldIds].map(world).filter(Boolean).map(n => noteName(n)).join(', ');
    relationSection.content.replaceChildren(
      h('p', { className: 'hint', textContent: '관계도의 선이 돼요. 종류는 선 색, 화살표는 따로 정해요.' }), ...rows, relPicker);
    relationSection.summary.textContent = rows.length ? `${rows.length}명` : '';
  };
  return {
    worldIds, relations, portraitBox, basicSection, worldSection, relationSection, memoSection, draw: drawCharacter,
    get portrait() { return portrait; },
    get originId() { return originId; },
  };
}
