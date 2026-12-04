/**
 * Kristu Mu Nyimbo — Offline Service Worker
 * Enables complete offline access, reopening, and hymnbook reading
 * without requiring an internet connection.
 */

const CACHE_NAME = 'kristu-mu-nyimbo-v15';

const PRECACHE_ASSETS = [
  '/',
  '/app',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png',
  '/sda-logo.svg',
  '/adventist-logo.png',
  '/assets/aistudio/image_0ecea644.png',
  '/assets/creation/01_river.jpg',
  '/assets/creation/02_animals.jpg',
  '/assets/creation/03_forest.jpg',
  '/assets/creation/04_pastures.jpg',
  '/assets/creation/05_waterfall.jpg',
  '/data/hymns.json',
  '/data/hymnals/tonga.json',
  '/data/hymnals/chewa.json',
];

function isValidJsonResponse(response) {
  if (!response || !response.ok) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json') || ct.includes('+json') || ct.includes('text/plain');
}

// Precache essential application shell on install (without blocking on multi-MB Bible dumps)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const concurrency = 4;
      for (let i = 0; i < PRECACHE_ASSETS.length; i += concurrency) {
        const batch = PRECACHE_ASSETS.slice(i, i + concurrency);
        await Promise.allSettled(
          batch.map((asset) =>
            cache.add(asset).catch((err) => {
              console.warn('[SW] Precache item skipped:', asset, err);
            })
          )
        );
      }
    })
  );
  self.skipWaiting();
});

// Clean up old cache versions on activate
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME) {
              return caches.delete(key);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch interception for offline reading and reopening
self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Ignore non-http schemes (e.g. chrome-extension:)
  if (!url.protocol.startsWith('http')) return;

  // Never cache or intercept Vite dev server modules, source files, or versioned dep chunks
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/src/') ||
      url.pathname.startsWith('/node_modules/') ||
      url.pathname.startsWith('/@') ||
      url.pathname.endsWith('.tsx') ||
      url.pathname.endsWith('.ts') ||
      url.searchParams.has('v') ||
      url.searchParams.has('t'))
  ) {
    return;
  }

  // 1. Navigation requests (Opening/reopening app, refreshing pages)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          // Device is offline — retrieve app shell from cache
          const cachedNavigate = await caches.match(event.request);
          if (cachedNavigate) return cachedNavigate;
          const cachedRoot = await caches.match('/');
          if (cachedRoot) return cachedRoot;
          const cachedIndex = await caches.match('/index.html');
          if (cachedIndex) return cachedIndex;
          return new Response('Offline: Kristu Mu Nyimbo is loading cached data.', {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  // 2. Bible JSON assets: Network-First with strict JSON validation so HTML SPA fallbacks never poison cache
  if (url.origin === self.location.origin && url.pathname.startsWith('/data/bible/')) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (isValidJsonResponse(networkResponse)) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (isValidJsonResponse(cached)) return cached;
          return Response.error();
        })
    );
    return;
  }

  // 3. Static Assets, Scripts, Fonts, and Images
  // Strategy: Stale-While-Revalidate (Serve cached immediately, update in background)
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => {
          // If offline and not in cache, fallback gracefully
          return cachedResponse || Response.error();
        });

      return cachedResponse || fetchPromise;
    })
  );
});
