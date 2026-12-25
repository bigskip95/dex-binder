// Offline support. Bump VERSION when you change files so phones pick up the new copy.
const VERSION = 'v6';
const CACHE = 'dex-binder-' + VERSION;
const ASSETS = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/data.js', './js/cards.js', './js/names.js', './js/util.js', './js/config.js', './js/store-local.js', './js/backend.js',
  './js/vendor/firebase.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('dex-binder-') && k !== CACHE && k !== IMG).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Small card pictures from TCGdex: cache first (they never change), so your binder pages and card show list work offline.
const IMG = 'dex-binder-img';
async function cardImage(req) {
  const cache = await caches.open(IMG);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok && res.type === 'cors') {
    await cache.put(req, res.clone());
    const keys = await cache.keys();
    if (keys.length > 1500) await Promise.all(keys.slice(0, 200).map(k => cache.delete(k)));   // oldest first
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
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), url.pathname.endsWith('.json') ? 10000 : 3000))]);
      if (res && res.ok) cache.put(url.pathname.endsWith('/data/prices.json') ? url.origin + url.pathname : req, res.clone());   // one copy of prices, not one a day
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
      if (hit) return hit;
      throw err;
    }
  })());
});
