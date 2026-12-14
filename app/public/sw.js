/* Public offline shell only. Authenticated responses and transactions are never cached. */
const CACHE_NAME = 'fahinex-pos-public-v4';
const OFFLINE_PAGE = '/offline.html';
const PUBLIC_ASSETS = [OFFLINE_PAGE, '/offline.js', '/manifest.json', '/favicon.svg', '/logo-192.png', '/logo-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(
    PUBLIC_ASSETS.map(path => new Request(path, { cache: 'reload', credentials: 'omit', redirect: 'error' }))
  )));
  // Keep a new version waiting until all existing app windows have closed.
  // Activating or reloading an open checkout can interrupt a payment.
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => (key.startsWith('warung-pos-') || key.startsWith('fahinex-pos-')) && key !== CACHE_NAME).map(key => caches.delete(key))
  )));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/_next/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.status < 500) return response;
        return (await caches.match(OFFLINE_PAGE)) || response;
      } catch {
        return (await caches.match(OFFLINE_PAGE)) || new Response('Server belum dapat dihubungi. Coba lagi setelah tersambung.', {
          status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })());
    return;
  }

  if (PUBLIC_ASSETS.includes(url.pathname) && !url.search) {
    event.respondWith(caches.match(url.pathname).then(cached => cached || fetch(request)));
  }
});
