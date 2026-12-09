// Service worker: cache-first app shell so Total Health works fully offline.
// Bump VERSION whenever any file below changes, so phones pick up the update.
const VERSION = 'th-v10';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './css/themes.css',
  './js/theme.js',
  './vendor/fonts/redhat-display-600.woff2',
  './vendor/fonts/redhat-text.woff2',
  './vendor/fonts/redhat-mono-500.woff2',
  './js/app.js',
  './js/db.js',
  './js/plan.js',
  './js/ics.js',
  './js/ui.js',
  './js/kitchen.js',
  './js/move.js',
  './js/health.js',
  './js/reports.js',
  './js/exporter.js',
  './data/plan.json',
  './data/recipes.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache so a new version never stores stale files.
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const res = await fetch(request);
        // Keep files loaded on demand (like the PDF reader) for offline use.
        if (res.ok && new URL(request.url).pathname.includes('/vendor/')) {
          const cache = await caches.open(VERSION);
          cache.put(request, res.clone());
        }
        return res;
      } catch {
        if (request.mode === 'navigate') return (await caches.match('./index.html')) ?? Response.error();
        return Response.error();
      }
    })()
  );
});
