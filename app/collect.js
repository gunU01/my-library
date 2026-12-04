// ---------- bulk collection (needs the crawler server on this computer) ----------

// The crawler server runs on this computer.
const CRAWLER_API_URL = (globalThis.CRAWLER_API_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '');

// The server reports "code: message". These codes get a plain explanation; null keeps the server's own message.
const COLLECT_ERRORS = {
  login_required: null,
  session_expired: null,
  defender_redirect: '사이트가 확인 화면으로 보냈습니다. 몇 번 시간을 두고 다시 확인했지만 계속되어 멈췄습니다. 잠시 뒤 다시 시작하세요.',
  captcha_required: null,
  selector_timeout: '회차 목록이나 본문을 찾지 못했습니다. 작품 페이지 주소가 맞는지 확인하세요. 사이트 구조가 바뀌었을 수도 있습니다.',
  empty_content: '회차 목록이나 본문이 비어 있습니다. 작품 페이지 주소가 맞는지 확인하세요.',
  access_denied: '사이트가 접근을 막았습니다. 로그인이 필요한 작품인지 확인하세요.',
  navigation_error: '페이지를 열지 못했습니다. 인터넷 연결을 확인하고 다시 시작하세요.',
  operation_timeout: '시간이 너무 오래 걸려 멈췄습니다. 다시 시작하면 이어받습니다.',
  http_error: '사이트가 오류 응답을 보냈습니다. 잠시 뒤 다시 시작하세요.',
};
// A block message ends with the moment it happened, which stays when the rest is replaced.
function explainError(text) {
  const at = / \(차단 시각 [\d: -]+\)$/.exec(text)?.[0] ?? '';
  const message = text.slice(0, text.length - at.length);
  const [, code, rest] = /^(\w+): ([\s\S]*)$/.exec(message) ?? [];
  return (Object.hasOwn(COLLECT_ERRORS, code) ? COLLECT_ERRORS[code] ?? rest : message) + at;
}

const COLLECT_REASONS = {
  finished: '목록의 회차를 모두 처리했습니다.',
  limit_reached: '정한 수만큼 수집했습니다.',
  interrupted: '중단했습니다. 시작을 누르면 이어받습니다.',
  blocked: '접근 제한이 감지되어 멈췄습니다.',
  session_expired: '저장된 로그인이 만료되어 멈췄습니다.',
  repeated_failures: '연속으로 실패해 멈췄습니다.',
  discovery_failed: '회차 목록을 찾지 못했습니다.',
  browser_error: '수집용 브라우저에서 오류가 났습니다.',
  error: '수집을 실행하지 못했습니다.',
};

