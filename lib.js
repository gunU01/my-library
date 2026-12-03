// Pure helpers, shared by the app and the tests.

// "1화", "제 2 화. 제목", "[3화] 제목", "프롤로그". A space-separated title must not
// end like a sentence, so body lines such as "3장 남았다." are not treated as headings.
const HEADING = /^(?:#+\s*)?[\[【<]?\s*(?:(?:제\s*)?\d+\s*(?:화|회|장)|프롤로그|에필로그|외전(?:\s*\d+)?)\s*[\]】>]?(?:\s*$|\s*[.:\-–—|].*$|\s+.*[^.?!…"”'’\s]\s*$)/;

function splitEpisodes(text) {
  const episodes = [];
  let title = null;
  let body = [];
  const push = () => {
    const joined = body.join('\n').replace(/^\s*\n/, '').trimEnd();
    if (title !== null || joined) episodes.push({ title: title ?? '머리말', text: joined });
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim();
    if (t.length <= 50 && HEADING.test(t)) {
      push();
      title = t.replace(/^#+\s*/, '');
      body = [];
    } else {
      body.push(line);
    }
  }
  push();
  return episodes;
}

function readAgo(then, now) {
  if (now - then < 60 * 60 * 1000) return '방금 본';
  const day = t => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(then)) / 86400000);
  return days ? `${days}일 전 본` : '오늘 본';
}

