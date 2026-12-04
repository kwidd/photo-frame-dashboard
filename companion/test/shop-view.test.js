import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderShop } from '../src/views/shop.js';
import { groupList } from '../src/grocery/group.js';
import { mountShell, TOKEN_KEY } from '../src/app/shell.js';

// A negative-offset zone, so a UTC reading of a date-only string visibly shifts the weekday and the
// day-and-meal labels below stop matching. Set at module scope, not in a hook, for the reason
// group.test.js spells out: MEALS is built on module load, and reading those Dates in a different
// zone from the one they were built in shifts every date back a day. Restored after the file --
// never restoring it was the actual defect, because the zone leaked into whichever file the worker
// ran next.
const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = 'America/Los_Angeles';
afterAll(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });
const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const recipe = (names) => ({ ok: true, ingredients: names.map((name) => ({ name, qty: null })) });
const MEALS = [
  { id: 'm1', title: 'Tray Bake', date: D('2026-12-01'), recipe: recipe(['Cauliflower']) },
  { id: 'm3', title: 'Harbour Prawn Rice', date: D('2026-12-06'), recipe: recipe(['Peeled raw shrimp']) },
];
const t = (id, content, extra = {}) => ({ id, content, description: '', labels: [], ...extra });
const TASKS = [
  t('t1', 'Cauliflower', { description: 'for: m1 | perishable: true' }),
  t('t2', 'Peeled raw shrimp', { description: 'for: m3 | perishable: true', labels: ['costco'] }),
  t('t3', 'Kosher salt', { labels: ['costco'] }),
  t('t4', 'Laundry pods'),
  t('t5', 'Beef mince', { description: 'for: m1 | perishable: true' }),
];
const group = (tasks = TASKS, store = 'all') => groupList({ tasks, meals: MEALS, today: D('2026-12-01'), store });
const LIST = group();
const fakeQueue = (ids = [], { age = 0 } = {}) => ({
  list: () => ids.map((taskId) => ({ taskId, op: 'complete', at: 1 })),
  has: (id) => ids.includes(id),
  ageMs: () => (ids.length ? age : null),
});
let el;
const draw = (o = {}) => renderShop(el, { list: LIST, queue: fakeQueue(), onToggle: () => true, onStoreChange() {}, ...o });
const row = (id) => el.querySelector(`[data-item="${id}"]`);
beforeEach(() => { el = document.createElement('div'); document.body.replaceChildren(el); });

describe('shop view', () => {
  test('renders buy-now categories and the buy-later section', () => {
    draw();
    expect(el.querySelectorAll('[data-category]').length).toBe(LIST.buyNow.length);
    expect(el.querySelectorAll('[data-category]').length).toBeGreaterThanOrEqual(3);
    expect(el.querySelectorAll('[data-later]')).toHaveLength(1);
    expect(el.querySelector('[data-later]').textContent).toMatch(/shrimp/i);
  });

  test('a buy-later item shows its day-and-meal label', () => {
    draw();
    expect(row('t2').querySelector('[data-label]').textContent).toBe('Sun · Harbour Prawn Rice');
  });

  test('a fresh buy-now item carries its day and meal too', () => {
    draw();
    expect(row('t1').querySelector('[data-label]').textContent).toBe('Tue · Tray Bake');
  });

  test('a pantry item shows no label', () => {
    draw();
    expect(row('t3')).not.toBeNull();
    expect(row('t3').querySelector('[data-label]')).toBeNull();
    expect(row('t4').querySelector('[data-label]')).toBeNull();
  });

  test('tapping an item calls onToggle with its id', () => {
    const onToggle = vi.fn(() => true);
    draw({ onToggle });
    row('t3').click();
    expect(onToggle).toHaveBeenCalledWith('t3');
  });

  test('rows are real buttons with aria-pressed', () => {
    draw();
    const r = row('t3');
    expect(r.tagName).toBe('BUTTON');
    expect(r.getAttribute('type')).toBe('button');
    expect(r.getAttribute('aria-pressed')).toBe('false');
  });

  test('an item in the queue renders as checked', () => {
    draw({ queue: fakeQueue(['t3']) });
    expect(row('t3').getAttribute('aria-pressed')).toBe('true');
    expect(row('t4').getAttribute('aria-pressed')).toBe('false');
  });

  test('a costco item shows its store badge when the filter is all', () => {
    draw();
    expect(row('t3').querySelector('[data-store]')).not.toBeNull();
  });

  test('the store badge is hidden when filtered to that store', () => {
    draw({ list: group(TASKS, 'costco'), store: 'costco' });
    expect(row('t3')).not.toBeNull();
    expect(el.querySelector('[data-store]')).toBeNull();
  });

  test('the store filter reports the chosen store and marks the current one', () => {
    const onStoreChange = vi.fn();
    draw({ onStoreChange, store: 'market' });
    expect(el.querySelector('[data-filter="market"]').getAttribute('aria-pressed')).toBe('true');
    el.querySelector('[data-filter="costco"]').click();
    expect(onStoreChange).toHaveBeenCalledWith('costco');
  });

  test('an empty list shows an all-done state', () => {
    draw({ list: group([]) });
    expect(el.textContent).toMatch(/nothing left/i);
  });

  test('buy-later items are not shown inside buy-now', () => {
    draw();
    const now = [...el.querySelectorAll('[data-category] [data-item]')].map((n) => n.dataset.item);
    expect(now).not.toContain('t2');
  });

  test('markup in an item name, label, meal title and category is not executed', () => {
    const evil = '<img src=x onerror="window.pwned=1">';
    const meals = [{ id: 'mx', title: evil, date: D('2026-12-01'), recipe: recipe(['Cauliflower']) }];
    const list = groupList({ tasks: [t('x1', evil, { description: 'for: mx | perishable: true' })], meals, today: D('2026-12-01') });
    draw({ list });
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('[data-item="x1"]').textContent).toContain(evil);
    expect(window.pwned).toBeUndefined();
    const hand = { buyNow: [{ category: '<b>cat</b>', items: [{ id: 'q"><i>', name: 'n', store: 'costco', label: '<u>l</u>' }] }], buyLater: [], counts: { now: 1, later: 0 } };
    draw({ list: hand });
    expect(el.querySelector('b, i, u')).toBeNull();
    expect(el.querySelector('[data-category]').textContent).toContain('<b>cat</b>');
  });
});

