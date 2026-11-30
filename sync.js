// Keeps the library in step with a private GitHub repository: one JSON file per work.
// Every change is saved on the device first; this runs whenever there is a connection.
// Rule that matters most: written text is never silently thrown away.

(() => {
  const { isBackup } = typeof module !== 'undefined' ? require('./lib.js') : globalThis;

  const stable = value => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    : v);
  const same = (a, b) => stable(a) === stable(b);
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
        // The id of the copy depends on its content, so retrying never makes a second one.
        copy = { ...ours, id: `${id}-c${hash(stable(ours))}`, title: `${ours.title} (충돌 사본)` };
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
  const MARKER = 'library.json'; // says "this repository already holds the library"

  // local.read() -> works by id. local.apply(fn) must replace the library with fn(current) atomically.
  // state.load() / state.save() keep what both sides agreed on last time.
  async function syncOnce({ api, repo, local, state }) {
    const info = check(await api('GET', `/repos/${repo}`));
    // Never upload manuscripts to a repository other people can read.
    if (info.private !== true) throw new SyncError('public');
    const branch = info.default_branch;

    for (let attempt = 0; attempt < 3; attempt++) {
      const head = check(await api('GET', `/repos/${repo}/git/ref/heads/${branch}`)).object.sha;
      const treeSha = check(await api('GET', `/repos/${repo}/git/commits/${head}`)).tree.sha;
      const tree = check(await api('GET', `/repos/${repo}/git/trees/${treeSha}?recursive=1`));
      if (tree.truncated) throw new SyncError('server');
      const files = tree.tree.filter(f => f.type === 'blob' && PATH.test(f.path));

      let last = await state.load();
      if (last?.repo !== repo) last = { works: {}, shas: {} };
      // Without the marker the repository is new, wiped or replaced. Upload again instead of
      // reading its emptiness as "everything was deleted".
      const marked = tree.tree.some(f => f.path === MARKER);
      if (!marked) last = { works: {}, shas: {} };

      const theirs = {};
      const shas = {};
      for (const file of files) {
        const id = file.path.match(PATH)[1];
        shas[id] = file.sha;
        if (last.shas[id] === file.sha && last.works[id]) {
          theirs[id] = last.works[id];
          continue;
        }
        const blob = check(await api('GET', `/repos/${repo}/git/blobs/${file.sha}`));
        let work;
        try { work = JSON.parse(fromBase64(blob.content)); } catch { throw new SyncError('broken'); }
        // A damaged file must stop the sync; skipping it would look like a deletion.
        if (!isBackup({ app: 'my-library', works: [work] }) || work.id !== id) throw new SyncError('broken');
        theirs[id] = work;
      }

      const snapshot = await local.read();
      const merged = mergeLibrary(last.works, snapshot, theirs);
      const changed = [...new Set([...Object.keys(merged), ...Object.keys(theirs)])]
        .filter(id => !same(merged[id], theirs[id]));

      if (changed.length || !marked) {
        const entries = marked ? [] : [{ path: MARKER, mode: '100644', type: 'blob', content: '{"app":"my-library"}\n' }];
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
        const newTree = check(await api('POST', `/repos/${repo}/git/trees`, { base_tree: treeSha, tree: entries }));
        const commit = check(await api('POST', `/repos/${repo}/git/commits`, { message: 'Sync library', tree: newTree.sha, parents: [head] }));
        const moved = await api('PATCH', `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
        if (moved.status === 422 || moved.status === 409) continue; // another device pushed first
        check(moved);
      }

      // Anything written while the network was busy is merged again, not overwritten.
      await local.apply(current => mergeLibrary(snapshot, current, merged));
      await state.save({ repo, works: merged, shas });
      return {
        uploaded: changed.length,
        downloaded: [...new Set([...Object.keys(merged), ...Object.keys(snapshot)])].filter(id => !same(merged[id], snapshot[id])).length,
      };
    }
    throw new SyncError('busy');
  }

  const api = { same, mergeEpisodes, mergeLibrary, syncOnce, githubApi, SyncError };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Sync = api;
})();
