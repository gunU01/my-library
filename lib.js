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

// Bold and color live inside the plain text as **bold** and [red]colored[/red]. Longer runs of
// asterisks (scene breaks) and unfinished marks stay as typed.
const MARKS = /(?<!\*)\*\*(?!\*)([\s\S]+?)(?<!\*)\*\*(?!\*)|\[(red|orange|green|blue)\]([\s\S]*?)\[\/\2\]/;

// The text as runs of { text, bold, color }.
function parseMarks(text, bold = false, color = '') {
  const found = MARKS.exec(text);
  if (!found) return text ? [{ text, bold, color }] : [];
  const [all, strong, name, colored] = found;
  return [...parseMarks(text.slice(0, found.index), bold, color),
    ...(name ? parseMarks(colored, bold, name) : parseMarks(strong, true, color)),
    ...parseMarks(text.slice(found.index + all.length), bold, color)];
}

// Neighbouring runs that agree on `key`.
const alike = (runs, key) => runs.reduce((groups, run) => {
  const last = groups[groups.length - 1];
  if (last && last[0][key] === run[key]) last.push(run); else groups.push([run]);
  return groups;
}, []);

function writeMarks(runs) {
  return alike(runs.filter(r => r.text), 'color').map(group => {
    const inner = alike(group, 'bold').map(same => {
      const text = same.map(r => r.text).join('');
      return same[0].bold ? `**${text}**` : text;
    }).join('');
    return group[0].color ? `[${group[0].color}]${inner}[/${group[0].color}]` : inner;
  }).join('');
}

// Applies 'bold', a color or 'none' to the characters from start to end. A style the whole
// selection already has is taken off.
function styleRuns(runs, start, end, style) {
  let at = 0;
  const pieces = runs.flatMap(run => {
    const from = at;
    at += run.text.length;
    const cuts = [0, start - from, end - from, run.text.length].map(n => Math.max(0, Math.min(run.text.length, n)));
    return [0, 1, 2].map(i => ({ ...run, text: run.text.slice(cuts[i], cuts[i + 1]), inside: i === 1 })).filter(p => p.text);
  });
  const chosen = pieces.filter(p => p.inside);
  const has = chosen.length > 0 && chosen.every(p => style === 'bold' ? p.bold : p.color === style);
  return pieces.map(({ inside, ...run }) => !inside ? run
    : style === 'none' ? { ...run, bold: false, color: '' }
    : style === 'bold' ? { ...run, bold: !has }
    : { ...run, color: has ? '' : style });
}

// Text as it is stored: Unix line ends and nothing blank after it.
const cleanText = text => text.replace(/\r\n?/g, '\n').trimEnd();

const plainStyle = text => parseMarks(text).map(r => r.text).join('');

const dropTxt = name => name.replace(/\.txt$/i, '');
const noteName = note => note?.title || '제목 없음';
const tagLine = keywords => keywords.map(k => '#' + k).join(' ');

// A memo app's text file name, without the date and time it adds when saving.
const noteTitle = name => dropTxt(name).replace(/_\d{6}_\d{6}(\s*\(\d+\))?$/, '').trim();

// What importing memo files does to the notes. A note is changed only while it still has the title
// and text it was imported with, so nothing written here is lost. `mark` is Sync.episodeMark.
function planImport(notes, files, mark) {
  const clean = files.map(f => ({ title: f.title, body: cleanText(f.body) }));
  const sameTitle = new Map();
  for (const { title } of clean) sameTitle.set(title, (sameTitle.get(title) ?? 0) + 1);
  const seen = new Set();
  const plan = { add: [], update: [], skipped: 0 };
  for (const { title, body } of clean) {
    const source = { title, mark: mark({ title, text: body }) };
    if (!body || seen.has(source.mark) || notes.some(n => n.source?.mark === source.mark || (n.title === title && n.body === body))) {
      plan.skipped++;
      continue;
    }
    seen.add(source.mark);
    const untouched = notes.filter(n => !n.deleted && n.source?.title === title && mark({ title: n.title, text: n.body }) === n.source.mark);
    if (sameTitle.get(title) === 1 && untouched.length === 1) plan.update.push({ ...untouched[0], body, source });
    else plan.add.push({ title, body, kind: '기타', source });
  }
  return plan;
}