describe('unsynced warning', () => {
  test('a pending queue shows a warning naming the count and that checks live only on this phone', () => {
    draw({ queue: fakeQueue(['t1', 't3', 't4'], { age: 7200000 }) });
    const w = el.querySelector('[data-unsynced]');
    expect(w.textContent).toMatch(/3 .*not .*synced/i);
    expect(w.textContent).toMatch(/only on this phone/i);
    expect(w.textContent).toMatch(/2 h/);
  });

  test('an empty queue shows no unsynced warning', () => {
    draw();
    expect(el.querySelector('[data-unsynced]')).toBeNull();
  });

  test.each([[-5 * 60000], [NaN], [Infinity], [undefined], ['x']])('a bad age (%s) never reaches the screen', (age) => {
    draw({ queue: fakeQueue(['t3'], { age }) });
    const text = el.querySelector('[data-unsynced]').textContent;
    expect(text).not.toMatch(/-|NaN|Infinity|undefined/);
    expect(text).toMatch(/1 check .*not .*synced/i);
  });

  test('a throwing queue.ageMs does not break the screen', () => {
    const q = { ...fakeQueue(['t3']), ageMs: () => { throw new Error('boom'); } };
    expect(() => draw({ queue: q })).not.toThrow();
    expect(el.querySelector('[data-unsynced]')).not.toBeNull();
  });
});

