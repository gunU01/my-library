// ---------- shared from other apps ----------

// The service worker puts text shared from Samsung Notes or a memo app here.
async function sharedItems() {
  if (!('caches' in window)) return [];
  const cache = await caches.open('shared-inbox');
  const keys = [...await cache.keys()].sort((a, b) => a.url.localeCompare(b.url));
  return Promise.all(keys.map(async key => ({ key, ...await (await cache.match(key)).json() })));
}
const removeShared = async key => (await caches.open('shared-inbox')).delete(key);

async function shareScreen() {
  const items = await sharedItems();
  const item = items[0];
  if (!item) return [header('공유받은 글', '#/'), h('p', { className: 'hint', textContent: '공유받은 글이 없습니다.' })];
  const works = (await allWorks()).sort(byTitle);

  const choose = work => async () => {
    const draftKey = `draft:${work.id}:new`;
    if (load(draftKey, null) && !await ask('이 작품에 작성 중인 새 회차가 있습니다. 공유받은 글로 바꿀까요?', { ok: '바꾸기' })) return;
    store(draftKey, { title: item.title, text: item.text });
    // Keep the shared copy unless the draft really was stored.
    if (load(draftKey, null)?.text !== item.text) return alert('글이 너무 커서 옮기지 못했습니다. TXT 파일로 저장한 뒤 "TXT 파일 추가"를 사용하세요.');
    await removeShared(item.key);
    go('#/add/' + work.id);
  };

  const saveAll = async () => {
    try {
      if (!await importNotes(items.map(i => ({ title: noteTitle(i.title), body: i.text })))) return;
      for (const i of items) await removeShared(i.key);
      go('#/notes');
    } catch (error) {
      alert('노트를 저장하지 못했습니다: ' + error.message);
    }
  };

  return [
    header('공유받은 글', '#/'),
    h('div', { className: 'row' }, button(`${items.length}개 모두 노트로 저장`, saveAll, 'primary grow')),
    items.length > 1 ? h('p', { className: 'hint', textContent: `${items.length}개 중 첫 번째 글입니다.` }) : null,
    h('p', { className: 'summary preview', textContent: [item.title, item.text.slice(0, 200)].filter(Boolean).join('\n') }),
    h('p', { className: 'hint', textContent: works.length ? '회차로 넣으려면 작품을 선택하세요. 확인하고 저장할 수 있습니다.' : '작품을 먼저 만드세요. 만든 뒤 내 서재 첫 화면에서 이 글을 다시 열 수 있습니다.' }),
    h('div', { className: 'row' }, ...works.map(w => button(w.title, choose(w), 'grow'))),
    h('div', { className: 'row' },
      link('+ 새 작품', '#/new'),
      button('이 글 버리기', async () => {
        if (!await ask('공유받은 글을 버릴까요? 원래 앱의 메모는 그대로 남습니다.', { ok: '버리기', danger: true })) return;
        await removeShared(item.key);
        await render();
      })),
  ];
}

// ---------- files ----------

txtInput.onchange = async () => {
  const files = [...txtInput.files].sort((a, b) => compareNames(a.name, b.name));
  txtInput.value = '';
  if (!files.length) return;
  try {
    const workId = txtInput.dataset.work;
    const added = [];
    for (const file of files) {
      const text = decodeText(await file.arrayBuffer());
      if (!text.trim()) continue;
      const name = file.name.replace(/\.txt$/i, '');
      let parts = splitEpisodes(text);
      if (!(parts.length > 1 && await ask(`${file.name}: ${parts.length}개 회차로 나눌까요?\n\n${parts.slice(0, 5).map(p => p.title).join('\n')}`, { ok: '나눠서 저장', cancel: '한 회차로 저장' }))) {
        parts = [{ title: name, text: text.replace(/\r\n?/g, '\n').trimEnd() }];
      }
      added.push(...parts.map(p => ({ id: newId(), added: Date.now(), ...p })));
    }
    await locked(async () => {
      const work = await getWork(workId);
      await saveWork({ ...work, episodes: [...work.episodes, ...added] });
    });
    await render();
    toast(`${added.length}개 회차를 추가했습니다.`);
  } catch (error) {
    alert('파일을 추가하지 못했습니다: ' + error.message);
  }
};