// An id names a file in the repository and a key in merged objects, so these would lose data.
// A function declaration, not a const: sync.js reads it from globalThis.
function isSafeId(id) { return typeof id === 'string' && id !== '' && !id.includes('/') && id !== '__proto__'; }

function isBackup(data) {
  const str = v => typeof v === 'string';
  const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const opt = (v, test) => v === undefined || v === null || test(v);
  const list = test => v => Array.isArray(v) && v.every(test);
  const strings = list(str);
  const noteOk = n => isSafeId(n?.id) && str(n.title) && str(n.body) &&
    [n.kind, n.parent, n.origin, n.folder, n.tab].every(v => opt(v, str)) &&
    opt(n.image, v => v === '' || (str(v) && v.startsWith('data:image/'))) &&
    opt(n.fields, v => obj(v) && Object.values(v).every(str)) &&
    opt(n.keywords, strings) && opt(n.worlds, strings) && opt(n.relations, list(obj)) &&
    opt(n.parts, list(p => obj(p) && opt(p.blocks, list(b => obj(b) && opt(b.links, Array.isArray))))) &&
    opt(n.factions, list(f => obj(f) && opt(f.rels, Array.isArray)));
  const workOk = w => isSafeId(w?.id) && str(w.title) &&
    [w.author, w.intro, w.keywords, w.platform, w.genre].every(v => opt(v, str)) && opt(w.genres, strings) &&
    (!w.cover || (str(w.cover) && w.cover.startsWith('data:image/'))) &&
    Array.isArray(w.episodes) && w.episodes.every(e => isSafeId(e?.id) && str(e.title) && str(e.text));
  return data?.app === 'my-library' && (data.notes === undefined || list(noteOk)(data.notes)) && Array.isArray(data.works) && data.works.every(workOk);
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

// Sorts the episodes that have a rank among their own places; the others stay where they are.
function sortInPlace(episodes, has, compare) {
  const slots = episodes.flatMap((e, i) => has(e) ? [i] : []);
  const inOrder = slots.map(i => episodes[i]).sort(compare);
  const result = [...episodes];
  slots.forEach((slot, n) => { result[slot] = inOrder[n]; });
  return result;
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
  return sortInPlace(result, e => orderOf.has(e.id), (a, b) => orderOf.get(a.id) - orderOf.get(b.id));
}

// The library work that already holds one of these collected episodes. Importing "as a new work"
// from an address that was imported before adds to that work instead of making a second one.
function collectedWork(works, items) {
  const ids = new Set(items.map(item => 'crawl-' + item.key));
  return works.find(work => work.episodes.some(e => ids.has(e.id)));
}

// Whether the title read from the work's page is the library work's title. Spaces and case are
// ignored and one title may hold the other ("[분류] 작품 제목" holds "작품 제목"). An unknown
// page title cannot disagree.
function titlesMatch(libraryTitle, pageTitle) {
  const plain = text => (text ?? '').toLowerCase().replace(/\s+/g, '');
  const a = plain(libraryTitle), b = plain(pageTitle);
  return !b || !a || a.includes(b) || b.includes(a);
}

// A title that starts with "[genre/sub-genre]" is saved without it: "[장르/세부장르] 작품 제목" is "작품 제목".
// A title that is nothing but the bracket is kept as it is.
function plainTitle(title) {
  const plain = (title ?? '').replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  return plain || (title ?? '').trim();
}

// Episodes put in the order of the first number in their titles ("30 화"). Episodes without a
// number keep their places, and equal numbers keep their order. Returns the same objects.
function sortedByNumber(episodes) {
  const numberOf = new Map(episodes.flatMap(e => { const n = /\d+/.exec(e.title); return n ? [[e, Number(n[0])]] : []; }));
  return sortInPlace(episodes, e => numberOf.has(e), (a, b) => numberOf.get(a) - numberOf.get(b));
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

// Which way a screen change goes. A hash already on the trail is a step back (the in-app ‹ links add
// history entries, so the history direction alone would not tell). The two shelves are both roots.
const ROOTS = ['#/', '#/notes'];
function visit(trail, hash) {
  const from = trail[trail.length - 1];
  if (hash === from) return { trail, move: 'same' };
  if (ROOTS.includes(hash)) return { trail: [hash], move: !from || ROOTS.includes(from) ? 'side' : 'back' };
  const at = trail.indexOf(hash);
  if (at >= 0) return { trail: trail.slice(0, at + 1), move: 'back' };
  return { trail: [...trail, hash], move: 'forward' };
}

// ---------- Folders of the B shelf ----------

// The world a note belongs to: the first 세계관 in `worlds`, else the first 세계관 it is linked to.
function worldOf(note, byId) {
  const ids = [...(note.worlds ?? []), ...(note.relations ?? []).map(r => r.to)];
  return ids.map(id => byId.get(id)).find(n => n?.kind === '세계관') ?? null;
}

// Splits the notes of one tab into folders and loose notes. `all` is every note that is not in the
// trash, `folders` the folder records. A folder that is gone reads as loose; an automatic folder
// (the world of a 플롯 or 캐릭터) exists only while it has notes.
function groupNotes(all, folders, kind) {
  const byId = new Map(all.map(n => [n.id, n]));
  const manual = new Map(folders.filter(f => f.tab === kind).map(f => [f.id, { id: f.id, title: f.title, auto: false, notes: [] }]));
  const auto = new Map();
  const autoKind = kind === '플롯' || kind === '캐릭터';
  const world = id => {
    const found = byId.get(id);
    if (!autoKind || found?.kind !== '세계관') return null;
    if (!auto.has(id)) auto.set(id, { id, title: found.title, auto: true, notes: [] });
    return auto.get(id);
  };
  const loose = [];
  for (const note of all.filter(n => n.kind === kind)) {
    let folder = null;
    if (note.folder === undefined || note.folder === null) {
      const found = autoKind ? worldOf(note, byId) : null;
      folder = found ? world(found.id) : null;
    } else if (note.folder !== '') {
      folder = manual.get(note.folder) ?? world(note.folder);
    }
    (folder ? folder.notes : loose).push(note);
  }
  const byName = (a, b) => a.title.localeCompare(b.title, 'ko');
  return { folders: [...manual.values(), ...auto.values()].sort(byName), loose };
}

// Do not include any manuscript content, notes, draft, settings, or cover in the handoff.
function todayHandoff(work, source) {
  const safe = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  if (!safe(work.id) || !work.episodes.length || work.episodes.length > 999) return null;
  const episodes = work.episodes.map(({ id, title }) => ({
    id,
    title: title.trim().slice(0, 100),
    no: Number(/^(?:제\s*)?(\d{1,4})\s*(?:화|회)/u.exec(title.trim())?.[1]) || null
  }));
  if (!episodes.every(e => safe(e.id)) || new Set(episodes.map(e => e.id)).size !== episodes.length) return null;
  const title = work.title.trim().slice(0, 80);
  if (!title) return null;
  const metadata = { v: 1, source, id: work.id, title, episodes };
  const bytes = new TextEncoder().encode(JSON.stringify(metadata));
  if (bytes.length > 60_000) return null;
  const payload = btoa(Array.from(bytes, value => String.fromCharCode(value)).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return "today-serial://import/v1?data=" + payload;
}

if (typeof module !== 'undefined') module.exports = { todayHandoff, dropTxt, noteName, tagLine, cleanText, worldOf, groupNotes, visit, missingInfo, genresOf, genreFields, columnsPerView, columnWidth, columnCount, usedColumns, spreadCount, pageLabel, newCollected, collectedWork, titlesMatch, plainTitle, sortedByNumber, splitEpisodes, decodeText, mergeWorks, isBackup, isSafeId, parseMarks, writeMarks, styleRuns, plainStyle, noteTitle, planImport, readAgo, parseTags, tagKey, searchLibrary };
