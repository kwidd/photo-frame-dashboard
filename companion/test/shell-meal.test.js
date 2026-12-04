import { beforeEach, describe, expect, test } from 'vitest';
import { resetGathered } from '../src/views/meal.js';
import { mountShell, TOKEN_KEY } from '../src/app/shell.js';
import { FIXTURES } from './fixtures/recipes.js';

const mem = (seed) => { const store = { ...seed }; return { read: (k) => (store[k] === undefined ? null : { value: store[k], savedAt: 1 }), write: (k, v) => { store[k] = v; return true; }, store }; };
const due = (d) => ({ date: d });
const tasks = [
  { id: 't1', content: 'Harbour Bean Tray', description: FIXTURES.cooksDouble, due: due('2026-12-01'), section_id: 's1' },
  { id: 't2', content: 'Thursday Bean Pie', description: FIXTURES.remix, due: due('2026-12-03'), section_id: 's1' },
  { id: 't3', content: 'Flatbread Night', description: FIXTURES.urlFirst, due: due('2026-12-02'), section_id: 's1' },
];
const client = { listProjects: async () => [{ id: 'p1', name: 'Meals' }], listTasks: async () => tasks, listSections: async () => [{ id: 's1', name: 'Dinner' }] };
const boot = (c = client) => {
  const root = document.createElement('div');
  const cache = mem({ [TOKEN_KEY]: 'tok' });
  return { root, cache, shell: mountShell(root, { cache, createClient: () => c, today: new Date(2026, 11, 1) }) };
};

describe('meal route', () => {
  beforeEach(() => resetGathered());

  test('renders the reading view for the requested meal, with its dependents', async () => {
    const s = boot();
    await s.shell.go('meal/t1');
    expect(s.root.querySelector('h1').textContent).toMatch(/Harbour Bean Tray/);
    expect(s.root.querySelector('[data-chain]').textContent).toMatch(/Thursday/);
    expect(s.root.querySelector('nav [aria-current="page"]').textContent).toBe('Cook');
  });

  test('a web-sourced meal shows the task name and its raw text', async () => {
    const s = boot();
    await s.shell.go('meal/t3');
    expect(s.root.querySelector('h1').textContent).toBe('Flatbread Night');
    expect(s.root.querySelector('[data-raw]')).not.toBeNull();
  });

  test('an unknown meal says so and never interpolates the id', async () => {
    const s = boot();
    await s.shell.go('meal/<img src=x onerror=alert(1)>');
    expect(s.root.querySelector('img')).toBeNull();
    expect(s.root.textContent).toMatch(/not in this week/i);
  });

  test('a stale meal paint cannot overwrite a newer route', async () => {
    const releases = [];
    const slow = { ...client, listTasks: () => new Promise((r) => { releases.push(() => r(tasks)); }) };
    const s = boot(slow);
    const first = s.shell.go('meal/t1');
    await new Promise((r) => setTimeout(r, 0));
    const second = s.shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    releases.forEach((r) => r());
    await Promise.all([first, second]);
    // This client has no Grocery List project, so the shop paints its not-found notice: the marker that the shop (not the stale meal) is on screen.
    expect(s.root.querySelector('[data-no-grocery]')).not.toBeNull();
    expect(s.root.querySelector('h1')).toBeNull();
  });

  test('a malformed percent-escape in the hash does not throw', async () => {
    const s = boot();
    await expect(s.shell.go('#/meal/%E0%A4%A')).resolves.toBeUndefined();
    expect(s.root.textContent).toMatch(/not in this week/i);
  });

  test('ticking never writes to the cache', async () => {
    const s = boot();
    await s.shell.go('meal/t1');
    const before = JSON.stringify(Object.keys(s.cache.store));
    s.root.querySelector('[data-ing]').click();
    expect(JSON.stringify(Object.keys(s.cache.store))).toBe(before);
  });
});

describe('step mode route', () => {
  beforeEach(() => resetGathered());

  // Next, and the index surviving a repaint, are covered by 'step position never touches the cache',
  // which uses a two-step fixture. This meal has one step, so it could not prove either.
  test('start cooking opens step 1, and a repaint stays in step mode', async () => {
    const s = boot();
    await s.shell.go('meal/t1');
    s.root.querySelector('[data-start]').click();
    expect(s.root.querySelector('[data-progress]').textContent).toBe('STEP 1 OF 1');
    await s.shell.go('meal/t1');
    expect(s.root.querySelector('[data-progress]')).not.toBeNull();
  });

  test('exit returns to the reading view and forgets the position', async () => {
    const s = boot();
    await s.shell.go('meal/t1');
    s.root.querySelector('[data-start]').click();
    s.root.querySelector('[data-exit]').click();
    expect(s.root.querySelector('[data-start]')).not.toBeNull();
    expect(s.root.querySelector('[data-progress]')).toBeNull();
  });

  test('an unparseable recipe offers no start control', async () => {
    const s = boot();
    await s.shell.go('meal/t3');
    expect(s.root.querySelector('[data-start]')).toBeNull();
  });

  test('step position never touches the cache', async () => {
    const s = boot();
    await s.shell.go('meal/t2');
    const before = JSON.stringify(s.cache.store);
    s.root.querySelector('[data-start]').click();
    s.root.querySelector('[data-next]').click();
    expect(s.root.querySelector('[data-progress]').textContent).toBe('STEP 2 OF 2');
    expect(JSON.stringify(s.cache.store)).toBe(before);
  });
});

// B2: two of three tabs navigated to the same screen, which reads as a bug on first tap.
describe('the Cook tab', () => {
  const cookHref = (root) => [...root.querySelectorAll('nav a')].find((a) => a.textContent === 'Cook').getAttribute('href');

  test('points at tonight’s dinner once the week has loaded', async () => {
    const s = boot();
    await s.shell.go('week');
    expect(cookHref(s.root)).toBe('#meal/t1'); // t1 is due 2026-12-01, which is today here
  });

  test('falls back to the week when tonight has no dinner', async () => {
    const root = document.createElement('div');
    const cache = mem({ [TOKEN_KEY]: 'tok' });
    const shell = mountShell(root, { cache, createClient: () => client, today: new Date(2026, 11, 4) });
    await shell.go('week');
    expect(cookHref(root)).toBe('#week');
  });

  test('is still marked current while a meal is open, and still points at tonight', async () => {
    const s = boot();
    await s.shell.go('meal/t2');
    expect(s.root.querySelector('nav [aria-current="page"]').textContent).toBe('Cook');
    expect(cookHref(s.root)).toBe('#meal/t1');
  });

  test('a meal id is encoded into the href, never interpolated raw', async () => {
    const odd = [{ id: 'a b"&<', content: 'Odd', description: FIXTURES.cooksDouble, due: due('2026-12-01'), section_id: 's1' }];
    const s = boot({ ...client, listTasks: async () => odd });
    await s.shell.go('week');
    expect(cookHref(s.root)).toBe(`#meal/${encodeURIComponent('a b"&<')}`);
    expect(s.root.querySelector('nav img, nav b')).toBeNull();
  });

  test('the tab bar still has exactly three tabs', async () => {
    const s = boot();
    await s.shell.go('week');
    expect(s.root.querySelectorAll('nav a')).toHaveLength(3);
    expect([...s.root.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))).toEqual(['#week', '#meal/t1', '#shop']);
  });
});
