/**
 * Sigap Magma - Service Worker
 * Mendukung cold-boot offline (app shell, /api/hazards, dan tile peta yang pernah dikunjungi)
 * serta pembaruan instan saat rilis baru tersedia.
 */

const CACHE_VERSION = 'v2.3.0';
const STATIC_CACHE = `sigap-magma-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `sigap-magma-runtime-${CACHE_VERSION}`;
const TILE_CACHE = `sigap-magma-tiles-${CACHE_VERSION}`;
const MAX_CACHED_TILES = 450;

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

function isMapTileRequest(url) {
  const host = url.hostname.toLowerCase();
  return (
    host.endsWith('openstreetmap.org') ||
    host.endsWith('opentopomap.org') ||
    host.endsWith('eox.at') ||
    host.includes('arcgisonline.com')
  );
}

async function trimTileCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_TILES) return;
  const excess = keys.length - MAX_CACHED_TILES;
  for (let i = 0; i < excess; i += 1) {
    await cache.delete(keys[i]);
  }
}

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
              name !== RUNTIME_CACHE &&
              name !== TILE_CACHE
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

  // Tile peta eksternal: Cache-first + background update + fallback transparan saat luring total
  if (isMapTileRequest(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cachedTile = await cache.match(request);
        const networkTilePromise = fetch(request)
          .then(async (res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              await cache.put(request, res.clone());
              await trimTileCache(cache);
            }
            return res;
          })
          .catch(() => null);

        if (cachedTile) {
          void networkTilePromise;
          return cachedTile;
        }

        const networkRes = await networkTilePromise;
        if (networkRes) return networkRes;

        return new Response('', { status: 204, statusText: 'Offline Tile Fallback' });
      }),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navigasi dokumen HTML (/ dan /laporan): Network-first dengan fallback cache shell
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

  // API data kebencanaan (/api/hazards & /api/magma/*): Network-first + fallback cache runtime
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

  // Bundel JS/CSS/Font/Gambar lokal (_next/static/*, icon, dll.)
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
