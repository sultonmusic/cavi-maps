/* Cavi Maps offline cache: app shell, map data and saved routes. No analytics, external requests, or background GPS. */
// The build rewrites this name in dist/ (scripts/build-offline-manifest.mjs): one cache per build.
const CACHE_NAME = 'atlas-20261220203057';
// A fingerprint of the map and road files, rewritten by the same script: it changes only when the map itself does.
const DATA_ID = 'd55a0ffa669d0479';
const inFlight = new Map();
// The site root: '/' on Firebase, '/cavi-maps/' on GitHub Pages. Paths below are written from that root.
const ROOT = new URL('./', self.location.href).pathname;
const sitePath = pathname => pathname.startsWith(ROOT) ? '/' + pathname.slice(ROOT.length) : pathname;
const localUrl = value => {
  let url = new URL(value, self.location.origin);
  if (!url.pathname.startsWith(ROOT)) url = new URL(url.pathname.slice(1) + url.search, new URL(ROOT, self.location.origin));
  if (url.origin !== self.location.origin || !['http:', 'https:'].includes(url.protocol)) throw Error('Only local files');
  return url.href;
};
const isMapData = pathname => pathname.startsWith('/atlas-data/') || pathname.startsWith('/atlas-houses/') || pathname.startsWith('/atlas-roads/') || pathname.startsWith('/atlas-things/') || pathname.startsWith('/atlas-walks/') || /^\/graph-(?:nodes|edges)-\d+\.json$/.test(pathname) || ['/road-graph.json', '/places.json', '/streets.json', '/districts.json', '/road-routes.json', '/road-routes-extra.json', '/road-project-refs.json'].includes(pathname);

async function remember(url, { force = false } = {}) {
  url = localUrl(url);
  const cache = await caches.open(CACHE_NAME);
  if (!force && await cache.match(url)) return;
  if (inFlight.has(url)) return inFlight.get(url);
  const pending = (async () => {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 15000);
    try {
      const response = await fetch(url, { cache: 'no-cache', signal: abort.signal });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      await cache.put(url, response);
    } finally { clearTimeout(timeout); }
  })();
  inFlight.set(url, pending);
  try { await pending; } finally { inFlight.delete(url); }
}

// Pieces of map and road graph saved on the device (the same rule as lib/offline-areas.mjs). A new
// version takes them over: copied as they are, or fetched again when the map data has changed.
const SAVED_MAP = /^\/atlas-data\/bundle-\d+-\d+-\d+\.json$|^\/atlas-houses\/\d+-\d+\.bin$|^\/atlas-(roads|things|walks)\/\d+-\d+\.json$|^\/graph-(nodes|edges)-\d+\.json$/;
const dataMark = () => new URL(ROOT + '__map-data', self.location.origin).href;

async function carry(refresh) {
  const cache = await caches.open(CACHE_NAME);
  for (const name of await caches.keys()) {
    if (!name.startsWith('atlas-') || name === CACHE_NAME) continue;
    const old = await caches.open(name);
    const mark = await old.match(dataMark());
    const changed = refresh && !!mark && await mark.text() !== DATA_ID;
    const saved = (await old.keys()).filter(request => SAVED_MAP.test(sitePath(new URL(request.url).pathname)));
    for (let i = 0; i < saved.length; i += 6) await Promise.all(saved.slice(i, i + 6).map(async request => {
      try {
        if (await cache.match(request)) return;
        // Out of reach of the server, the piece already saved is better than none.
        if (changed) try { await remember(request.url); return; } catch {}
        const response = await old.match(request);
        if (response) await cache.put(request.url, response);
      } catch {} // No room for one piece must not stop the new version.
    }));
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const manifestResponse = await fetch(ROOT + 'offline-manifest.json', { cache: 'no-cache' });
    if (!manifestResponse.ok) throw Error('Run scripts/build-offline-manifest.mjs after building Cavi Maps');
    const manifest = await manifestResponse.json();
    for (const url of manifest.urls) await remember(url, { force: true });
    await (await caches.open(CACHE_NAME)).put(dataMark(), new Response(DATA_ID));
    await carry(true);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Whatever the old worker saved while this one was installing.
    await carry(false);
    for (const name of await caches.keys()) if (name.startsWith('atlas-') && name !== CACHE_NAME) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url), path = sitePath(url.pathname);
  if (request.method !== 'GET' || url.origin !== self.location.origin || path === '/sw.js' || path.startsWith('/api/') || path === '/runtime-config.json' || path === '/version.json' || path.startsWith('/__/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (isMapData(path) && cached) return cached;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 5000);
    try {
      const response = await fetch(request, { signal: abort.signal });
      if (response.ok) {
        event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
        return response;
      }
      if (cached) return cached;
      return response;
    } catch (error) {
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const shell = await cache.match(new URL(ROOT + 'index.html', self.location.origin));
        if (shell) return shell;
      }
      return new Response('Нет связи с Cavi Maps. Этот файл ещё не сохранён на устройстве.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    } finally { clearTimeout(timeout); }
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_URLS') return;
  event.waitUntil((async () => {
    const failed = [];
    if (!Array.isArray(event.data.urls) || event.data.urls.length > 2000) {
      event.ports[0]?.postMessage({ ok: false, failed: ['Invalid URL list'] });
      return;
    }
    for (const value of [...new Set(event.data.urls)]) {
      try { if (typeof value !== 'string') throw Error('Invalid URL'); await remember(value); }
      catch { failed.push(String(value)); }
    }
    event.ports[0]?.postMessage({ ok: failed.length === 0, failed });
  })());
});
