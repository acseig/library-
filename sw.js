// Keeps the app itself available offline. Audiobook audio lives in IndexedDB, not here.
const CACHE = 'shelf-v4';
const SHELL = ['./', 'index.html', 'app.js', 'reader.js', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/epub.min.js', 'vendor/jszip.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const own = url.origin === location.origin;
  const fonts = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!own && !fonts) return; // archive.org etc. go straight to the network
  if (req.headers.has('range')) return;
  // app files: network first so updates arrive at once, cache when offline; fonts: cache first
  e.respondWith(caches.open(CACHE).then(async c => {
    const cached = async () => await c.match(req, {ignoreSearch: own}) || (req.mode === 'navigate' ? await c.match('index.html') : null);
    if (fonts) { const hit = await cached(); if (hit) return hit; }
    try {
      // a navigation request can't be re-fetched with options, so fetch its URL instead
      const r = own ? await fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}) : await fetch(req);
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    } catch {
      return await cached() || new Response('Offline', {status: 503});
    }
  }));
});
