import { afterAll, describe, expect, test } from 'vitest';
import { CATEGORY_ORDER, categoryFor, groupList, storeFor } from '../src/grocery/group.js';

// Dates are local calendar dates throughout, and a negative-offset zone is what makes these pins
// discriminate: under a UTC reading a date-only string visibly shifts the weekday back a day.
//
// The zone MUST be set here, at module scope, and not in beforeAll. group.js's dayNumber reads a
// Date through getFullYear/getMonth/getDate, so it does consult the zone -- it is only
// zone-independent because the fixtures below are constructed and then read in the same zone.
// MEALS and TASKS are built when this module loads, which is before any beforeAll runs, so setting
// the zone in a hook builds them in the container's zone and reads them in this one. That shifts
// every date back a day: it turns 'Sun · Harbour Prawn Rice' into 'Sat', and flips two horizon
// decisions. Tried, and it fails four tests.
//
// What was actually wrong was never restoring it: at module scope with no afterAll the zone leaked
// into whichever file the worker ran next, a latent order-dependent flake. So it is set here and
// restored there.
const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = 'America/Los_Angeles';
afterAll(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const recipe = (names) => ({ ok: true, ingredients: names.map((name) => ({ name, qty: null })) });
const MEALS = [
  { id: 'm1', title: 'Cauliflower tray bake', date: D('2026-12-01'), recipe: recipe(['Cauliflower, cut small', 'Kosher salt']) },
  { id: 'm2', title: 'Midweek stew', date: D('2026-12-03'), recipe: recipe(['Leeks, sliced']) },
  { id: 'm3', title: 'Harbour Prawn Rice', date: D('2026-12-06'), recipe: recipe(['Peeled raw shrimp', 'Basmati rice']) },
];
const t = (id, content, extra = {}) => ({ id, content, description: '', labels: ['costco'], ...extra });
const TASKS = [
  t('t1', 'Cauliflower (2 heads)', { description: 'for: m1 | perishable: true' }),
  t('t2', 'Peeled raw shrimp (1 lb)'),
  t('t3', 'Kosher salt'),
  t('t4', 'Laundry pods', { labels: ['grocer'] }),
  t('t5', 'Beef mince (1 lb)', { description: 'for: m3 | perishable: true' }),
];
const DUPLICATE_LEMONS = [t('a', 'Lemon'), t('b', 'Lemon')];
const run = (extra = {}) => groupList({ tasks: TASKS, meals: MEALS, today: D('2026-12-01'), ...extra });
const nowItems = (g) => g.buyNow.flatMap((c) => c.items);

test('a perishable needed beyond the horizon goes to buyLater', () => {
  expect(run({ horizonDays: 2 }).buyLater.map((i) => i.name)).toContain('Peeled raw shrimp (1 lb)');
});

test('a perishable needed inside the horizon stays in buyNow', () => {
  expect(nowItems(run()).map((i) => i.name)).toContain('Cauliflower (2 heads)');
});

test('the horizon is counted in calendar days, inclusive at the edge', () => {
  const leeks = [t('x', 'Leeks', { description: 'for: m2 | perishable: true' })]; // needed Dec 3
  const at = (today, horizonDays) => groupList({ tasks: leeks, meals: MEALS, today: D(today), horizonDays }).counts;
  expect(at('2026-12-01', 2)).toEqual({ now: 1, later: 0 });
  expect(at('2026-12-01', 1)).toEqual({ now: 0, later: 1 });
  expect(at('2026-11-30', 2)).toEqual({ now: 0, later: 1 });
});

// 2026 US DST: spring forward 2026-03-08 (a 23h day), fall back 2026-11-01 (a 25h day). Crossing
// the autumn change, Nov 1 -> Nov 3 is 49 raw hours, so a raw-millisecond difference reads it as
// beyond a 2-day horizon; only this direction bites. Spring (47 raw hours) cannot discriminate
// against raw or floored arithmetic, so it is kept as a regression pin only.
describe('the horizon is calendar days across a DST change', () => {
  const need = (date) => [{ id: 'm', title: 'Fish night', date, recipe: recipe(['Spinach']) }];
  const counts = (today, date, horizonDays) =>
    groupList({ tasks: [t('x', 'Spinach')], meals: need(date), today, horizonDays }).counts;
  test('autumn: two calendar days out is inside a 2-day horizon', () => {
    expect(counts(D('2026-11-01'), D('2026-11-03'), 2)).toEqual({ now: 1, later: 0 });
    expect(counts(D('2026-11-01'), D('2026-11-04'), 2)).toEqual({ now: 0, later: 1 });
  });
  test('spring: two calendar days out is beyond a 1-day horizon and inside a 2-day one (pin)', () => {
    expect(counts(D('2026-03-07'), D('2026-03-09'), 2)).toEqual({ now: 1, later: 0 });
    expect(counts(D('2026-03-07'), D('2026-03-09'), 1)).toEqual({ now: 0, later: 1 });
  });
});

test('a pantry item always stays in buyNow', () => {
  const salt = nowItems(run()).find((i) => i.name === 'Kosher salt');
  expect(salt).toBeDefined();
  expect(run().buyLater.map((i) => i.name)).not.toContain('Kosher salt');
});

test('a dated fresh item carries a day-and-meal label', () => {
  const later = run().buyLater;
  expect(later.find((i) => i.name.startsWith('Peeled raw shrimp')).label).toBe('Sun · Harbour Prawn Rice');
});

test('a fresh item kept in buyNow is labelled too', () => {
  expect(nowItems(run()).find((i) => i.id === 't1').label).toBe('Tue · Cauliflower tray bake');
});

test('a pantry item carries no label', () => {
  expect(nowItems(run()).find((i) => i.name === 'Kosher salt').label).toBeNull();
});

test('buyNow groups are ordered by the category order and omit empty ones', () => {
  expect(run().buyNow.map((g) => g.category)).toEqual(['Produce', 'Pantry', 'Household']);
  const all = groupList({
    tasks: [t('1', 'Laundry pods'), t('2', 'Beef mince'), t('3', 'Kosher salt'), t('4', 'Fresh basil')],
    meals: MEALS, today: D('2026-12-01'),
  });
  expect(all.buyNow.map((g) => g.category)).toEqual(CATEGORY_ORDER);
  expect(CATEGORY_ORDER).toEqual(['Produce', 'Meat', 'Pantry', 'Household']);
});

test('a store filter narrows both sections', () => {
  const g = run({ store: 'costco' });
  expect(nowItems(g).every((i) => i.store === 'costco')).toBe(true);
  expect(g.buyLater.every((i) => i.store === 'costco')).toBe(true);
  expect(nowItems(g).map((i) => i.id)).not.toContain('t4');
  expect(run().counts.now).toBe(g.counts.now + 1);
});

describe('store comes from the section or any label', () => {
  const ids = (g) => nowItems(g).map((i) => i.id);
  const costco = (tasks) => groupList({ tasks, meals: MEALS, today: D('2026-12-01'), store: 'costco' });
  test('section only', () => {
    expect(ids(costco([{ id: 's', content: 'Olive oil', labels: [], sectionName: '@Costco' }]))).toEqual(['s']);
  });
  test('label only', () => {
    expect(ids(costco([{ id: 'l', content: 'Olive oil', labels: ['Costco'] }]))).toEqual(['l']);
  });
  test('both appear once', () => {
    const g = costco([{ id: 'b', content: 'Olive oil', labels: ['costco'], sectionName: '@Costco' }]);
    expect(ids(g)).toEqual(['b']);
    expect(g.counts.now).toBe(1);
  });
  test('neither is the default store and is excluded by the costco filter', () => {
    const task = { id: 'n', content: 'Olive oil', labels: [] };
    expect(storeFor(task)).toBe('market');
    expect(ids(costco([task]))).toEqual([]);
    expect(ids(groupList({ tasks: [task], meals: MEALS, today: D('2026-12-01'), store: 'market' }))).toEqual(['n']);
  });
  test('a store section never becomes a category', () => {
    const g = groupList({ tasks: [{ id: 'c', content: 'Olive oil', labels: [], sectionName: '@Costco' }], meals: MEALS, today: D('2026-12-01') });
    expect(g.buyNow.map((c) => c.category)).toEqual(['Pantry']);
  });
});

test('counts match the items returned', () => {
  const g = run();
  expect(g.counts).toEqual({ now: nowItems(g).length, later: g.buyLater.length });
});

test('two items with the same name stay as two items', () => {
  const g = groupList({ tasks: DUPLICATE_LEMONS, meals: MEALS, today: D('2026-12-01') });
  expect(g.counts.now).toBe(2);
  expect(nowItems(g).map((i) => i.id)).toEqual(['a', 'b']);
});

// A date-only string for today must be read as local. Under a UTC reading in this negative-offset
// zone '2026-12-01' is the evening of Nov 30, putting the Dec 3 need 3 days out and deferring it.
test('a date-only string for today is read as local, not UTC', () => {
  const leeks = [t('x', 'Leeks', { description: 'for: m2 | perishable: true' })];
  expect(groupList({ tasks: leeks, meals: MEALS, today: '2026-12-01', horizonDays: 2 }).counts).toEqual({ now: 1, later: 0 });
  expect(groupList({ tasks: leeks, meals: MEALS, today: '2026-11-30', horizonDays: 2 }).counts).toEqual({ now: 0, later: 1 });
});

test('an item with no needs is buyNow whatever its perishable flag', () => {
  const g = groupList({ tasks: [t('x', 'Fresh basil', { description: 'for: gone | perishable: true' })], meals: MEALS, today: D('2026-12-01') });
  expect(g.counts).toEqual({ now: 1, later: 0 });
  expect(nowItems(g)[0].label).toBeNull();
});

test('an unknown, non-perishable item matching a far meal is never deferred', () => {
  const g = groupList({ tasks: [t('x', 'Leeks')], meals: [{ id: 'm9', title: 'Far leek pie', date: D('2026-12-20'), recipe: recipe(['Leeks']) }], today: D('2026-12-01') });
  expect(g.counts).toEqual({ now: 1, later: 0 });
});

test('a frozen item needed later stays in buyNow', () => {
  const meals = [{ id: 'm9', title: 'Far pie', date: D('2026-12-20'), recipe: recipe(['Frozen shrimp']) }];
  const g = groupList({ tasks: [t('x', 'Frozen shrimp')], meals, today: D('2026-12-01') });
  expect(g.counts).toEqual({ now: 1, later: 0 });
});

test('a perishable needed by two meals is deferred only if the earliest need is beyond the horizon', () => {
  const meals = [
    { id: 'a', title: 'Soon', date: D('2026-12-02'), recipe: recipe(['Spinach']) },
    { id: 'b', title: 'Later', date: D('2026-12-09'), recipe: recipe(['Spinach']) },
  ];
  const g = groupList({ tasks: [t('x', 'Spinach')], meals, today: D('2026-12-01') });
  expect(g.counts).toEqual({ now: 1, later: 0 });
  expect(nowItems(g)[0].label).toBe('Wed · Soon');
});

test('the store filter is normalised like storeFor', () => {
  const ids = (store) => nowItems(run({ store })).map((i) => i.id);
  expect(ids('@Costco')).toEqual(ids('costco'));
  expect(ids(' Costco ')).toEqual(ids('costco'));
  expect(ids('costco').length).toBeGreaterThan(0);
});

describe('categoryFor', () => {
  test('is derived from keywords', () => {
    expect(categoryFor({ content: 'Peeled raw shrimp' })).toBe('Meat');
    expect(categoryFor({ content: 'Fresh basil' })).toBe('Produce');
    expect(categoryFor({ content: 'Basmati rice' })).toBe('Pantry');
    expect(categoryFor({ content: 'Paper towels' })).toBe('Household');
  });
});

describe('never throws', () => {
  test.each([
    [{}], [{ tasks: null, meals: null }], [{ tasks: 'x', meals: 4 }],
    [{ tasks: [null, undefined, {}, { id: 'z' }, 7], meals: MEALS }],
    [{ tasks: TASKS, meals: MEALS }], [{ tasks: TASKS, meals: MEALS, today: 'garbage' }],
    [{ tasks: TASKS, meals: MEALS, horizonDays: 'x', store: 5 }],
  ])('%j', (input) => {
    const g = groupList(input);
    expect(Array.isArray(g.buyNow)).toBe(true);
    expect(Array.isArray(g.buyLater)).toBe(true);
    expect(typeof g.counts.now).toBe('number');
  });
  test('called with no argument', () => { expect(() => groupList()).not.toThrow(); });
});

// --- A weekday alone stops being unambiguous past seven days ---
// The week model now hands the shop meals up to a fortnight ahead, so a label can name a day that
// occurs twice in the list's own span. "Sat" next to this Saturday's items is a guess, not a fact.
describe('labels for meals more than a week out', () => {
  const FAR_MEALS = [
    { id: 'f1', title: 'Soon bake', date: D('2026-12-07'), recipe: recipe(['Cod fillets']) },        // today +6
    { id: 'f2', title: 'Border bake', date: D('2026-12-08'), recipe: recipe(['Halibut steaks']) },   // today +7
    { id: 'f3', title: 'Later bake', date: D('2026-12-10'), recipe: recipe(['Sea bass fillets']) },  // today +9
  ];
  const FAR_TASKS = [t('x1', 'Cod fillets (1 lb)'), t('x2', 'Halibut steaks (2)'), t('x3', 'Sea bass fillets (2)')];
  const far = () => groupList({ tasks: FAR_TASKS, meals: FAR_MEALS, today: D('2026-12-01') });
  const labelOf = (name) => far().buyLater.find((i) => i.name.startsWith(name)).label;

  test('six days out keeps the bare weekday', () => {
    expect(labelOf('Cod fillets')).toBe('Mon · Soon bake');
  });

  test('exactly seven days out is marked as next week', () => {
    expect(labelOf('Halibut steaks')).toBe('next Tue · Border bake');
  });

  test('nine days out is marked as next week', () => {
    expect(labelOf('Sea bass fillets')).toBe('next Thu · Later bake');
  });
});