describe('refused writes are visible', () => {
  test('a refused tick says so, and the row stays unticked', () => {
    const q = fakeQueue();
    draw({ queue: q, onToggle: () => false });
    row('t3').click();
    const a = el.querySelector('[role="alert"]');
    expect(a.textContent).toMatch(/could not save/i);
    expect(a.textContent).toMatch(/Kosher salt/);
    expect(row('t3').getAttribute('aria-pressed')).toBe('false');
  });

  test('a refused untick says the item is still marked bought and still needed', () => {
    draw({ queue: fakeQueue(['t3']), onToggle: () => false });
    row('t3').click();
    const a = el.querySelector('[role="alert"]');
    expect(a.textContent).toMatch(/still .*(ticked|bought)/i);
    expect(row('t3').getAttribute('aria-pressed')).toBe('true');
  });

  test('the refusal message escapes the item name', () => {
    const list = { buyNow: [{ category: 'Pantry', items: [{ id: 'z', name: '<i>x</i>', store: 'market', label: null }] }], buyLater: [], counts: { now: 1, later: 0 } };
    draw({ list, onToggle: () => false });
    el.querySelector('[data-item="z"]').click();
    expect(el.querySelector('[role="alert"] i')).toBeNull();
  });

  test('the refusal notice survives a later successful tick and a filter change, until a tick succeeds', () => {
    const ids = ['t3'];
    const q = { list: () => ids.map((taskId) => ({ taskId, at: 1 })), has: (id) => ids.includes(id), ageMs: () => 0 };
    let allow = false;
    const state = {};
    const opts = { queue: q, state, onToggle: (id) => { if (allow) ids.push(id); return allow; }, onStoreChange: () => draw(opts) };
    draw(opts);
    row('t3').click(); // refused untick: row still ticked
    expect(el.querySelector('[role="alert"]').textContent).toMatch(/un-tick/i);
    el.querySelector('[data-filter="costco"]').click(); // redraw
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    row('t4').click(); // another refused write replaces it
    expect(el.querySelector('[role="alert"]').textContent).toMatch(/Laundry pods/);
    allow = true;
    row('t4').click();
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  test('an onToggle that returns nothing is not treated as saved', () => {
    draw({ onToggle: () => undefined });
    row('t3').click();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  test('a refused write while the unsynced warning is showing keeps both on screen', () => {
    draw({ queue: fakeQueue(['t1']), onToggle: () => false });
    row('t3').click();
    expect(el.querySelector('[data-unsynced]')).not.toBeNull();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(row('t3').getAttribute('aria-pressed')).toBe('false');
  });

  test('the staleness age is measured at each draw, not at the first paint', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
      const ids = [];
      const at = [];
      const q = { list: () => ids.map((taskId, i) => ({ taskId, at: at[i] })), has: (id) => ids.includes(id), ageMs: (n) => (ids.length ? n - Math.min(...at) : null) };
      draw({ queue: q, onToggle: (id) => { ids.push(id); at.push(Date.now()); return true; } });
      vi.setSystemTime(new Date('2026-12-05T13:00:00Z'));
      row('t3').click();
      vi.setSystemTime(new Date('2026-12-05T15:00:00Z'));
      row('t4').click();
      expect(el.querySelector('[data-unsynced]').textContent).toMatch(/2 h ago/);
    } finally { vi.useRealTimers(); }
  });

  test('a successful tick redraws from the queue with no alert', () => {
    const ids = [];
    const q = { list: () => ids.map((taskId) => ({ taskId, at: 1 })), has: (id) => ids.includes(id), ageMs: () => 0 };
    draw({ queue: q, onToggle: (id) => { ids.push(id); return true; } });
    row('t3').click();
    expect(row('t3').getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelector('[data-unsynced]')).not.toBeNull();
    expect(document.activeElement).toBe(row('t3'));
  });
});

// ---- shell wiring ----------------------------------------------------------------------------
const mem = (seed) => { const store = { ...seed }; return { read: (k) => (store[k] === undefined ? null : { value: store[k], savedAt: 1 }), write: (k, v) => { store[k] = v; return true; }, store }; };
const rawTasks = TASKS.map((x, i) => ({ ...x, section_id: i === 3 ? 'sec1' : null }));
const MEAL_TASKS = [{ id: 'm3', content: 'Harbour Prawn Rice', description: '', due: { date: '2026-12-06' } }];
const client = (over = {}) => ({
  listProjects: async () => [{ id: 'p1', name: 'Meals' }, { id: 'p2', name: 'Grocery List' }],
  listTasks: async ({ projectId }) => (projectId === 'p2' ? rawTasks : MEAL_TASKS),
  listSections: async () => [{ id: 'sec1', name: 'Costco' }],
  ...over,
});
const memQueue = (refuse = false) => {
  let entries = [];
  return {
    list: () => entries, has: (id) => entries.some((e) => e.taskId === id),
    add: ({ taskId, op }) => { if (refuse) return false; entries = [...entries.filter((e) => e.taskId !== taskId), { taskId, op, at: Date.now() }]; return true; },
    remove: (id) => { if (refuse) return false; entries = entries.filter((e) => e.taskId !== id); return true; },
    ageMs: (n) => (entries.length ? n - Math.min(...entries.map((e) => e.at)) : null),
  };
};
const boot = (c = client(), queue = memQueue()) => {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const cache = mem({ [TOKEN_KEY]: 'tok' });
  return { root, cache, queue, shell: mountShell(root, { cache, queue, createClient: () => c, today: D('2026-12-01') }) };
};

describe('shop route', () => {
  test('ticking makes no client call at all', async () => {
    const calls = [];
    const spy = (name, f) => (...a) => { calls.push(name); return f(...a); };
    const c = client();
    const s = boot({ listProjects: spy('p', c.listProjects), listTasks: spy('t', c.listTasks), listSections: spy('s', c.listSections) });
    await s.shell.go('shop');
    const before = calls.length;
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    s.root.querySelector('[data-item="t3"]').click();
    s.root.querySelector('[data-item="t3"]').click();
    s.root.querySelector('[data-filter="costco"]').click();
    vi.unstubAllGlobals();
    expect(calls.length).toBe(before);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('when the week cannot be loaded the list says day tags are unavailable', async () => {
    const c = client({ listProjects: async () => [{ id: 'p2', name: 'Grocery List' }] });
    const s = boot(c);
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-no-tags]').textContent).toMatch(/meals could not be loaded.*day tags/i);
  });

  test('with the week loaded there is no missing-tags notice', async () => {
    const s = boot();
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-no-tags]')).toBeNull();
  });

  test('a refusal notice survives a store-filter change in the shell', async () => {
    const s = boot(client(), memQueue(true));
    await s.shell.go('shop');
    s.root.querySelector('[data-item="t3"]').click();
    s.root.querySelector('[data-filter="costco"]').click();
    expect(s.root.querySelector('[role="alert"]')).not.toBeNull();
  });

  test('renders the grocery list and marks Shop as the current tab', async () => {
    const s = boot();
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-later]').textContent).toMatch(/shrimp/i);
    expect(s.root.querySelector('nav [aria-current="page"]').textContent).toBe('Shop');
  });

  test('the section names the store, so a section-only item gets a store badge', async () => {
    const s = boot();
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-item="t4"] [data-store]')).not.toBeNull();
  });

  test('ticking is instant, local, and lands in the queue', async () => {
    const s = boot();
    await s.shell.go('shop');
    s.root.querySelector('[data-item="t3"]').click();
    expect(s.queue.has('t3')).toBe(true);
    expect(s.root.querySelector('[data-item="t3"]').getAttribute('aria-pressed')).toBe('true');
    s.root.querySelector('[data-item="t3"]').click();
    expect(s.queue.has('t3')).toBe(false);
    expect(s.root.querySelector('[data-unsynced]')).toBeNull();
  });

  test('a refusing queue surfaces an alert and nothing renders as ticked', async () => {
    const s = boot(client(), memQueue(true));
    await s.shell.go('shop');
    s.root.querySelector('[data-item="t3"]').click();
    expect(s.root.querySelector('[role="alert"]').textContent).toMatch(/could not save/i);
    expect(s.root.querySelector('[data-item="t3"]').getAttribute('aria-pressed')).toBe('false');
  });

  test('changing the store filter regroups the list and keeps it for a redraw', async () => {
    const s = boot();
    await s.shell.go('shop');
    s.root.querySelector('[data-filter="costco"]').click();
    expect(s.root.querySelector('[data-item="t3"]')).not.toBeNull();
    expect(s.root.querySelector('[data-item="t1"]')).toBeNull();
    expect(s.root.querySelector('[data-store]')).toBeNull();
  });

  test('a failed fetch falls back to the saved list and says it is saved', async () => {
    const s = boot();
    await s.shell.go('shop');
    const off = client({ listProjects: async () => { throw new TypeError('offline'); } });
    const root = document.createElement('div');
    const again = mountShell(root, { cache: s.cache, queue: s.queue, createClient: () => off, today: D('2026-12-01') });
    await again.go('shop');
    expect(root.querySelector('[data-item="t3"]')).not.toBeNull();
    expect(root.textContent).toMatch(/saved list/i);
  });

  test('offline with nothing saved shows an error, not an all-done list', async () => {
    const s = boot(client({ listProjects: async () => { throw new TypeError('offline'); } }));
    await s.shell.go('shop');
    expect(s.root.querySelector('[role="alert"]')).not.toBeNull();
    expect(s.root.textContent).not.toMatch(/nothing left/i);
  });

  test('a stale shop paint cannot overwrite a newer route', async () => {
    const releases = [];
    const slow = client({ listTasks: ({ projectId }) => new Promise((r) => { releases.push(() => r(projectId === 'p2' ? rawTasks : MEAL_TASKS)); }) });
    const s = boot(slow);
    const first = s.shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    const second = s.shell.go('setup');
    releases.forEach((r) => r());
    await Promise.all([first, second]);
    expect(s.root.querySelector('[data-item]')).toBeNull();
  });
});

