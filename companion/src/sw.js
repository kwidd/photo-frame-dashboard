// Service worker: keeps the app shell (HTML, JS, CSS, fonts, icons) available offline.
// It never touches api.todoist.com: the data layer owns that cache and its staleness signalling,
// and a worker-cached API response would show an old plan as if it were current.
// No background sync (not available on iOS Safari) and no write of any kind.

// The build replaces both placeholders (see vite.config.js); in dev they stay as plain strings.
const BUILD_ID = '__BUILD_ID__';
const PRECACHE_RAW = '__PRECACHE__';
// critical: the shell (/, hashed JS and CSS, fonts), installed atomically.
// optional: icons and manifest, best effort, so losing one never costs the offline shell.

export const CACHE_PREFIX = 'companion-shell-';
export const CACHE_NAME = CACHE_PREFIX + BUILD_ID;
export const PRECACHE = Array.isArray(PRECACHE_RAW?.critical) ? PRECACHE_RAW : { critical: [], optional: [] };

function isTodoist(url) {
  const host = new URL(url).hostname;
  return host === 'todoist.com' || host.endsWith('.todoist.com');
}

// Cache-first for the shell. Rejects when the network fails and nothing is cached: an empty 200
// would render as a broken-but-successful page.
export async function assetStrategy(request, cacheApi) {
  if (request.method !== 'GET' || isTodoist(request.url) || new URL(request.url).origin !== self.location.origin) {
    return fetch(request);
  }
  const cache = await cacheApi.open(CACHE_NAME);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response && response.ok) {
    try { await cache.put(request, response.clone()); } catch { /* the good response still goes out */ }
  }
  return response;
}

const reloadRequest = (u) => new Request(new URL(u, self.location.origin), { cache: 'reload' });

// `reload` bypasses the HTTP cache so a stale / cannot pair old asset names with a new cache version.
export async function installShell(cacheApi, critical = PRECACHE.critical, optional = PRECACHE.optional) {
  const c = await cacheApi.open(CACHE_NAME);
  await c.addAll(critical.map((u) => reloadRequest(u)));
  // Best effort really is best effort: a missing or malformed optional list must not reject the
  // install, because a rejected install leaves the app with no service worker at all.
  await Promise.allSettled((Array.isArray(optional) ? optional : []).map((u) => c.add(reloadRequest(u))));
}

export async function cleanupOldCaches(cacheApi) {
  const names = await cacheApi.keys();
  await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).map((n) => cacheApi.delete(n)));
}

if (typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope) {
  self.addEventListener('install', (event) => {
    event.waitUntil(installShell(caches).then(() => self.skipWaiting()));
  });
  self.addEventListener('activate', (event) => {
    event.waitUntil(cleanupOldCaches(caches).then(() => self.clients.claim()));
  });
  self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET' || isTodoist(request.url)) return; // browser handles it untouched
    event.respondWith(assetStrategy(request, caches));
  });
}
