// Offline support. Bump VERSION when you change files so phones pick up the new copy.
const VERSION = 'v11';
const CACHE = 'dex-binder-' + VERSION;   // site files, one cache per version
const IMG = 'dex-binder-img';            // card pictures, kept across versions
const DATA = 'dex-binder-data';          // the latest prices.json and Japanese card files, kept across versions so an update doesn't leave you without them offline
const PRICES = new URL('./data/prices.json', self.location).href;
const ASSETS = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/data.js', './js/cards.js', './js/names.js', './js/util.js', './js/config.js', './js/store-local.js', './js/backend.js',
  './js/vendor/firebase.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];
// 'reload' skips the browser's own cache: GitHub Pages lets it keep files for 10 minutes, which could mix old files into a new version.
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter(k => k.startsWith('dex-binder-') && ![CACHE, IMG, DATA].includes(k));
    // Up to v8, prices lived in the versioned cache. Carry them over before deleting it.
    const data = await caches.open(DATA);
    if (!await data.match(PRICES)) for (const k of old) { const p = await (await caches.open(k)).match(PRICES); if (p) { await data.put(PRICES, p); break; } }
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
// Small card pictures from TCGdex: cache first (they never change), so your binder pages and card show list work offline.
async function cardImage(req) {
  const cache = await caches.open(IMG);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok && res.type === 'cors') {
    try {
      await cache.put(req, res.clone());
      const keys = await cache.keys();
      if (keys.length > 1500) await Promise.all(keys.slice(0, 200).map(k => cache.delete(k)));   // oldest first
    } catch (e) { /* storage full: still show the picture */ }
  }
  return res;
}
// Same-origin files: network first (3 s limit) so updates show up, cache when offline or slow.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'assets.tcgdex.net' && url.pathname.endsWith('/low.webp') && req.mode === 'cors') { e.respondWith(cardImage(req)); return; }
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const data = /\/data\/.+\.json$/.test(url.pathname), key = url.origin + url.pathname;
    const cache = await caches.open(data ? DATA : CACHE);
    try {
      const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), url.pathname.endsWith('.json') ? 10000 : 3000))]);
      if (res.status >= 500) return await cache.match(req, { ignoreSearch: true }) || res;   // GitHub Pages is having trouble
      if (res.ok) e.waitUntil(cache.put(data ? key : req, res.clone()).catch(() => { /* storage full */ }));   // one copy of each data file, not one a day
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
      if (hit) return hit;
      throw err;
    }
  })());
});
