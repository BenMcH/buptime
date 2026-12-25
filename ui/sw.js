/* buptime service worker: offline app shell only. API responses are never cached. */
const CACHE = 'buptime-shell-v11';
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.indexOf('buptime-shell-') === 0 && k !== CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API traffic or public status data.
  if (url.pathname.startsWith('/api/')) return;

  const isNavigation = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');

  event.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        const cacheKey = isNavigation ? '/index.html' : req;
        event.waitUntil(
          caches.open(CACHE)
            .then((cache) => cache.put(cacheKey, copy))
            .catch(() => {})
        );
      }
      return res;
    }).catch(() => {
      if (isNavigation) {
        return caches.open(CACHE).then((cache) =>
          cache.match('/index.html').then((r) => r || cache.match('/'))
        );
      }
      return caches.match(req);
    })
  );
});
