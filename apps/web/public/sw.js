/* global self, caches, URL, fetch, Response */
// FocusReels service worker.
// - Static assets (/assets/*, scripts, styles, images, fonts): cache-first.
// - Page navigations: network-first, with the cached app shell as fallback.
// - /api/*: never cached. The request goes straight to the network.

const CACHE_NAME = 'focusreels-v1';
const SHELL_URLS = ['/', '/manifest.webmanifest', '/icon.svg'];
const STATIC_DESTINATIONS = ['script', 'style', 'image', 'font', 'manifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(SHELL_URLS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    // Never cache API replies. Leave the request to the browser.
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  if (isStaticRequest(url, request)) {
    event.respondWith(cacheFirst(request));
  }
});

function isStaticRequest(url, request) {
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname === '/icon.svg' ||
    STATIC_DESTINATIONS.includes(request.destination)
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    cache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      cache.put('/', response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    const cached = (await cache.match(request)) || (await cache.match('/'));
    return cached || Response.error();
  }
}