// A2: the shell's onToggle calls queue.has uncaught. A throwing queue used to let the exception
// escape the click listener, so no refusal was shown and the screen stopped responding to taps.
describe('a throwing queue does not freeze the shop', () => {
  const boom = () => ({
    list: () => [], ageMs: () => null,
    has: () => { throw new TypeError('corrupt entry'); },
    add: () => true, remove: () => true,
  });

  test('tapping a row says the tick could not be saved instead of throwing', async () => {
    const s = boot(client(), boom());
    await s.shell.go('shop');
    const r = s.root.querySelector('[data-item="t3"]');
    expect(() => r.click()).not.toThrow();
    expect(s.root.querySelector('[role="alert"]').textContent).toMatch(/could not save/i);
  });

  test('the screen still responds to a second tap', async () => {
    const s = boot(client(), boom());
    await s.shell.go('shop');
    s.root.querySelector('[data-item="t3"]').click();
    expect(() => s.root.querySelector('[data-item="t4"]').click()).not.toThrow();
    expect(s.root.querySelector('[role="alert"]').textContent).toMatch(/Laundry pods/);
  });
});

// B1: the shop had no cache-first paint. It awaited both loads and only consulted the grocery cache
// after a rejection, so the screen most likely to be used on a weak connection showed the previous
// route until the network resolved.
describe('the shop paints from cache first', () => {
  const slowClient = (releases) => client({
    listTasks: ({ projectId }) => new Promise((r) => { releases.push(() => r(projectId === 'p2' ? rawTasks : MEAL_TASKS)); }),
  });
  const remount = (s, c) => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    return { root, shell: mountShell(root, { cache: s.cache, queue: s.queue, createClient: () => c, today: D('2026-12-01') }) };
  };

  test('the saved list is on screen before the network resolves, labelled as refreshing', async () => {
    const s = boot();
    await s.shell.go('shop'); // warms the grocery and week caches
    const releases = [];
    const again = remount(s, slowClient(releases));
    const p = again.shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    expect(again.root.querySelector('[data-item="t3"]')).not.toBeNull();
    expect(again.root.querySelector('[data-refreshing]')).not.toBeNull();
    expect(again.root.textContent).toMatch(/refreshing/i);
    expect(again.root.textContent).not.toMatch(/could not reach/i);
    releases.forEach((r) => r());
    await p;
    expect(again.root.querySelector('[data-refreshing]')).toBeNull();
  });

  test('the cache-first paint carries the day-and-meal labels from the saved week', async () => {
    const s = boot();
    await s.shell.go('shop');
    const releases = [];
    const again = remount(s, slowClient(releases));
    const p = again.shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    expect(again.root.querySelector('[data-item="t2"] [data-label]').textContent).toBe('Sun · Harbour Prawn Rice');
    releases.forEach((r) => r());
    await p;
  });

  test('with nothing saved there is no cache-first paint and no refreshing notice', async () => {
    const releases = [];
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const cache = mem({ [TOKEN_KEY]: 'tok' });
    const shell = mountShell(root, { cache, queue: memQueue(), createClient: () => slowClient(releases), today: D('2026-12-01') });
    const p = shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector('[data-item]')).toBeNull();
    expect(root.querySelector('[data-refreshing]')).toBeNull();
    releases.forEach((r) => r());
    await p;
  });
});

