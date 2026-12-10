/**
 * Sigap Magma - Service Worker
 * Progressive Web App support for offline access
 * 
 * ⚠️ JANGAN UBAH CONFIGURASI CACHE_VERSION tanpa alasan
 */

const CACHE_VERSION = 'v1.0.0';
const CACHE_NAME = `sigap-magma-${CACHE_VERSION}`;

// Asset yang harus di-cache untuk offline access
const ASSETS_TO_CACHE = [
  '/',
  '/favicon.ico',
  '/logo.svg',
  '/globals.css',
  '/manifest.json',
  // Icons yang akan di-deploy
  '/favicon-192x192.png',
  '/favicon-512x512.png',
];

/**
 * Install event - pre-cache semua asset statis
 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(ASSETS_TO_CACHE);
      })
      .then(() => self.skipWaiting())
  );
});

/**
 * Activate event - clean up old caches
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          // Hapus cache lama yang bukan yang baru
          if (cacheName !== CACHE_NAME && cacheName.startsWith('sigap-magma-')) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

/**
 * Fetch event - cache-first untuk statis
 */
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  
  // Untuk request yang di dalam origin yang sama
  if (url.origin === self.location.origin) {
    // Cache-first untuk CSS, JS, gambar, dan asset statis
    if (
      event.request.destination === 'script' ||
      event.request.destination === 'style' ||
      event.request.destination === 'image' ||
      event.request.destination === 'document'
    ) {
      event.respondWith(
        caches.match(event.request)
          .then((response) => {
            // Return cache jika ada
            if (response) {
              return response;
            }
            // Kalau tidak ada, fetch dari network
            return fetch(event.request).then((networkResponse) => {
              // Cache hasil network request
              return caches.open(CACHE_NAME).then((cache) => {
                cache.put(event.request, networkResponse.clone());
                return networkResponse;
              });
            });
          })
          .catch(() => {
            // Fallback untuk kasus offline total
            if (event.request.destination === 'document') {
              return caches.match('/');
            }
          })
      );
      return;
    }
  }
  
  // Untuk semua request lain, gunakan network-first
  event.respondWith(
    fetch(event.request).catch(() => {
      return caches.match(event.request);
    })
  );
});

/**
 * Message event - handle runtime messaging untuk cache invalidation
 */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});