/*
 * Pahuna's service worker (S17): makes the app installable on staff phones (cloud edition) and opens it fast.
 * It keeps ONLY the app shell (index.html) and static files (scripts, styles, fonts, icons). It never touches /api,
 * so no guest, bill or staff data is ever stored by it. Pages: network first (a new deploy shows at once; the saved
 * shell only when the network is down). Static files: from the cache, fetched once. The build stamps VERSION from the
 * built file names (vite.config.ts), so each deploy gets a new cache and the old one is deleted.
 */
const VERSION = '__PAHUNA_SW_VERSION__';
const CACHE = `pahuna-shell-${VERSION}`;
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];
const STATIC = /\.(?:js|css|woff2?|svg|png|webp|ico|webmanifest|wasm)$/;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('pahuna-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never the API (guest data, money, sessions), never another site, never this file.
  if (url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(res => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put('/', copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match('/').then(hit => hit || Response.error())));
    return;
  }
  if (url.pathname.startsWith('/assets/') || STATIC.test(url.pathname)) {
    event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
      return res;
    })));
  }
});