const parseTags = text => (text ?? '').split(/[,#]/).map(t => t.trim()).filter(Boolean);
// Spacing and letter case should not decide whether two keywords are the same.
const tagKey = tag => tag.normalize('NFC').toLowerCase().replace(/\s+/g, '');

// An episode's text made ready for searching, kept as long as the episode object: redoing it for the
// whole library on every typed letter made search lag.
const prepared = new WeakMap();
function searchableText(episode) {
  let entry = prepared.get(episode);
  if (entry?.text !== episode.text) {
    const body = episode.text.normalize('NFC');
    prepared.set(episode, entry = { text: episode.text, body, lower: body.toLowerCase() });
  }
  return entry;
}

// A work must carry every selected keyword. Typed words match the work's own
// information, or the title and text of its episodes.
function searchLibrary(works, query, tags, limit = 50) {
  const needle = query.trim().normalize('NFC').toLowerCase();
  const has = value => (value ?? '').normalize('NFC').toLowerCase().includes(needle);
  const wanted = tags.map(tagKey);
  const tagged = works.filter(w => {
    const own = new Set(parseTags(w.keywords).map(tagKey));
    return wanted.every(t => own.has(t));
  });
  if (!needle) return { works: tagged, episodes: [], more: false };

  const found = tagged.filter(w => [w.title, w.author, w.intro, w.keywords, w.platform].some(has));
  const episodes = [];
  for (const work of tagged) {
    for (const episode of work.episodes) {
      const { body, lower } = searchableText(episode);
      const at = lower.indexOf(needle);
      if (at < 0 && !has(episode.title)) continue;
      if (episodes.length === limit) return { works: found, episodes, more: true };
      const from = Math.max(0, at - 20);
      const snippet = at < 0 ? '' : (from ? '…' : '') + body.slice(from, at + needle.length + 40).replace(/\s+/g, ' ').trim();
      episodes.push({ work, episode, snippet });
    }
  }
  return { works: found, episodes, more: false };
}

// Korean Notepad files are often CP949 or UTF-16 instead of UTF-8.
function decodeText(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('euc-kr').decode(b);
  }
}

// The file decides the order of the episodes it knows. Episodes that are only on the phone
// stay right after the episode they followed. Nothing is ever dropped.
function followFileOrder(mine, file) {
  const mineIds = new Set(mine.map(e => e.id));
  const have = new Map(mine.map(e => [e.id, e]));
  // With nothing in common there is no way to place the new ones: they go to the end.
  if (!file.some(e => mineIds.has(e.id))) return [...mine, ...file];
  const result = file.map(e => have.get(e.id) ?? e);
  const inFile = new Set(file.map(e => e.id));
  mine.forEach((episode, i) => {
    if (!inFile.has(episode.id)) result.splice(i ? result.indexOf(mine[i - 1]) + 1 : 0, 0, episode);
  });
  return result;
}

const revisionKey = (workId, episode) => JSON.stringify([workId, episode.id, episode.title, episode.text]);

// Restoring adds what is missing and follows the file's order. An episode whose title or text
// differs is listed in `revisions` and replaced only if it is passed back in `approved`.
// An approval counts only while the phone still has exactly the text the question was about.
function mergeWorks(current, incoming, approved = []) {
  const byId = new Map(current.map(w => [w.id, w]));
  const allowed = new Set(approved.map(r => revisionKey(r.workId, r.before) + revisionKey(r.workId, r.after)));
  const result = { changed: [], added: 0, reordered: 0, replaced: 0, revisions: [] };
  for (const work of incoming) {
    const mine = byId.get(work.id);
    if (!mine) {
      result.changed.push(work);
      result.added += work.episodes.length;
      continue;
    }
    const fromFile = new Map(work.episodes.map(e => [e.id, e]));
    const have = new Set(mine.episodes.map(e => e.id));
    const added = work.episodes.filter(e => !have.has(e.id)).length;
    let replaced = 0;
    const ordered = followFileOrder(mine.episodes, work.episodes);
    // Only the order of episodes that were already here counts as "reordered".
    const reordered = ordered.filter(e => have.has(e.id)).some((e, i) => e.id !== mine.episodes[i].id);
    const episodes = ordered.map(episode => {
      const theirs = have.has(episode.id) ? fromFile.get(episode.id) : undefined;
      if (!theirs || (theirs.title === episode.title && theirs.text === episode.text)) return episode;
      const revision = { workId: work.id, workTitle: mine.title, before: episode, after: theirs };
      result.revisions.push(revision);
      if (!allowed.has(revisionKey(work.id, episode) + revisionKey(work.id, theirs))) return episode;
      replaced++;
      return { ...episode, title: theirs.title, text: theirs.text };
    });
    if (added || reordered || replaced) result.changed.push({ ...mine, episodes });
    result.added += added;
    result.replaced += replaced;
    result.reordered += reordered ? 1 : 0;
  }
  return result;
}

function isBackup(data) {
  const str = v => typeof v === 'string';
  const notesOk = data?.notes === undefined || (Array.isArray(data.notes) && data.notes.every(n => str(n?.id) && str(n.title) && str(n.body)));
  return notesOk && data?.app === 'my-library' && Array.isArray(data.works) && data.works.every(w =>
    str(w?.id) && str(w.title) && Array.isArray(w.episodes) &&
    (!w.cover || (str(w.cover) && w.cover.startsWith('data:image/'))) &&
    w.episodes.every(e => str(e?.id) && str(e.title) && str(e.text)));
}

// A work can have several genres. `genres` holds them all; `genre` keeps the first for older
// versions of the app. If only `genre` was changed (by an older version), that change wins.
function genresOf(work) {
  const list = [...new Set((Array.isArray(work?.genres) ? work.genres : []).filter(Boolean))];
  if (list.length && list[0] === work.genre) return list;
  return work?.genre ? [work.genre] : [];
}
const genreFields = genres => ({ genre: genres[0] ?? '', genres: [...genres] });

// The summary, keywords and genres read from the work's page. Only what the reader left empty is
// filled, so anything chosen or written by hand is never replaced. Of the page's genres only the
// ones in `known` are used. The title is not here: only a new work takes it.
function missingInfo(work, info, known = []) {
  const patch = {};
  if (info?.intro && !work.intro?.trim()) patch.intro = info.intro;
  if (info?.keywords && !work.keywords?.trim()) patch.keywords = info.keywords;
  const genres = [...new Set((info?.genres ?? []).filter(g => known.includes(g)))];
  if (genres.length && !genresOf(work).length) Object.assign(patch, genreFields(genres));
  return patch;
}

// Episodes from the local collector get an id made from their source, so importing again, or
// importing on a second device and syncing, never adds the same episode twice. Existing ones
// keep their text because the reader may have edited them. Returns the whole new list: a missing
// episode goes next to its neighbors in listing order (`order`), not at the end, and collected
// episodes that an earlier import left out of order are put back. Episodes without a known order
// (typed by hand, or imported before the order was sent) keep their places.
function newCollected(episodes, items, added) {
  const result = [...episodes];
  const sorted = [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const have = new Set(result.map(e => e.id));
  const position = item => {
    const id = 'crawl-' + item.key;
    return have.has(id) ? result.findIndex(e => e.id === id) : -1;
  };
  sorted.forEach((item, i) => {
    const id = 'crawl-' + item.key;
    if (have.has(id)) return;
    let at = -1;
    for (let j = i - 1; at < 0 && j >= 0; j--) {
      const before = position(sorted[j]);
      if (before >= 0) at = before + 1;
    }
    for (let j = i + 1; at < 0 && j < sorted.length; j++) at = position(sorted[j]);
    result.splice(at < 0 ? result.length : at, 0, { id, added, title: item.title, text: item.text });
    have.add(id);
  });
  const orderOf = new Map(items.filter(item => item.order != null).map(item => ['crawl-' + item.key, item.order]));
  const slots = result.flatMap((e, i) => orderOf.has(e.id) ? [i] : []);
  const inOrder = slots.map(i => result[i]).sort((a, b) => orderOf.get(a.id) - orderOf.get(b.id));
  slots.forEach((slot, n) => { result[slot] = inOrder[n]; });
  return result;
}

// Whether the title read from the work's page is the library work's title. Spaces and case are
// ignored and one title may hold the other ("[원피스] 우리 친구지?" holds "우리 친구지?"). An unknown
// page title cannot disagree.
function titlesMatch(libraryTitle, pageTitle) {
  const plain = text => (text ?? '').toLowerCase().replace(/\s+/g, '');
  const a = plain(libraryTitle), b = plain(pageTitle);
  return !b || !a || a.includes(b) || b.includes(a);
}

// A title that starts with "[genre/sub-genre]" is saved without it: "[화산귀환] 호가명이 되었다" is "호가명이 되었다".
// A title that is nothing but the bracket is kept as it is.
function plainTitle(title) {
  const plain = (title ?? '').replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  return plain || (title ?? '').trim();
}

// Episodes put in the order of the first number in their titles ("30 화"). Episodes without a
// number keep their places, and equal numbers keep their order. Returns the same objects.
function sortedByNumber(episodes) {
  const numberOf = new Map(episodes.flatMap(e => { const n = /\d+/.exec(e.title); return n ? [[e, Number(n[0])]] : []; }));
  const slots = episodes.flatMap((e, i) => numberOf.has(e) ? [i] : []);
  const inOrder = slots.map(i => episodes[i]).sort((a, b) => numberOf.get(a) - numberOf.get(b));
  const result = [...episodes];
  slots.forEach((slot, n) => { result[slot] = inOrder[n]; });
  return result;
}

// What an import changed, kept so it can be taken back: the episode ids before it and the ones it added.
// A second import of the same work soon after joins the first, so one undo takes back an automatic import.
const IMPORT_JOIN_MS = 60 * 60 * 1000;
function importRecord(previous, work, before, added, at, created = false) {
  const join = previous && previous.workId === work.id && at - previous.at < IMPORT_JOIN_MS;
  return {
    workId: work.id, title: work.title, at,
    created: join ? previous.created : created,
    before: join ? previous.before : before,
    added: join ? [...new Set([...previous.added, ...added])] : added
  };
}

// The episodes without what the import added, in the order they had before it.
function undoneImport(episodes, record) {
  const gone = new Set(record.added);
  const rank = new Map(record.before.map((id, i) => [id, i]));
  const kept = episodes.filter(e => !gone.has(e.id));
  const slots = kept.flatMap((e, i) => rank.has(e.id) ? [i] : []);
  const inOrder = slots.map(i => kept[i]).sort((a, b) => rank.get(a.id) - rank.get(b.id));
  slots.forEach((slot, n) => { kept[slot] = inOrder[n]; });
  return kept;
}

// Page layout of the reader. The text flows in CSS columns; on a wide screen two columns make one
// spread, like an open book. Page numbers count single columns, the reader moves one spread at a time.
const SPREAD_MIN_WIDTH = 900;
const columnsPerView = (windowWidth, mode) => mode !== 'off' && windowWidth >= SPREAD_MIN_WIDTH ? 2 : 1;
const columnWidth = (viewWidth, gap, perView) => (viewWidth - gap * (perView - 1)) / perView;
const columnCount = (scrollWidth, width, gap) => Math.max(1, Math.round((scrollWidth + gap) / (width + gap)));
// Columns up to where the text ends, from the right edge of the last line.
const usedColumns = (extent, width, gap) => Math.max(1, Math.ceil(extent / (width + gap)));
const spreadCount = (columns, perView) => Math.ceil(columns / perView);
function pageLabel(spread, perView, columns) {
  const first = spread * perView + 1, last = Math.min(columns, first + perView - 1);
  return first === last ? `${first} / ${columns}` : `${first}-${last} / ${columns}`;
}

if (typeof module !== 'undefined') module.exports = { missingInfo, genresOf, genreFields, columnsPerView, columnWidth, columnCount, usedColumns, spreadCount, pageLabel, newCollected, titlesMatch, plainTitle, sortedByNumber, importRecord, undoneImport, splitEpisodes, decodeText, mergeWorks, isBackup, readAgo, parseTags, tagKey, searchLibrary };
