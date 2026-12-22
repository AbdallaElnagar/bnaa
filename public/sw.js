/* Benaa service worker.
   Security rule: NEVER cache authenticated HTML, RSC payloads, API
   responses, or Supabase data. Only immutable static assets and the
   public offline page are cached. Pages are network-first so a shared
   device never serves another user's data from cache. */
const VERSION = 'benaa-pwa-v3';
const STATIC_CACHE = `${VERSION}-static`;
const PRECACHE = [
  '/offline',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/logo.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return url.pathname.startsWith('/_next/static/')
    || url.pathname.startsWith('/icons/')
    || url.pathname === '/manifest.webmanifest'
    || url.pathname === '/favicon.ico'
    || url.pathname === '/logo.png'
    || url.pathname === '/hero.webp';
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // writes always go to network

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase etc.: network only

  // API and Next.js RSC payloads carry authenticated data: network only.
  if (url.pathname.startsWith('/api/')
    || url.searchParams.has('_rsc')
    || request.headers.get('RSC') === '1') {
    return;
  }

  if (isStaticAsset(url)) {
    // Immutable hashed assets: cache-first, populate on first fetch.
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      })),
    );
    return;
  }

  if (request.mode === 'navigate') {
    // Pages (incl. authenticated): network-first, never cached.
    // Offline -> public offline fallback page.
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline')),
    );
  }
  // All other same-origin GETs: default network behaviour, no caching.
});
