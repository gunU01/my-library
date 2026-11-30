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
      const body = episode.text.normalize('NFC');
      const at = body.toLowerCase().indexOf(needle);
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

// Restoring a backup only adds what is missing; it never overwrites what is on the phone.
function mergeWorks(current, incoming) {
  const byId = new Map(current.map(w => [w.id, w]));
  const changed = [];
  let added = 0;
  for (const work of incoming) {
    const mine = byId.get(work.id);
    if (!mine) {
      changed.push(work);
      added += work.episodes.length;
      continue;
    }
    const have = new Set(mine.episodes.map(e => e.id));
    const missing = work.episodes.filter(e => !have.has(e.id));
    if (missing.length) {
      changed.push({ ...mine, episodes: [...mine.episodes, ...missing] });
      added += missing.length;
    }
  }
  return { changed, added };
}

function isBackup(data) {
  const str = v => typeof v === 'string';
  return data?.app === 'my-library' && Array.isArray(data.works) && data.works.every(w =>
    str(w?.id) && str(w.title) && Array.isArray(w.episodes) &&
    (!w.cover || (str(w.cover) && w.cover.startsWith('data:image/'))) &&
    w.episodes.every(e => str(e?.id) && str(e.title) && str(e.text)));
}

if (typeof module !== 'undefined') module.exports = { splitEpisodes, decodeText, mergeWorks, isBackup, readAgo, parseTags, tagKey, searchLibrary };
