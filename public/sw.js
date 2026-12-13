/**
 * Sigap Magma - Service Worker
 * Mendukung cold-boot offline (pembukaan aplikasi dari nol tanpa koneksi internet)
 * serta pembaruan instan saat rilis baru tersedia.
 */

const CACHE_VERSION = 'v2.1.0';
const STATIC_CACHE = `sigap-magma-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `sigap-magma-runtime-${CACHE_VERSION}`;

const CORE_SHELL_ASSETS = [
  '/',
  '/laporan',
  '/manifest.json',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/sigap-magma-icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          CORE_SHELL_ASSETS.map((asset) =>
            cache.add(new Request(asset, { cache: 'reload' })).catch(() => null),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((name) => {
            if (
              name.startsWith('sigap-magma-') &&
              name !== STATIC_CACHE &&
              name !== RUNTIME_CACHE
            ) {
              return caches.delete(name);
            }
            return Promise.resolve(false);
          }),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 1. Navigasi dokumen HTML (/ dan /laporan): Network-first dengan fallback cache shell
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedExact = await caches.match(request);
          if (cachedExact) return cachedExact;
          const cachedRoot = await caches.match('/');
          return cachedRoot || Response.error();
        }),
    );
    return;
  }

  // 2. API data kebencanaan (/api/hazards & /api/magma/*): Network-first + fallback snapshot SW
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedApi = await caches.match(request);
          if (cachedApi) return cachedApi;
          return new Response(
            JSON.stringify({ error: 'Offline mode: menunggu koneksi internet.' }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }),
    );
    return;
  }

  // 3. Bundel JS/CSS/Font/Gambar lokal (_next/static/*, icon, dll.): Cache-first + background refresh
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => cached);

      return cached || networkFetch;
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
