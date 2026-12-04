import { test, expect, vi } from 'vitest';
import { assetStrategy, CACHE_NAME, CACHE_PREFIX, cleanupOldCaches, installShell } from '../src/sw.js';

const O = location.origin;

function fakeCacheApi(stored = new Map()) {
  const cache = {
    match: vi.fn(async (req) => stored.get(req.url)),
    put: vi.fn(async (req, res) => { stored.set(req.url, res); }),
  };
  return {
    cache,
    open: vi.fn(async () => cache),
    match: vi.fn(async (req) => stored.get(req.url)),
  };
}

test('an app-shell request is served from cache when present', async () => {
  const cached = new Response('shell');
  const api = fakeCacheApi(new Map([[`${O}/assets/a.js`, cached]]));
  vi.stubGlobal('fetch', vi.fn());
  const res = await assetStrategy(new Request(`${O}/assets/a.js`), api);
  expect(res).toBe(cached);
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('an app-shell request falls through to network on a cache miss and stores the result', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('fresh', { status: 200 })));
  const res = await assetStrategy(new Request(`${O}/assets/b.js`), api);
  expect(await res.text()).toBe('fresh');
  expect(api.cache.put).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

test('an api.todoist.com request is never cached', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200 })));
  await assetStrategy(new Request('https://api.todoist.com/rest/v2/tasks'), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  expect(api.match).not.toHaveBeenCalled();
  expect(api.open).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('a cached api.todoist.com entry is never served either', async () => {
  const api = fakeCacheApi(new Map([['https://api.todoist.com/rest/v2/tasks', new Response('stale')]]));
  vi.stubGlobal('fetch', vi.fn(async () => new Response('live')));
  const res = await assetStrategy(new Request('https://api.todoist.com/rest/v2/tasks'), api);
  expect(await res.text()).toBe('live');
  vi.unstubAllGlobals();
});

test('a failed network request for an uncached asset rejects rather than returning an empty 200', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  await expect(assetStrategy(new Request(`${O}/assets/c.js`), api)).rejects.toThrow();
  vi.unstubAllGlobals();
});

test('a non-GET request is passed through and never cached', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  await assetStrategy(new Request(`${O}/x`, { method: 'POST', body: 'a' }), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('an error response from the network is not stored', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
  await assetStrategy(new Request(`${O}/assets/d.js`), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('activation deletes old versions of its own caches only, never the current or foreign ones', async () => {
  const del = vi.fn(async () => true);
  const api = { keys: async () => [CACHE_PREFIX + 'old', CACHE_NAME, 'other'], delete: del };
  await cleanupOldCaches(api);
  expect(del).toHaveBeenCalledWith(CACHE_PREFIX + 'old');
  expect(del).not.toHaveBeenCalledWith('other');
  expect(del).not.toHaveBeenCalledWith(CACHE_NAME);
});

test('a cross-origin GET is passed through and never cached', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('x')));
  await assetStrategy(new Request('https://other.example/a.js'), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  expect(api.open).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('a cache.put failure does not reject the already-fetched response', async () => {
  const api = fakeCacheApi();
  api.cache.put.mockRejectedValue(new TypeError('partial'));
  vi.stubGlobal('fetch', vi.fn(async () => new Response('good')));
  const res = await assetStrategy(new Request(`${O}/assets/e.js`), api);
  expect(await res.text()).toBe('good');
  vi.unstubAllGlobals();
});

test('install: a failing optional entry does not fail the shell install', async () => {
  const c = { addAll: vi.fn(async () => {}), add: vi.fn(async (r) => { if (String(r.url ?? r).includes('icon')) throw new Error('404'); }) };
  const api = { open: async () => c };
  await expect(installShell(api, ['/', '/assets/a.js'], ['/icon-192.png', '/manifest.webmanifest'])).resolves.toBeUndefined();
  expect(c.addAll).toHaveBeenCalledTimes(1);
  expect(c.add).toHaveBeenCalledTimes(2);
});

test('install: a failing critical entry rejects, and precache bypasses the HTTP cache', async () => {
  const c = { addAll: vi.fn(async () => { throw new Error('404'); }), add: vi.fn() };
  const api = { open: async () => c };
  await expect(installShell(api, ['/'], [])).rejects.toThrow();
  const reqs = c.addAll.mock.calls[0][0];
  expect(reqs[0].cache).toBe('reload');
});

// A6: a precache object with a valid `critical` array but a missing or non-array `optional` used to
// throw inside installShell, rejecting the install so that no worker existed at all.
test.each([[undefined], [null], ['/icon-192.png'], [{}], [7]])
('install: a non-array optional list (%j) still installs the shell', async (optional) => {
  const c = { addAll: vi.fn(async () => {}), add: vi.fn(async () => {}) };
  const api = { open: async () => c };
  await expect(installShell(api, ['/', '/assets/a.js'], optional)).resolves.toBeUndefined();
  expect(c.addAll).toHaveBeenCalledTimes(1);
  expect(c.add).not.toHaveBeenCalled();
});
