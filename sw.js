importScripts('lib.js');

// Bump VERSION whenever any app file changes, so phones pick up the update.
const VERSION = 'my-library-v165';
const FILES = ['./', 'index.html', 'style.css', 'lib.js', 'keywords.js', 'sync.js', 'seal.js', 'sealed-key.js', 'app/core.js', 'app/collect.js', 'app/library.js', 'app/note-data.js', 'app/notes.js', 'app/rich.js', 'app/map.js', 'app/note-character.js', 'app/note-factions.js', 'app/note-plot.js', 'app/note-form.js', 'app/works.js', 'app/reader.js', 'app/search.js', 'app/files.js', 'app/lock.js', 'app/router.js', 'app/sync-ui.js', 'app/main.js', 'manifest.webmanifest', 'cat.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'fonts/Pretendard-Regular.woff2', 'fonts/nanum-gothic-korean-400-normal.woff2', 'fonts/nanum-gothic-latin-400-normal.woff2', 'fonts/NanumSquareNeoTTF-bRg.woff2'];

// Fonts are large and do not change under the same name, so an update copies them from the previous
// version's cache instead of downloading them again. A changed font needs a new file name.
async function install() {
  const cache = await caches.open(VERSION);
  const wanted = [];
  // Only this app's earlier caches: other pages on the same origin keep caches too.
  const earlier = (await caches.keys()).filter(k => k.startsWith('my-library-'));
  for (const file of FILES) {
    let kept;
    if (file.startsWith('fonts/')) for (const cacheName of earlier) kept ||= await caches.match(file, { cacheName });
    if (kept) await cache.put(file, kept);
    else wanted.push(new Request(file, { cache: 'reload' }));
  }
  await cache.addAll(wanted);
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(install()));

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('my-library-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Text shared from another app waits in its own cache until the reader files it into a work.
async function receiveShare(request) {
  const form = await request.formData();
  const items = [];
  for (const file of form.getAll('files')) {
    items.push({ title: file.name.replace(/\.txt$/i, ''), text: decodeText(await file.arrayBuffer()) });
  }
  if (!items.length) items.push({ title: form.get('title') || '', text: form.get('text') || '' });
  const inbox = await caches.open('shared-inbox');
  const stamp = Date.now();
  await Promise.all(items.filter(i => i.text.trim()).map((item, n) =>
    inbox.put(`shared/${stamp}-${String(n).padStart(3, '0')}`, new Response(JSON.stringify(item)))));
  return Response.redirect('./#/share', 303);
}

self.addEventListener('fetch', event => {
  if (event.request.method === 'POST' && new URL(event.request.url).pathname.endsWith('/share-target')) {
    return event.respondWith(receiveShare(event.request));
  }
  // Requests to GitHub carry the access key and must never be answered from the cache.
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.match(event.request, { ignoreSearch: true, cacheName: VERSION }).then(hit => hit || fetch(event.request)));
});
