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
  const titleOf = id => noteName(all.find(n => n.id === id));
  // Saves first, then leaves for another screen.
  const saveAndGo = async hash => {
    if (!await persist()) return;
    if (!existing) history.replaceState(null, '', '#/note/' + noteId); // coming back opens this note, not a second new one
    go(hash);
  };
  const openNote = id => saveAndGo('#/note/' + id);
  const noteLinks = (label, notes) => notes.length ? [h('label', { className: 'field', textContent: label }),
    h('ul', { className: 'usedin' }, ...notes.map(n => h('li', {}, h('a', { href: '#/note/' + n.id, textContent: noteName(n) }))))] : [];
  const parentBox = h('div', {});
  const drawParent = () => {
    const options = all.filter(n => n.kind === '세계관' && n.id !== noteId && n.parent !== noteId);
    if (!trashed.has(parentId) && !options.some(n => n.id === parentId)) parentId = '';
    const select = h('select', { className: 'readselect', ariaLabel: '상위 세계관', onchange: () => { parentId = select.value; drawParent(); } },
      h('option', { value: '', textContent: '없음 (원작이거나 독립된 세계)' }), ...options.map(n => h('option', { value: n.id, textContent: noteName(n) })));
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
  const character = noteCharacter({ note, noteId, all, trashed, worldChoices, otherCharacters, titleOf, openNote, noteLinks, initial: () => title.value });
  const { worldIds, relations, basicSection, worldSection, relationSection, memoSection, portraitBox } = character;
  const factionPart = noteFactions({ note, values });
  const { list: factions, label: factionLabel, box: factionBox } = factionPart;
  const { parts, known, box: plotBox, commitOpen } = notePlot({ note, all, works, saveAndGo });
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
    if (kind === '세계관') { drawParent(); factionPart.draw(); }
    if (kind === '캐릭터') character.draw(); // after the title field exists: the portrait placeholder shows its first letter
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
        h('ul', { className: 'usedin' }, ...used.map(u => h('li', {}, h('a', { href: '#/note/' + u.plot.id, textContent: `${noteName(u.plot)} › ${u.part.title || '파트'} › ${u.block.title || '블록'}` }))))] : [])].filter(Boolean));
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
    if (!await ask(`"${noteName(existing)}" 노트를 휴지통으로 옮길까요? ${TRASH_DAYS}일 뒤 완전히 지워집니다.${syncNote()}`, { ok: '옮기기', danger: true })) return;
    finish();
    await trashNotes([existing.id]);
    location.replace('#/notes');
  }, 'plain remove') : null;
  const form = h('form', { id: 'noteform' }, kindChip, folderChip, h('div', { className: 'sheet noteedit' }, box));
  const save = h('button', { className: 'primary save', textContent: '저장' });
  save.setAttribute('form', 'noteform');
  // Saves the note as it stands. Also used before jumping to a manuscript, so nothing typed is lost.
  const build = () => {
    commitOpen(); // an open plot block holds its own text until it closes
    const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    const saved = { id: noteId, title: title.value.trim(), body: body.value, kind, updated: Date.now() };
    if (note?.source) saved.source = note.source;
    if (pinned) saved.pinned = true;
    if (folder !== undefined) saved.folder = folder;
    if (worldIds.size) saved.worlds = [...worldIds];
    const kept = relations.filter(r => trashed.has(r.to) || otherCharacters.some(n => n.id === r.to));
    if (kept.length) saved.relations = kept.map(r => ({ to: r.to, label: r.label.trim(), ...(r.type ? { type: r.type } : {}), dir: r.dir }));
    if (character.portrait && kind === '캐릭터') saved.image = character.portrait;
    if (kind === '세계관' && parentId) saved.parent = parentId;
    if (kind === '캐릭터' && character.originId) saved.origin = character.originId;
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
    const nameOf = id => noteName(all.find(n => n.id === id));
    const lines = [`${title.value.trim() || '제목 없음'} (${kind})`, ''];
    for (const [key, label] of NOTE_FORMS[kind].fields) if (values[key]?.trim()) lines.push(`[${label}]`, values[key].trim(), '');
    if (keywords.length) lines.push('[키워드]', tagLine(keywords), '');
    if (kind === '세계관' && parentId) lines.push('[상위 세계관]', titleOf(parentId), '');
    if (kind === '캐릭터' && character.originId) lines.push('[원작 인물]', titleOf(character.originId), '');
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
    const copyOf = { ...structuredClone(original), id: newId(), title: noteName(original) + ' (복사본)', updated: Date.now() };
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
