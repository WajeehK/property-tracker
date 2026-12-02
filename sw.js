const V = 'property-tracker-v8';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'viz.js', 'motion.js', 'ai.js', 'extras.js', 'manifest.webmanifest', 'icons/logo-96.png', 'icons/favicon-48.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'fonts/urdu-nastaliq.woff2', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/three/three.min.js', 'fonts/outfit-400.woff2', 'fonts/outfit-500.woff2', 'fonts/outfit-600.woff2', 'fonts/outfit-700.woff2', 'fonts/cormorant-600.woff2', 'fonts/cormorant-700.woff2'];
const SHELL_RE = /\.(?:html|css|js|webmanifest)$/;
const isShell = u => u.origin === location.origin && (u.pathname === '/' || u.pathname.endsWith('/') || SHELL_RE.test(u.pathname));

self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'pt-tiles' && k !== 'pt-news').map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.endsWith('tile.openstreetmap.org')) {
    e.respondWith(caches.open('pt-tiles').then(c => c.match(e.request).then(m => m || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => m))));
    return;
  }
  if (u.hostname.includes('rss2json.com') || u.hostname.includes('getbioflow.com') || u.hostname.includes('news.google.com')) {
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open('pt-news').then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
    return;
  }
  if (u.origin === location.origin) {
    const bypass = isShell(u) || e.request.mode === 'navigate';
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request, bypass ? { cache: 'no-store' } : undefined);
        if (r && r.ok) {
          const c = await caches.open(V);
          try { await c.put(e.request, r.clone()); } catch (_) { }
        }
        return r;
      } catch (_) {
        return (await caches.match(e.request)) || (await caches.match(e.request, { ignoreSearch: true })) || (await caches.match('index.html')) || (await caches.match('./'));
      }
    })());
  }
});