// D7: one listProjects round trip per shop visit, not two.
test('the shop route looks the projects up once per visit', async () => {
  let projectCalls = 0;
  const c = client({ listProjects: async () => { projectCalls++; return [{ id: 'p1', name: 'Meals' }, { id: 'p2', name: 'Grocery List' }]; } });
  const s = boot(c);
  await s.shell.go('shop');
  expect(projectCalls).toBe(1);
  expect(s.root.querySelector('[data-item="t3"]')).not.toBeNull();
});

// A3: the unsynced count could only grow. A tick is removable only by tapping its row, but rows come
// from Todoist, which excludes completed tasks -- so the moment the other adult checks an item off,
// or next week's plan brings new ids, the entry is orphaned for ever and the banner counts something
// the user cannot see or clear.
describe('orphaned ticks are forgotten on a fresh fetch', () => {
  const seeded = (ids) => {
    let entries = ids.map((taskId) => ({ taskId, op: 'complete', at: 1 }));
    return {
      list: () => entries,
      has: (id) => entries.some((e) => e.taskId === id),
      add: ({ taskId, op }) => { entries = [...entries.filter((e) => e.taskId !== taskId), { taskId, op, at: Date.now() }]; return true; },
      remove: (id) => { entries = entries.filter((e) => e.taskId !== id); return true; },
      ageMs: (n) => (entries.length ? n - Math.min(...entries.map((e) => e.at)) : null),
    };
  };

  test('a tick whose task is gone from the grocery project is dropped', async () => {
    const q = seeded(['t3', 'gone-last-week', 'also-gone']);
    const s = boot(client(), q);
    await s.shell.go('shop');
    expect(q.list().map((e) => e.taskId)).toEqual(['t3']);
    expect(s.root.querySelector('[data-unsynced]').textContent).toMatch(/1 check is not synced/i);
  });

  test('a tick matching a fetched task survives', async () => {
    const q = seeded(['t1', 't4']);
    const s = boot(client(), q);
    await s.shell.go('shop');
    expect(q.list().map((e) => e.taskId).sort()).toEqual(['t1', 't4']);
  });

  test('forgetting a tick sends nothing: no client call and no fetch', async () => {
    const calls = [];
    const c = client();
    const spied = {
      listProjects: (...a) => { calls.push('projects'); return c.listProjects(...a); },
      listTasks: (...a) => { calls.push('tasks'); return c.listTasks(...a); },
      listSections: (...a) => { calls.push('sections'); return c.listSections(...a); },
    };
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const s = boot(spied, seeded(['gone']));
    await s.shell.go('shop');
    vi.unstubAllGlobals();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(calls.filter((x) => x !== 'projects' && x !== 'tasks' && x !== 'sections')).toEqual([]);
  });

  test('the stale, offline path prunes nothing', async () => {
    const q = seeded(['t3', 'gone-last-week']);
    const s = boot(client(), q);
    await s.shell.go('shop'); // warm the cache with a successful fetch...
    q.add({ taskId: 'gone-last-week', op: 'complete' }); // ...then put the orphan back
    const off = client({ listProjects: async () => { throw new TypeError('offline'); } });
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const again = mountShell(root, { cache: s.cache, queue: q, createClient: () => off, today: D('2026-12-01') });
    await again.go('shop');
    expect(root.textContent).toMatch(/saved list/i);
    expect(q.list().map((e) => e.taskId).sort()).toEqual(['gone-last-week', 't3']);
  });

  test('a missing grocery project prunes nothing: a rename is not an empty project', async () => {
    const q = seeded(['t3', 'gone-last-week']);
    const c = client({ listProjects: async () => [{ id: 'p1', name: 'Meals' }] });
    const s = boot(c, q);
    await s.shell.go('shop');
    expect(q.list().map((e) => e.taskId).sort()).toEqual(['gone-last-week', 't3']);
  });

  test('a queue that throws while being pruned does not break the screen', async () => {
    const q = { ...seeded(['gone']), remove: () => { throw new TypeError('storage gone'); } };
    const s = boot(client(), q);
    await expect(s.shell.go('shop')).resolves.toBeUndefined();
    expect(s.root.querySelector('[data-item="t3"]')).not.toBeNull();
  });
});

