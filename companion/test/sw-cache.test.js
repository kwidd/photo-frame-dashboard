import { test, expect, vi } from 'vitest';
import { assetStrategy, CACHE_NAME, cleanupOldCaches } from '../src/sw.js';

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
  const api = fakeCacheApi(new Map([['https://app.test/assets/a.js', cached]]));
  vi.stubGlobal('fetch', vi.fn());
  const res = await assetStrategy(new Request('https://app.test/assets/a.js'), api);
  expect(res).toBe(cached);
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('an app-shell request falls through to network on a cache miss and stores the result', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('fresh', { status: 200 })));
  const res = await assetStrategy(new Request('https://app.test/assets/b.js'), api);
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
  await expect(assetStrategy(new Request('https://app.test/assets/c.js'), api)).rejects.toThrow();
  vi.unstubAllGlobals();
});

test('a non-GET request is passed through and never cached', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  await assetStrategy(new Request('https://app.test/x', { method: 'POST', body: 'a' }), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('an error response from the network is not stored', async () => {
  const api = fakeCacheApi();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
  await assetStrategy(new Request('https://app.test/assets/d.js'), api);
  expect(api.cache.put).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('activation deletes every cache except the current version', async () => {
  const del = vi.fn(async () => true);
  const api = { keys: async () => ['companion-old', CACHE_NAME, 'other'], delete: del };
  await cleanupOldCaches(api);
  expect(del).toHaveBeenCalledWith('companion-old');
  expect(del).toHaveBeenCalledWith('other');
  expect(del).not.toHaveBeenCalledWith(CACHE_NAME);
});
