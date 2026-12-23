// Keeps the library in step with a private GitHub repository: one JSON file per work.
// Every change is saved on the device first; this runs whenever there is a connection.
// Rule that matters most: written text is never silently thrown away.

(() => {
  const { isBackup, isSafeId } = typeof module !== 'undefined' ? require('./lib.js') : globalThis;

  const stable = value => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    : v);
  // Equal as far as the saved JSON goes: key order and properties without a value do not matter.
  // Compared in place, because writing a large library out as text made every sync slow.
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
    return Object.keys(a).every(k => same(a[k], b[k])) && Object.keys(b).every(k => a[k] !== undefined || b[k] === undefined);
  }
  const byId = list => new Map((list ?? []).map(item => [item.id, item]));

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  // Three-way choice. `base` is what both sides agreed on last time.
  // Returns undefined when the result is "deleted"; `both` handles real conflicts.
  function choose(base, mine, theirs, both) {
    if (same(mine, theirs)) return mine;
    if (same(mine, base)) return theirs;
    if (same(theirs, base)) return mine;
    if (mine === undefined) return theirs; // deleted here but edited there: keep the text
    if (theirs === undefined) return mine;
    return both(base, mine, theirs);
  }

  // The id of a copy depends on its content, so retrying never makes a second one.
  const conflictCopy = (id, ours) => ({ ...ours, id: `${id}-c${hash(stable(ours))}`, title: `${ours.title} (충돌 사본)` });

  function mergeEpisodes(base = [], mine, theirs) {
    const b = byId(base), m = byId(mine), t = byId(theirs);
    const ids = list => list.map(e => e.id);
    // Follow the other side's order unless only this side changed the order.
    const [first, second] = same(ids(theirs), ids(base)) ? [mine, theirs] : [theirs, mine];
    const order = [...new Set([...ids(first), ...ids(second)])];
    const result = [];
    for (const id of order) {
      let copy = null;
      const kept = choose(b.get(id), m.get(id), t.get(id), (_, ours, other) => {
        copy = conflictCopy(id, ours);
        return other;
      });
      if (kept) result.push(kept);
      if (copy && !m.has(copy.id) && !t.has(copy.id)) result.push(copy);
    }
    return result;
  }

  function mergeWork(base, mine, theirs) {
    const merged = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (key === 'episodes') continue;
      const value = choose(base?.[key], mine[key], theirs[key], (_, ours) => ours);
      if (value !== undefined) merged[key] = value;
    }
    merged.episodes = mergeEpisodes(base?.episodes, mine.episodes, theirs.episodes);
    return merged;
  }

  // Each argument is an object of works keyed by id.
  function mergeLibrary(base, mine, theirs) {
    const result = {};
    for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const work = choose(base[id], mine[id], theirs[id], mergeWork);
      if (work) result[id] = work;
    }
    return result;
  }

  // Where each work was last read: { workId: { last: episodeId, at: time } }. The later reading wins,
  // and a deleted work keeps no entry. It lives in its own small file so that turning to the next
  // episode never uploads a work with all its text.
  function mergeProgress(mine, theirs, works) {
    const valid = p => p && typeof p.last === 'string' && Number.isFinite(p.at);
    const result = {};
    for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (!works[id]) continue;
      const [a, b] = [mine[id], theirs[id]];
      const pick = valid(a) && valid(b) ? (b.at > a.at ? b : a) : valid(a) ? a : valid(b) ? b : null;
      if (pick) result[id] = { last: pick.last, at: pick.at };
    }
    return result;
  }

  // The B shelf: notes keyed by id. A note changed on both sides keeps the other side's text and
  // saves this side's text as a copy, the same rule as episodes.
  function mergeNotes(base, mine, theirs) {
    const result = {};
    for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
      let copy = null;
      const kept = choose(base[id], mine[id], theirs[id], (_, ours, other) => {
        copy = conflictCopy(id, ours);
        return other;
      });
      if (kept) result[id] = kept;
      if (copy && !mine[copy.id] && !theirs[copy.id]) result[copy.id] = copy;
    }
    return result;
  }

  // A short mark of an episode's title and text, kept with an unsaved draft to know what it was started from.
  const episodeMark = episode => hash(JSON.stringify([episode.title, episode.text]));
  // Whether saving `edited` over `current` would throw away a change made since the mark was taken.
  // Without a mark (a draft left by an older version) that cannot be ruled out.
  const changedSince = (mark, current, edited) => Boolean(current)
    && (current.title !== edited.title || current.text !== edited.text) && mark !== episodeMark(current);

  // ---------- GitHub ----------

  class SyncError extends Error {
    constructor(code) { super(code); this.code = code; }
  }

  function githubApi(token) {
    return async (method, path, body) => {
      let response;
      try {
        response = await fetch('https://api.github.com' + path, {
          method,
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
          body: body && JSON.stringify(body),
        });
      } catch {
        throw new SyncError('offline');
      }
      return { status: response.status, data: await response.json().catch(() => null) };
    };
  }

  function check({ status, data }) {
    if (status >= 200 && status < 300) return data;
    if (status === 401) throw new SyncError('token');
    if (status === 403 || status === 429) throw new SyncError(/rate limit/i.test(data?.message) ? 'limit' : 'permission');
    if (status === 404) throw new SyncError('missing');
    if (status === 409) throw new SyncError('emptyRepo');
    throw new SyncError('server');
  }

  const fromBase64 = text => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), c => c.charCodeAt(0)));

  // The same id git gives a file, so unchanged works are not downloaded again.
  async function blobSha(content) {
    const body = new TextEncoder().encode(content);
    const head = new TextEncoder().encode(`blob ${body.length}\0`);
    const all = new Uint8Array(head.length + body.length);
    all.set(head);
    all.set(body, head.length);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  const PATH = /^works\/([^/]+)\.json$/;
  const PROGRESS = 'progress.json';
  const NOTES = 'notes.json'; // every B-shelf note in one file
  const LABELS = 'labels.json'; // personal genres and keywords, only read here
  const MARKER = 'library.json'; // says "this repository already holds the library"

  // local.read() -> works by id. local.apply(fn) must replace the library with fn(current) atomically.
  // state.load() / state.save() keep what both sides agreed on last time.
  // progress (optional): read() -> reading positions by work id, apply(map) stores the newer ones.
  // labels (optional): missing() -> whether the device has no copy, apply(value) keeps the new one.
  async function syncOnce({ api, repo, local, state, progress, notes, labels }) {
    // With the branch known from the last sync, the tree is read while the repository is checked.
    const knownBranch = (await state.load())?.branch;
    const infoRequest = api('GET', `/repos/${repo}`);
    let early = knownBranch ? api('GET', `/repos/${repo}/git/trees/${encodeURIComponent(knownBranch)}?recursive=1`) : null;
    early?.catch(() => {});
    const info = check(await infoRequest);
    // Never upload manuscripts to a repository other people can read.
    if (info.private !== true) throw new SyncError('public');
    const branch = info.default_branch;

    let downloaded = 0; // counted when applied, because a retry reads the device again after that
    for (let attempt = 0; attempt < 3; attempt++) {
      let head = null; // not looked up while the tree came from the early read
      let treeSha;
      let tree = null;
      if (early && branch === knownBranch) {
        try { tree = check(await early); treeSha = tree.sha; } catch { tree = null; }
      }
      early = null;
      if (!tree) {
        head = check(await api('GET', `/repos/${repo}/git/ref/heads/${branch}`)).object.sha;
        treeSha = check(await api('GET', `/repos/${repo}/git/commits/${head}`)).tree.sha;
        tree = check(await api('GET', `/repos/${repo}/git/trees/${treeSha}?recursive=1`));
      }
      if (tree.truncated) throw new SyncError('server');
      const files = tree.tree.filter(f => f.type === 'blob' && PATH.test(f.path));

      const stored = await state.load();
      let last = stored;
      if (last?.repo !== repo) last = { works: {}, shas: {} };
      // Without the marker the repository is new, wiped or replaced. Upload again instead of
      // reading its emptiness as "everything was deleted".
      const marked = tree.tree.some(f => f.path === MARKER);
      if (!marked) last = { works: {}, shas: {} };

      const theirs = {};
      const shas = {};
      const fetchWork = async file => {
        const id = file.path.match(PATH)[1];
        if (last.shas[id] === file.sha && last.works[id]) return [id, file.sha, last.works[id]];
        const blob = check(await api('GET', `/repos/${repo}/git/blobs/${file.sha}`));
        let work;
        try { work = JSON.parse(fromBase64(blob.content)); } catch { throw new SyncError('broken'); }
        // A damaged file must stop the sync; skipping it would look like a deletion.
        if (!isBackup({ app: 'my-library', works: [work] }) || work.id !== id) throw new SyncError('broken');
        return [id, file.sha, work];
      };
      // The progress and notes files are read together with the first works, so the notes do not
      // wait for every work to arrive.
      const readRemoteProgress = async () => {
        const file = tree.tree.find(f => f.type === 'blob' && f.path === PROGRESS);
        if (!progress || !file) return { value: {}, sha: last.progressSha };
        if (last.progressSha === file.sha && last.progress) return { value: last.progress, sha: file.sha };
        const blob = check(await api('GET', `/repos/${repo}/git/blobs/${file.sha}`));
        // A damaged progress file only costs the saved positions, so it never stops the sync.
        try { return { value: JSON.parse(fromBase64(blob.content)).progress ?? {}, sha: file.sha }; } catch { return { value: {}, sha: file.sha }; }
      };
      // Notes live in one file. A damaged file stops the sync, because skipping it would look like a deletion.
      const readRemoteNotes = async () => {
        const file = tree.tree.find(f => f.type === 'blob' && f.path === NOTES);
        if (!notes || !file) return { value: {}, sha: last.notesSha };
        if (last.notesSha === file.sha && last.notes) return { value: last.notes, sha: file.sha };
        const blob = check(await api('GET', `/repos/${repo}/git/blobs/${file.sha}`));
        let value;
        try { value = JSON.parse(fromBase64(blob.content)).notes; } catch { throw new SyncError('broken'); }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyncError('broken');
        return { value, sha: file.sha };
      };
      const progressRead = readRemoteProgress();
      const notesRead = readRemoteNotes();
      progressRead.catch(() => {}); // a failure is raised where the result is awaited
      notesRead.catch(() => {});
      // A few downloads at a time: GitHub limits how many requests may run at once.
      for (let i = 0; i < files.length; i += 6) {
        for (const [id, sha, work] of await Promise.all(files.slice(i, i + 6).map(fetchWork))) {
          shas[id] = sha;
          theirs[id] = work;
        }
      }

      let labelsSha = last.labelsSha;
      const labelsFile = tree.tree.find(f => f.type === 'blob' && f.path === LABELS);
      if (labels && labelsFile && (labelsSha !== labelsFile.sha || labels.missing())) {
        // Labels are not writing, so a failure here only waits for the next sync.
        try {
          labels.apply(JSON.parse(fromBase64(check(await api('GET', `/repos/${repo}/git/blobs/${labelsFile.sha}`)).content)));
          labelsSha = labelsFile.sha;
          downloaded++;
        } catch { /* tried again next time */ }
      }

      const snapshot = await local.read();
      const merged = mergeLibrary(last.works, snapshot, theirs);
      const changed = [...new Set([...Object.keys(merged), ...Object.keys(theirs)])]
        .filter(id => !same(merged[id], theirs[id]));

      let { value: remoteProgress, sha: progressSha } = await progressRead;
      const myProgress = progress ? await progress.read() : {};
      const mergedProgress = progress ? mergeProgress(myProgress, remoteProgress, merged) : {};
      const progressChanged = Boolean(progress) && !same(mergedProgress, remoteProgress);
      const progressNewer = Object.keys(mergedProgress).filter(id => !same(mergedProgress[id], myProgress[id]));

      let { value: remoteNotes, sha: notesSha } = await notesRead;
      const noteSnapshot = notes ? await notes.read() : {};
      // Such an id would not come back from the repository and would then look deleted.
      if (![snapshot, noteSnapshot, remoteNotes].every(map => Object.keys(map).every(isSafeId))) throw new SyncError('badId');
      const mergedNotes = notes ? mergeNotes(last.notes ?? {}, noteSnapshot, remoteNotes) : {};
      const notesChanged = Boolean(notes) && !same(mergedNotes, remoteNotes);
      const notesNewer = Object.keys({ ...mergedNotes, ...noteSnapshot }).filter(id => !same(mergedNotes[id], noteSnapshot[id]));

      // What came from the repository is put on the device before the upload, so it shows while the
      // upload runs. A retry reads the device again, and the merge gives the same result.
      // Anything written while the network was busy is merged again, not overwritten.
      // With nothing new for this device, applying would only rewrite what is already there.
      downloaded += [...new Set([...Object.keys(merged), ...Object.keys(snapshot)])].filter(id => !same(merged[id], snapshot[id])).length + progressNewer.length + notesNewer.length;
      if (!same(merged, snapshot)) await local.apply(current => mergeLibrary(snapshot, current, merged));
      if (progress && progressNewer.length) await progress.apply(Object.fromEntries(progressNewer.map(id => [id, mergedProgress[id]])));
      if (notes && notesNewer.length) await notes.apply(current => mergeNotes(noteSnapshot, current, mergedNotes));

      if (changed.length || !marked || progressChanged || notesChanged) {
        const entries = marked ? [] : [{ path: MARKER, mode: '100644', type: 'blob', content: '{"app":"my-library"}\n' }];
        if (progressChanged) {
          const content = JSON.stringify({ app: 'my-library', progress: mergedProgress });
          entries.push({ path: PROGRESS, mode: '100644', type: 'blob', content });
          progressSha = await blobSha(content);
        }
        if (notesChanged) {
          const content = JSON.stringify({ app: 'my-library', notes: mergedNotes });
          entries.push({ path: NOTES, mode: '100644', type: 'blob', content });
          notesSha = await blobSha(content);
        }
        for (const id of changed) {
          const entry = { path: `works/${id}.json`, mode: '100644', type: 'blob' };
          if (merged[id]) {
            entry.content = JSON.stringify(merged[id]);
            shas[id] = await blobSha(entry.content);
          } else {
            entry.sha = null;
            delete shas[id];
          }
          entries.push(entry);
        }
        if (!head) {
          // The tree was read before the branch was looked up: write only on top of that same tree.
          head = check(await api('GET', `/repos/${repo}/git/ref/heads/${branch}`)).object.sha;
          if (check(await api('GET', `/repos/${repo}/git/commits/${head}`)).tree.sha !== treeSha) continue;
        }
        const newTree = check(await api('POST', `/repos/${repo}/git/trees`, { base_tree: treeSha, tree: entries }));
        const commit = check(await api('POST', `/repos/${repo}/git/commits`, { message: 'Sync library', tree: newTree.sha, parents: [head] }));
        const moved = await api('PATCH', `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
        if (moved.status === 422 || moved.status === 409) continue; // another device pushed first
        check(moved);
      }

      const agreed = { repo, branch, works: merged, shas, progress: progress ? mergedProgress : last.progress, progressSha, notes: notes ? mergedNotes : last.notes, notesSha, labelsSha };
      if (!same(agreed, stored)) await state.save(agreed);
      return {
        uploaded: changed.length,
        downloaded,
      };
    }
    throw new SyncError('busy');
  }

  const api = { same, episodeMark, changedSince, mergeEpisodes, mergeLibrary, mergeProgress, mergeNotes, syncOnce, githubApi, SyncError };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Sync = api;
})();