// The cache-first paint put a list on screen before the auth failure is known, so check the 401
// still wins: a rejected token must never leave a saved list looking current.
describe('a 401 on the shop route', () => {
  test('replaces the cache-first paint with the setup screen and keeps the token', async () => {
    const s = boot();
    await s.shell.go('shop'); // warm the caches
    const { TodoistAuthError } = await import('../src/todoist/client.js');
    const dead = client({ listProjects: async () => { throw new TodoistAuthError(401, ''); } });
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const again = mountShell(root, { cache: s.cache, queue: s.queue, createClient: () => dead, today: D('2026-12-01') });
    await again.go('shop');
    expect(root.querySelector('input')).not.toBeNull();
    expect(root.textContent).toMatch(/sign in again/i);
    expect(root.querySelector('[data-item]')).toBeNull();
    expect(root.textContent).not.toMatch(/nothing left/i);
    expect(s.cache.store[TOKEN_KEY]).toBe('tok');
  });

  test('prunes nothing: the fetch never told us what is in the project', async () => {
    const q = memQueue();
    q.add({ taskId: 'gone', op: 'complete' });
    const s = boot(client(), q);
    const { TodoistAuthError } = await import('../src/todoist/client.js');
    const dead = client({ listProjects: async () => { throw new TodoistAuthError(401, ''); } });
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    await mountShell(root, { cache: s.cache, queue: q, createClient: () => dead, today: D('2026-12-01') }).go('shop');
    expect(q.list().map((e) => e.taskId)).toEqual(['gone']);
  });
});