// Saves memo texts as notes after one confirmation. Resolves false when nothing was decided.
async function importNotes(files) {
  const plan = async () => planImport(await storedNotes(), files, Sync.episodeMark);
  const { add, update, skipped } = await plan();
  if (!add.length && !update.length) { toast('새로 가져올 노트가 없습니다.'); return true; }
  if (!await ask(`노트 ${add.length}개를 추가하고 ${update.length}개를 갱신합니다. ${skipped}개는 건너뜁니다.`, { ok: '가져오기' })) return false;
  const done = await locked(async () => {
    const now = await plan(); // sync may have changed the notes while the question was open
    const updated = Date.now();
    const notes = [...now.add.map(n => ({ id: newId(), ...n, updated })), ...now.update.map(n => ({ ...n, updated }))];
    await run('readwrite', s => { for (const note of notes) s.put(note); return s.count(); }, 'notes');
    return now;
  });
  libraryChanged();
  navigator.storage?.persist?.();
  toast(`노트 ${done.add.length}개 추가, ${done.update.length}개 갱신했습니다.`);
  return true;
}

noteInput.onchange = async () => {
  const picked = [...noteInput.files].sort((a, b) => compareNames(a.name, b.name));
  noteInput.value = '';
  if (!picked.length) return;
  try {
    const files = [];
    for (const file of picked) files.push({ title: noteTitle(file.name), body: decodeText(await file.arrayBuffer()) });
    if (await importNotes(files)) await render();
  } catch (error) {
    alert('노트를 가져오지 못했습니다: ' + error.message);
  }
};

async function exportBackup() {
  const works = await allWorks();
  const notes = await storedNotes();
  if (!works.length && !notes.length) return toast('백업할 내용이 없습니다.');
  const name = `my-library-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ app: 'my-library', works, notes })], name, { type: 'application/json' });
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  store('backup', { at: Date.now(), mark: backupMark(works, notes) });
  await render();
  toast('백업 파일을 내보냈습니다.');
}

backupInput.onchange = async () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* reported below */ }
  if (!isBackup(data)) return alert('이 앱의 백업 파일이 아니거나 파일이 손상되었습니다.');
  try {
    // Ask about revised episodes first; the lock is never held while waiting for an answer.
    const { revisions } = mergeWorks(await allWorks(), data.works);
    let approved = [];
    if (revisions.length) {
      const names = revisions.slice(0, 5).map(r => `${r.workTitle} · ${r.before.title}`).join('\n');
      const more = revisions.length > 5 ? `\n외 ${revisions.length - 5}개` : '';
      if (await ask(`파일과 내용이 다른 회차가 ${revisions.length}개 있어요.\n\n${names}${more}\n\n바꾸면 지금 글은 사라집니다. 휴대전화에서 고친 글이 있다면 그대로 두세요.`,
        { ok: '파일 내용으로 바꾸기', cancel: '지금 글 두기', danger: true })) approved = revisions;
    }
    const result = await locked(async () => {
      const merged = mergeWorks(await allWorks(), data.works, approved);
      for (const work of merged.changed) await saveWork(work);
      return merged;
    });
    // Notes of the B shelf: a note that exists here with other text stays, and the file's version is kept as a copy.
    let noteCount = 0;
    if (data.notes?.length) {
      await locked(async () => {
        const local = keyed(await storedNotes());
        const next = Sync.mergeNotes({}, keyed(data.notes), local);
        const changed = Object.keys(next).filter(id => !Sync.same(local[id], next[id]));
        noteCount = changed.length;
        await run('readwrite', s => { for (const id of changed) s.put(next[id]); return s.count(); }, 'notes');
      });
      if (noteCount) libraryChanged();
    }
    await render();
    const done = [
      noteCount && `${noteCount}개 노트 복원`,
      result.added && `${result.added}개 회차 추가`,
      result.replaced && `${result.replaced}개 회차 내용 변경`,
      result.reordered && '회차 순서 정리',
    ].filter(Boolean);
    toast(done.length ? `복원했습니다: ${done.join(', ')}` : result.changed.length ? '복원했습니다.' : '새로 복원할 내용이 없습니다.');
  } catch (error) {
    alert('백업을 복원하지 못했습니다: ' + error.message);
  }
};