async function collectorRequest(action, body) {
  let response;
  try {
    response = await fetch(`${CRAWLER_API_URL}/jobs/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000), cache: 'no-store', credentials: 'omit'
    });
  } catch {
    throw Object.assign(new Error('이 컴퓨터의 수집 서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.'), { offline: true });
  }
  const data = await response.json().catch(() => null);
  if (response.status === 404) throw new Error('수집 서버가 예전 버전입니다. 서버를 다시 시작하세요.');
  if (!response.ok || !data) throw new Error(data?.detail?.message ?? `HTTP ${response.status}`);
  return data;
}

// Everything is fetched first, then saved at once: a failed request never leaves half an import.
// A different work title on the page than in the library is probably the wrong target. The reader is
// asked through `confirm`; without it (the automatic import) the import stops with an error instead.
async function importCollected(url, workId, title, confirm = null) {
  const items = [];
  let after = 0, page, info = null;
  do {
    page = await collectorRequest('results', { url, after });
    items.push(...page.items);
    info = info ?? page.info ?? null; // the work's summary and keywords, once the collector has read them
    after = page.next;
  } while (page.more);
  if (!items.length) return { count: 0 };
  if (workId && info?.title) {
    const target = await getWork(workId);
    if (target && !titlesMatch(target.title, info.title)) {
      const message = `이 주소의 작품은 "${info.title}"인데 선택한 작품은 "${target.title}"입니다. 다른 작품의 회차가 섞일 수 있습니다.`;
      if (!confirm) throw new Error(message);
      if (!await confirm(message)) return { count: 0, declined: true };
    }
  }
  return locked(async () => {
    // A new work is named by the reader, or else by the title on the work's page.
    const name = plainTitle(title || info?.title || '');
    const known = workId ? null : collectedWork(await allWorks(), items);
    if (!workId && !known && !name) throw new Error('새 작품 이름을 입력하세요. 작품 페이지에서 제목을 가져오지 못했습니다.');
    const work = workId ? await getWork(workId)
      : known ?? { id: newId(), title: name, platform: '', intro: '', keywords: '', cover: '', genre: '', author: '', episodes: [] };
    if (!work) throw new Error('선택한 작품이 없습니다.');
    const episodes = newCollected(work.episodes, items, Date.now());
    const count = episodes.length - work.episodes.length;
    const patch = missingInfo(work, info, GENRES);
    // A re-sort alone changes nothing in the count, so the order is compared too.
    const reordered = episodes.some((e, i) => e !== work.episodes[i]);
    if (count || reordered || Object.keys(patch).length) await saveWork({ ...work, ...patch, episodes });
    return { count, reordered, workId: count || workId || known ? work.id : null, title: work.title };
  });
}

async function collectScreen() {
  const works = (await allWorks()).sort(byTitle);
  const form = load('collect', {});
  const remember = patch => store('collect', Object.assign(form, patch));
  const field = (id, props) => h('input', { type: 'text', id, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props });

  const url = field('collect-url', { inputMode: 'url', placeholder: '작품 페이지 주소 (https://...)', value: form.url ?? '' });
  const limit = field('collect-limit', { inputMode: 'numeric', value: form.limit ?? '3' });
  const name = field('collect-name', { placeholder: '새 작품 이름 (비우면 작품 페이지의 제목)', value: form.name ?? '' });
  const target = h('select', { id: 'collect-work' }, h('option', { value: '', textContent: '새 작품 만들기' }),
    ...works.map(w => h('option', { value: w.id, textContent: w.title })));
  target.value = works.some(w => w.id === form.workId) ? form.workId : '';
  const nameRow = h('div', { hidden: target.value !== '' }, h('label', { htmlFor: 'collect-name', textContent: '새 작품 이름' }), name);
  const bar = h('progress', { max: 100, value: 0, hidden: true, ariaLabel: '수집 진행률' });
  const message = h('p', { className: 'hint', role: 'status' });
  const detail = h('p', { className: 'hint' });
  const note = h('p', { className: 'hint' });
  const auto = h('input', { type: 'checkbox', id: 'collect-auto', checked: Boolean(form.auto) });
  let timer = 0, blocked = 0, busy = false, latest = 0, sent = 0, total = 0, importing = false;

  const address = () => url.value.trim();
  const show = data => {
    blocked = data.blocked;
    const goal = Math.min(data.limit ?? (Number(limit.value) || data.discovered), data.discovered);
    const percent = goal ? Math.min(100, Math.round(data.completed * 100 / goal)) : 0;
    // While the episode list is being read again, the stored rows are only the old ones, so a percentage would mislead.
    const listing = data.active && !data.pending && !data.running && data.completed < (data.limit ?? Number(limit.value));
    bar.hidden = !listing && !data.discovered;
    if (listing) bar.removeAttribute('value'); // indeterminate
    else bar.value = percent;
    const state = listing ? '회차 목록을 확인하는 중입니다.'
      : data.active ? '수집하는 중입니다.' : COLLECT_REASONS[data.reason] ?? (data.discovered ? '실행 중이 아닙니다.' : '아직 수집한 내용이 없습니다.');
    message.textContent = data.discovered
      ? `${state} 발견 ${data.discovered} · 제한 ${data.limit ?? limit.value} · 완료 ${data.completed} · 대기 ${data.pending} · 실패 ${data.failed} · 차단 ${data.blocked}${listing ? '' : ` · ${percent}%`}`
      : state;
    detail.textContent = !data.active && data.last_error ? `마지막 오류: ${explainError(data.last_error)}` : '';
    start.disabled = data.active;
    stop.disabled = !data.active;
    unblock.hidden = data.active || !data.blocked;
    importNew(data);
  };
  // Saved in batches of ten and once more when the job ends, so a synced library is not written for every episode.
  const importNew = async data => {
    if (!auto.checked || importing || !(data.completed - sent >= 10 || (!data.active && data.completed !== sent))) return;
    const asked = address(), workId = target.value, title = name.value.trim();
    importing = true;
    try {
      const result = await importCollected(asked, workId, title);
      if (asked !== address()) return;
      sent = data.completed;
      if (!workId && result.workId) { // the new work now exists: keep adding to it
        if (![...target.options].some(o => o.value === result.workId)) target.append(h('option', { value: result.workId, textContent: result.title }));
        target.value = result.workId;
        nameRow.hidden = true;
        remember({ workId: result.workId });
      }
      total += result.count;
      note.textContent = total ? `자동으로 ${total}개 회차를 서재에 넣었습니다.` : '';
      navigator.storage?.persist?.();
    } catch (error) {
      stopAuto(error.message);
    } finally {
      importing = false;
    }
  };
  const stopAuto = reason => {
    auto.checked = false;
    remember({ auto: false });
    note.textContent = `자동 넣기를 껐습니다. ${reason}`;
  };
  const refresh = async () => {
    clearTimeout(timer);
    const turn = ++latest; // an answer that arrives after a newer request or a new address is dropped
    if (!address()) return;
    let again = false;
    try {
      const data = await collectorRequest('status', { url: address() });
      if (turn !== latest) return;
      show(data);
      again = data.active;
    } catch (error) {
      if (turn !== latest) return;
      again = Boolean(error.offline); // keep checking until the server is back
      message.textContent = error.message;
      detail.textContent = '';
      start.disabled = false;
    }
    if (again) timer = setTimeout(() => { if (message.isConnected) refresh(); }, 2000);
  };
  const guarded = task => async () => {
    if (busy) return;
    if (!address()) return toast('주소를 입력하세요.');
    busy = true;
    try { await task(); } catch (error) { alert(error.message); } finally { busy = false; }
  };
  const begin = async unblocking => {
    const count = Number(limit.value);
    if (!Number.isInteger(count) || count < 1 || count > 1000) return toast('수집 제한은 1~1000 사이의 숫자입니다.');
    await collectorRequest('start', { url: address(), limit: count, unblock: unblocking });
    await refresh();
  };

  const start = button('시작 / 이어받기', guarded(() => begin(false)), 'primary grow');
  const stop = button('중단', guarded(async () => { await collectorRequest('stop', { url: address() }); await refresh(); }), 'grow');
  stop.disabled = true;
  const unblock = button('차단 해제 후 이어받기', guarded(async () => {
    if (await ask(`차단된 작업이 ${blocked}개 있습니다. 이 사이트에서 수집을 계속해도 되는지 확인했나요?`, { ok: '확인했고 계속하기' })) await begin(true);
  }));
  unblock.hidden = true;
  const importButton = button('완료한 회차를 서재에 넣기', guarded(async () => {
    const workId = target.value;
    importButton.disabled = true;
    try {
      const result = await importCollected(address(), workId, name.value.trim(), message => ask(message + '\n\n그래도 넣을까요?', { ok: '그래도 넣기' }));
      if (result.declined) return toast('넣지 않았습니다.');
      if (!result.count && result.reordered) return toast('회차 순서를 맞췄습니다.');
      if (!result.count) return toast('새로 넣을 회차가 없습니다.');
      remember({ workId: result.workId });
      navigator.storage?.persist?.();
      toast(`${result.count}개 회차를 넣었습니다.`);
      go('#/work/' + result.workId);
    } finally {
      importButton.disabled = false;
    }
  }), 'grow');

  url.oninput = () => {
    clearTimeout(timer);
    // A different address is a different job: do not keep the previous work selected.
    remember({ url: address(), workId: '', name: '' });
    target.value = name.value = '';
    nameRow.hidden = false;
    message.textContent = detail.textContent = '';
    bar.hidden = unblock.hidden = true;
    sent = total = 0;
    note.textContent = '';
    start.disabled = false;
    stop.disabled = true;
    latest++;
    if (address().startsWith('https://')) timer = setTimeout(() => { if (message.isConnected) refresh(); }, 700);
  };
  auto.onchange = () => {
    remember({ auto: auto.checked });
    if (auto.checked) refresh();
  };
  limit.oninput = () => remember({ limit: limit.value.trim() });
  name.oninput = () => remember({ name: name.value });
  target.onchange = () => { remember({ workId: target.value }); nameRow.hidden = target.value !== ''; };
  if (address()) refresh();

  return [
    header('대량 수집 (PC)', '#/'),
    h('p', { className: 'hint', textContent: '이 컴퓨터에서 켠 수집 서버가 필요합니다. 휴대전화에서는 쓸 수 없습니다. 수집과 저장이 허락된 글에만 사용하세요.' }),
    h('label', { htmlFor: 'collect-url', textContent: '작품 페이지 주소' }), url,
    h('label', { htmlFor: 'collect-limit', textContent: '수집 제한 (최대 1000, 처음에는 3으로 시험하세요)' }), limit,
    h('div', { className: 'row' }, start, stop),
    bar, message, detail, unblock,
    h('label', { htmlFor: 'collect-work', textContent: '넣을 작품' }), target, nameRow,
    h('label', { className: 'check' }, auto, ' 완료되면 자동으로 서재에 넣기 (이 화면을 열어 둔 동안)'), note,
    h('div', { className: 'row' }, importButton),
    h('p', { className: 'hint', textContent: '이미 넣은 회차는 건너뛰고, 새 회차는 회차 순서에 맞춰 넣습니다.' }),
  ];
}
