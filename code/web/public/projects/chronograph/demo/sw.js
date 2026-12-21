const CACHE_PREFIX = 'offline-trip-clustering-';
const CACHE_NAME = CACHE_PREFIX + 'v86';

const APP_SHELL_ASSETS = [
  './index.html',
  './about.html',
  './styles.css?v=86',
  './app.js?v=86',
  './tiled-mosaic.js?v=86',
  './scan-cache.js?v=63',
  './atif-recorder.js?v=56',
  './compute-graph.js?v=63',
  './semantic-index.js?v=63',
  './manifest-watcher.js?v=64',
  './vector-map.js?v=69',
  './maplibre-map.js?v=81',
  './url-state.js?v=49',
  './geocode.js?v=83',
  './photo-thumbs.js?v=73',
  './thumb-worker.js?v=63',
  './theme-engine.js?v=63',
  './prompt-suggester.js?v=83',
  './reflections.js?v=83',
  './exif.js',
  './cluster.js',
  './manifest.webmanifest',
  './icon.svg',
  './data/gazetteer.json',
  './data/landmarks.json',
  './data/countries-50m.json',
  './data/demo-photos.json',
  './data/world-land.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS.map(
        (path) => new Request(new URL(path, self.registration.scope), { cache: 'reload' })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function loadAppResource(request) {
  const cache = await caches.open(CACHE_NAME);
  if (request.mode === 'navigate') {
    const reqUrl = new URL(request.url);
    const fallbackPath = reqUrl.pathname.endsWith('/about.html') ? './about.html' : './index.html';
    try {
      // Fetch the current shell online so reloads discover deployed updates.
      return await fetch(request, { cache: 'reload' });
    } catch {
      return await cache.match(fallbackPath) ?? await cache.match('./index.html') ?? Response.error();
    }
  }
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // Cache lazy-loaded WASM shim on demand only on browsers that actually need it.
  if (response.ok && request.url.includes('/vendor/')) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!url.href.startsWith(self.registration.scope)) return;

  event.respondWith(loadAppResource(request));
});
