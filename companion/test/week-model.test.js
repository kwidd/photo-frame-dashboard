import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { loadWeek, localDate, MEALS_PROJECT, GROCERY_PROJECT } from '../src/model/week.js';
import { findProjects, loadGroceryTasks } from '../src/model/projects.js';
import { renderWeek } from '../src/views/week.js';

const D = (s) => localDate(s);

const makeRecipe = (title, extra = '') =>
  `${title}\nCoastal · 500 kcal · 30 g protein · 10 g fat · 50 g carbs\nActive 10 min · Total 20 min\n${extra}\n\nINGREDIENTS\n• Rice — 1 cup\n\nSTEPS\n1. Cook.`;

const TASKS = [
  { id: 'a', section_id: 'sd', content: 'Lemon roast chicken', description: makeRecipe('Lemon roast chicken', 'Makes: Chicken pie'), due: { date: '2026-12-01', timezone: null } },
  { id: 'b', section_id: 'sd', content: 'Pumpkin soup', description: makeRecipe('Pumpkin soup'), due: { date: '2026-12-02', timezone: null } },
  { id: 'c', section_id: 'sd', content: 'Chicken pie', description: makeRecipe('Chicken pie', 'Uses leftovers from: Pumpkin soup'), due: { date: '2026-12-03', timezone: null } },
  { id: 'lib', content: 'Library dish', description: makeRecipe('Library dish'), due: null },
  { id: 'far', content: 'Next week dish', description: '', due: { date: '2026-12-09', timezone: null } },
];

const PROJECTS = [{ id: 'p1', name: MEALS_PROJECT }, { id: 'p2', name: GROCERY_PROJECT }];

function fakeClient(tasks, { fail = null } = {}) {
  const calls = [];
  return {
    calls,
    listProjects: async () => { calls.push('projects'); if (fail) throw fail; return PROJECTS; },
    listTasks: async ({ projectId }) => { calls.push(`tasks:${projectId}`); if (fail) throw fail; return projectId === 'p1' ? tasks : []; },
    listSections: async () => [{ id: 'sd', name: 'Dinner' }, { id: 'sb', name: 'Breakfast' }],
  };
}

function memCache(seed = {}) {
  const store = { ...seed };
  return {
    read: (k) => (k in store ? { value: store[k], savedAt: 1 } : null),
    write: (k, v) => { store[k] = v; return true; },
    store,
  };
}

describe('loadWeek', () => {
  test('groups dated meals into seven days from Monday', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: D('2026-12-01') });
    expect(w.days).toHaveLength(7);
    expect(w.days[0].date.getDay()).toBe(1);
    expect(w.days[1].meals.map((m) => m.id)).toEqual(['a']);
    expect(w.days.flatMap((d) => d.meals)).toHaveLength(3); // undated library and next week excluded
    expect(w.stale).toBe(false);
  });

  test('a Sunday belongs to the week that started the Monday before', async () => {
    const w = await loadWeek({ client: fakeClient([]), cache: memCache(), today: D('2026-12-06') });
    expect(w.days[0].date.getDate()).toBe(30);
    expect(w.days[6].date.getDate()).toBe(6);
  });

  test('keeps the task name on the meal and parses its recipe', async () => {
    const w = await loadWeek({ client: fakeClient([{ ...TASKS[0], description: 'https://example.com/r\nINGREDIENTS\n• x\nSTEPS\n1. y' }]), cache: memCache(), today: D('2026-12-01') });
    const m = w.days[1].meals[0];
    expect(m.recipe.title).toBeNull();
    expect(m.content).toBe('Lemon roast chicken');
    expect(m.title).toBe('Lemon roast chicken');
  });

  test('attaches parsed recipes and chain edges', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: D('2026-12-01') });
    expect(w.days[1].meals[0].recipe.ok).toBe(true);
    expect(w.edges).toHaveLength(2);
  });

  test('discovers projects by name, not id', async () => {
    const client = fakeClient(TASKS);
    await loadWeek({ client, cache: memCache(), today: D('2026-12-01') });
    expect(client.calls).toEqual(['projects', 'tasks:p1']);
  });

  test('a missing Meals project yields an empty week, not a throw', async () => {
    const client = { ...fakeClient(TASKS), listProjects: async () => [] };
    const w = await loadWeek({ client, cache: memCache(), today: D('2026-12-01') });
    expect(w.days.flatMap((d) => d.meals)).toHaveLength(0);
    expect(w.problems.join(' ')).toMatch(/Meals/);
  });

  test('a network failure serves the cache and marks the week stale', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('offline') }), cache, today: D('2026-12-01') });
    expect(w.stale).toBe(true);
    expect(w.days.some((d) => d.meals.length)).toBe(true);
    expect(w.edges).toHaveLength(2);
  });

  test('a network failure with an empty cache yields seven empty days, not a throw', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('offline') }), cache: memCache(), today: D('2026-12-01') });
    expect(w.stale).toBe(true);
    expect(w.unavailable).toBe('offline');
    expect(w.days).toHaveLength(7);
    expect(w.days.every((d) => d.meals.length === 0)).toBe(true);
  });

  test('an auth error is rethrown, never swallowed into the cache path', async () => {
    const { TodoistAuthError } = await import('../src/todoist/client.js');
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    await expect(loadWeek({ client: fakeClient(TASKS, { fail: new TodoistAuthError(401, '') }), cache, today: D('2026-12-01') }))
      .rejects.toBeInstanceOf(TodoistAuthError);
  });

  test('a corrupt cache entry is treated as absent', async () => {
    const cache = memCache({ week: 'garbage' });
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('x') }), cache, today: D('2026-12-01') });
    expect(w.days).toHaveLength(7);
  });

  test('onCached receives the cached week before the network resolves', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const seen = [];
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01'), onCached: (w) => seen.push(w) });
    expect(seen).toHaveLength(1);
    expect(seen[0].days[1].meals).toHaveLength(1);
  });
});

describe('meal sections', () => {
  test('meals carry their section name and non-dinner meals stay on the week', async () => {
    const tasks = [...TASKS.slice(0, 1), { id: 'br', section_id: 'sb', content: 'Toast', description: '', due: { date: '2026-12-01' } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    expect(w.days[1].meals.map((m) => m.sectionName)).toEqual(['Dinner', 'Breakfast']);
  });

  test('a mixed-section week renders one row per day from Dinner only', async () => {
    const tasks = [];
    for (let d = 1; d <= 7; d++) {
      const date = `2026-12-0${d}`;
      tasks.push({ id: `d${d}`, section_id: 'sd', content: `Dinner ${d}`, description: '', due: { date } });
      tasks.push({ id: `b${d}`, section_id: 'sb', content: `Breakfast ${d}`, description: '', due: { date } });
    }
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    const el = document.createElement('div');
    renderWeek(el, w);
    expect(el.querySelectorAll('.day:not([data-next]) [data-meal]')).toHaveLength(6); // Mon 11-30 has none, Tue..Sun one each
    expect(el.querySelectorAll('[data-next] [data-meal]')).toHaveLength(1); // Mon 12-07 is next week
    expect(el.textContent).not.toMatch(/Breakfast \d/);
  });

  test('the cache keeps section names', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('x') }), cache, today: D('2026-12-01') });
    expect(w.days[1].meals[0].sectionName).toBe('Dinner');
  });
});

// localDate builds a Date from the string's parts, so it never consults the zone and these pass in
// every timezone. The zone is pinned anyway, and pinned to a negative-offset one, because that is
// what makes them a trap: the regression they guard against is someone reaching for
// `new Date(value)`, and that only shifts the weekday where the offset is negative. Decorative in
// the sense that today's code ignores it; load-bearing in the sense that without it the pin stops
// discriminating against the one mistake it exists to catch.
describe('due.date shapes', () => {
  const original = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
  afterAll(() => { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; });
  test('date-only value lands on its own weekday, not the one a UTC reading would give', () => {
    // new Date('2026-12-01') is midnight UTC = Monday 4pm in Los Angeles, which would be Monday.
    expect(localDate('2026-12-01').getDay()).toBe(2);
    expect(localDate('2026-12-01').getDate()).toBe(1);
  });

  test('floating datetime is reduced to local midnight with no time component', () => {
    const d = localDate('2026-12-01T18:30:00');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 1]);
    expect([d.getHours(), d.getMinutes()]).toEqual([0, 0]); // fails under new Date(string)
  });

  test('both shapes place a meal on the right day through loadWeek', async () => {
    const tasks = [
      { id: 'x', content: 'Date only', description: '', due: { date: '2026-12-06' } },
      { id: 'y', content: 'Datetime', description: '', due: { date: '2026-12-06T23:30:00', timezone: null } },
    ];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    expect(w.days[6].meals.map((m) => m.id).sort()).toEqual(['x', 'y']);
  });

  // The third shape: a zone-suffixed datetime, which names an instant rather than a calendar day.
  // 2026-12-03T07:00Z is 23:00 on Wednesday 2026-12-02 in Los Angeles, so its UTC day and its local
  // day are different days. Slicing the first ten characters gives the UTC day, which is the day
  // nobody in the household sees. This assertion is what stops the two below passing vacuously:
  // under TZ=UTC they would hold whichever reader the model used.
  const lateEvening = '2026-12-03T07:00:00.000Z';
  test('the pinned timezone really separates the UTC day from the local day', () => {
    const d = new Date(lateEvening);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 2]);
    expect(lateEvening.slice(0, 10)).toBe('2026-12-03');
  });

  test('a zone-suffixed datetime is read as its local day, not its UTC day', () => {
    const d = localDate(lateEvening);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 2]);
    expect([d.getHours(), d.getMinutes()]).toEqual([0, 0]);
  });

  // The whole point of one reader: the week view and the write client must agree about which night a
  // task is on. Disagreeing here means the app previews a change to Wednesday and POSTs a hold for
  // Thursday, then reports the mismatch as the partner having moved the dish.
  test('a zoned dinner lands on the local night in the week, not the UTC one', async () => {
    const tasks = [{ id: 'z', section_id: 'sd', content: 'Zoned dinner', description: '', due: { date: lateEvening } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    expect(w.days[2].meals.map((m) => m.id)).toEqual(['z']); // Wednesday
    expect(w.days[3].meals.map((m) => m.id)).toEqual([]); // not Thursday
  });

  test('an unreadable due value is still no day at all', () => {
    for (const bad of [undefined, null, 5, '', 'next tuesday', '2026-13-01', '2026-12-02T18:00:00+99:00']) {
      expect(localDate(bad)).toBeNull();
    }
  });
});

describe('projects and grocery sections', () => {
  test('findProjects matches by name and reports a missing one', async () => {
    const found = await findProjects({ listProjects: async () => PROJECTS });
    expect(found.meals.id).toBe('p1');
    expect(found.grocery.id).toBe('p2');
    const none = await findProjects({ listProjects: async () => [] });
    expect(none.meals).toBeNull();
  });

  test('loadGroceryTasks joins section names onto tasks', async () => {
    const client = {
      listProjects: async () => PROJECTS,
      listSections: async () => [{ id: 's1', name: '@Costco' }, { id: 's2', name: 'Other' }],
      listTasks: async () => [
        { id: 't1', content: 'Rice', section_id: 's1', labels: [] },
        { id: 't2', content: 'Milk', section_id: 's2', labels: [] },
        { id: 't3', content: 'Eggs', section_id: null, labels: [] },
        { id: 't4', content: 'Oil', section_id: null, labels: ['Costco'] },
      ],
    };
    const tasks = await loadGroceryTasks({ client });
    expect(tasks.map((t) => t.sectionName)).toEqual(['@Costco', 'Other', null, null]);
    const { groupList } = await import('../src/grocery/group.js');
    const g = groupList({ tasks, meals: [], today: new Date(2026, 11, 1), store: 'costco' });
    expect(g.buyNow.flatMap((c) => c.items.map((i) => i.id))).toEqual(['t1', 't4']); // t4 is label-only
  });

  test('loadGroceryTasks returns null (not []) when the project is missing', async () => {
    expect(await loadGroceryTasks({ client: { listProjects: async () => [] } })).toBeNull();
  });
});

const emptyDays = () => Array.from({ length: 7 }, (_, i) => ({ date: new Date(2026, 10, 30 + i), meals: [] }));

describe('renderWeek', () => {
  test('a week with no dated meals renders an empty state', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: [] });
    expect(el.textContent).toMatch(/no meals planned/i);
    expect(el.querySelectorAll('[data-meal]')).toHaveLength(0);
  });

  test('draws a chain note between dependent nights', () => {
    const days = emptyDays();
    const a = { id: 'a', sectionName: 'Dinner', title: 'Roast', content: 'Roast', date: days[1].date, recipe: null };
    const c = { id: 'c', sectionName: 'Dinner', title: 'Pie', content: 'Pie', date: days[3].date, recipe: null };
    days[1].meals.push(a); days[3].meals.push(c);
    const el = document.createElement('div');
    renderWeek(el, { days, edges: [{ fromId: 'a', toId: 'c', kind: 'cooks-double', note: 'x' }], stale: false, problems: [] });
    expect(el.querySelector('[data-chain]').textContent).toMatch(/needs this/i);
    expect(el.querySelectorAll('[data-meal]')).toHaveLength(2);
  });

  test('offline with nothing saved says so instead of an empty week', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: true, unavailable: 'offline', problems: [] });
    expect(el.textContent).toMatch(/nothing is saved/i);
    expect(el.textContent).not.toMatch(/no meals planned/i);
  });

  test('a missing Meals project is an error, not an empty week', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, unavailable: 'no-project', problems: [] });
    expect(el.textContent).toMatch(/meals project/i);
    expect(el.textContent).not.toMatch(/no meals planned/i);
  });

  test('escapes task names and shows a stale banner', () => {
    const days = emptyDays();
    days[0].meals.push({ id: 'z', sectionName: 'Dinner', title: '<img src=x>', content: '<img src=x>', date: days[0].date, recipe: null });
    const el = document.createElement('div');
    renderWeek(el, { days, edges: [], stale: true, problems: [] });
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toMatch(/saved/i);
  });
});

// A4: a renamed section, or a Meals project with no sections, used to render as a legitimately
// empty week -- "No meals planned this week" plus seven empty days.
describe('meals outside the Dinner section', () => {
  const sevenUntagged = () => {
    const days = emptyDays();
    days.forEach((d, i) => d.meals.push({
      id: `u${i}`, sectionName: null, title: `Meal ${i}`, content: `Meal ${i}`, date: d.date, recipe: null,
    }));
    return days;
  };

  test('says how many meals were found and that none is in the Dinner section', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: sevenUntagged(), edges: [], stale: false, problems: [] });
    expect(el.textContent).toMatch(/7 meals found, none in the Dinner section/i);
    expect(el.textContent).not.toMatch(/no meals planned/i);
    expect(el.querySelector('[data-no-dinner]')).not.toBeNull();
    expect(el.querySelector('[data-no-dinner]').getAttribute('role')).toBe('alert');
  });

  test('one untagged meal is reported in the singular', () => {
    const days = emptyDays();
    days[2].meals.push({ id: 'u', sectionName: 'Supper', title: 'X', content: 'X', date: days[2].date, recipe: null });
    const el = document.createElement('div');
    renderWeek(el, { days, edges: [], stale: false, problems: [] });
    expect(el.textContent).toMatch(/1 meal found, none in the Dinner section/i);
  });

  test('a genuinely empty week still reads as empty, not as a section problem', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: [] });
    expect(el.querySelector('[data-no-dinner]')).toBeNull();
    expect(el.textContent).toMatch(/no meals planned/i);
  });

  test('a week with a Dinner meal shows neither message', () => {
    const days = emptyDays();
    days[1].meals.push({ id: 'd', sectionName: 'Dinner', title: 'X', content: 'X', date: days[1].date, recipe: null });
    days[2].meals.push({ id: 'b', sectionName: 'Breakfast', title: 'Y', content: 'Y', date: days[2].date, recipe: null });
    const el = document.createElement('div');
    renderWeek(el, { days, edges: [], stale: false, problems: [] });
    expect(el.querySelector('[data-no-dinner]')).toBeNull();
    expect(el.textContent).not.toMatch(/no meals planned/i);
  });
});

// B4 follow-on: problems are surfaced now, so they have to be about recipes the app renders. The
// live Meals project holds 19 dated tasks outside the Dinner section; reporting their parse
// problems buried the ones a cook can act on under 57 notes no screen can even show.
describe('which recipes report problems', () => {
  test('a parse problem on a non-Dinner task is not reported', async () => {
    const tasks = [
      { id: 'd', section_id: 'sd', content: 'Dinner', description: makeRecipe('Dinner'), due: { date: '2026-12-01' } },
      { id: 'b', section_id: 'sb', content: 'Toast', description: 'not a recipe at all', due: { date: '2026-12-01' } },
    ];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    expect(w.problems.join(' ')).not.toMatch(/Toast/);
    expect(w.days[1].meals.map((m) => m.id)).toEqual(['d', 'b']); // still loaded on the week
  });

  test('a parse problem on a Dinner task is reported', async () => {
    const tasks = [{ id: 'd', section_id: 'sd', content: 'Mystery night', description: 'not a recipe at all', due: { date: '2026-12-01' } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    expect(w.problems).toContain('Mystery night: no INGREDIENTS block');
  });
});

// B1: loadWeek hardcoded stale:true on the cached paint, so the first paint of every visit claimed
// "Could not reach Todoist" for the whole duration of a request that had not failed.
describe('a cache-first paint is not a failure', () => {
  test('the cached paint is fromCache and not stale', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const seen = [];
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01'), onCached: (w) => seen.push(w) });
    expect(seen[0].stale).toBe(false);
    expect(seen[0].fromCache).toBe(true);
  });

  test('a fresh load is neither stale nor fromCache', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: D('2026-12-01') });
    expect(w).toMatchObject({ stale: false, fromCache: false });
  });

  test('a failed load that falls back to the cache is both stale and fromCache', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('offline') }), cache, today: D('2026-12-01') });
    expect(w).toMatchObject({ stale: true, fromCache: true, unavailable: null });
  });

  test('a failed load with nothing saved is stale but not fromCache', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('offline') }), cache: memCache(), today: D('2026-12-01') });
    expect(w).toMatchObject({ stale: true, fromCache: false, unavailable: 'offline' });
  });

  test('renderWeek says refreshing, not failed, for a cache-first paint', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, fromCache: true, problems: [] });
    expect(el.querySelector('[data-refreshing]')).not.toBeNull();
    expect(el.textContent).not.toMatch(/could not reach/i);
    expect(el.textContent).toMatch(/refreshing/i);
  });

  test('renderWeek still says the plan is saved and unreachable when it is', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: true, fromCache: true, problems: [] });
    expect(el.querySelector('[data-stale]')).not.toBeNull();
    expect(el.querySelector('[data-refreshing]')).toBeNull();
    expect(el.textContent).toMatch(/could not reach todoist/i);
  });
});

// D7: the shop route looked projects up twice per visit. Both loaders now take a resolved lookup.
describe('a hoisted project lookup', () => {
  test('loadWeek uses a lookup it is handed instead of calling listProjects', async () => {
    const c = fakeClient(TASKS);
    const w = await loadWeek({ client: c, cache: memCache(), today: D('2026-12-01'), projects: { meals: { id: 'p1' }, grocery: null } });
    expect(c.calls).not.toContain('projects');
    expect(w.days[1].meals).toHaveLength(1);
  });

  test('loadWeek accepts a promise of a lookup', async () => {
    const c = fakeClient(TASKS);
    const w = await loadWeek({ client: c, cache: memCache(), today: D('2026-12-01'), projects: Promise.resolve({ meals: { id: 'p1' } }) });
    expect(c.calls).not.toContain('projects');
    expect(w.days[1].meals).toHaveLength(1);
  });

  test('loadGroceryTasks uses a lookup it is handed', async () => {
    const calls = [];
    const c = {
      listProjects: async () => { calls.push('projects'); return PROJECTS; },
      listTasks: async () => [{ id: 'g1', content: 'Rice', section_id: null, labels: [] }],
      listSections: async () => [],
    };
    const tasks = await loadGroceryTasks({ client: c, projects: { meals: null, grocery: { id: 'p2' } } });
    expect(calls).toEqual([]);
    expect(tasks.map((t) => t.id)).toEqual(['g1']);
  });
});

// B4: `problems` was computed, threaded through four return paths and rendered nowhere.
describe('problems reach the screen', () => {
  test('the week view lists them behind a collapsed summary', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: ['Soup: no STEPS block', 'Pie: no nutrition line'] });
    const d = el.querySelector('[data-problems]');
    expect(d).not.toBeNull();
    expect(d.tagName).toBe('DETAILS');
    expect(d.open).toBe(false); // unobtrusive: collapsed until asked for
    expect(d.querySelector('summary').textContent).toMatch(/2 notes/i);
    expect([...d.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Soup: no STEPS block', 'Pie: no nutrition line']);
  });

  test('one problem reads in the singular, and none renders nothing', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: ['Soup: no STEPS block'] });
    expect(el.querySelector('[data-problems] summary').textContent).toMatch(/1 note\b/i);
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: [] });
    expect(el.querySelector('[data-problems]')).toBeNull();
  });

  test('a problem string is escaped, never interpolated as markup', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: ['<img src=x onerror=alert(1)>: no STEPS block'] });
    expect(el.querySelector('[data-problems] img')).toBeNull();
    expect(el.querySelector('[data-problems] li').textContent).toContain('<img src=x');
  });

  test('a missing or non-array problems field renders nothing', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: emptyDays(), edges: [], stale: false });
    expect(el.querySelector('[data-problems]')).toBeNull();
    renderWeek(el, { days: emptyDays(), edges: [], stale: false, problems: 'oops' });
    expect(el.querySelector('[data-problems]')).toBeNull();
  });

  test('a real parse failure travels from loadWeek to the screen', async () => {
    const tasks = [{ id: 'd', section_id: 'sd', content: 'Mystery night', description: 'not a recipe', due: { date: '2026-12-01' } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-01') });
    const el = document.createElement('div');
    renderWeek(el, w);
    expect(el.querySelector('[data-problems]').textContent).toMatch(/Mystery night: no INGREDIENTS block/);
  });
});

// --- Meals beyond the seven-day window, for grocery dating only ---
// The shop needs to know that an item is for a meal later than Sunday, or it cannot tell you to
// buy fish nearer the day. loadWeek already fetches and caches EVERY dated task in the project,
// so these cost no extra request -- build() was simply discarding them.
describe('upcoming meals past the week', () => {
  const TODAY = D('2026-12-01'); // Tuesday; the week runs Mon 2026-11-30 .. Sun 2026-12-06

  test('a meal after Sunday is returned in upcoming, and not in days', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: TODAY });
    expect(w.upcoming.map((m) => m.id)).toContain('far');
    expect(w.days.flatMap((d) => d.meals).map((m) => m.id)).not.toContain('far');
  });

  test('an upcoming meal carries its date and parsed recipe, like any other meal', async () => {
    const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: TODAY });
    const far = w.upcoming.find((m) => m.id === 'far');
    expect(far.date).toEqual(D('2026-12-09'));
    expect(far.title).toBe('Next week dish');
    expect(far.recipe).toBeTruthy();
  });

  test('upcoming is sorted by date and holds nothing from the current week or the past', async () => {
    const tasks = [
      ...TASKS,
      { id: 'soon', content: 'Sooner dish', description: '', due: { date: '2026-12-08', timezone: null } },
      { id: 'past', content: 'Last week dish', description: '', due: { date: '2026-11-24', timezone: null } },
    ];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: TODAY });
    expect(w.upcoming.map((m) => m.id)).toEqual(['soon', 'far']);
  });

  test('a meal far beyond the horizon is left out, so a weekday label cannot mean a month away', async () => {
    const tasks = [...TASKS, { id: 'distant', content: 'Much later dish', description: '', due: { date: '2027-02-01', timezone: null } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: TODAY });
    expect(w.upcoming.map((m) => m.id)).not.toContain('distant');
  });

  test('upcoming survives offline, because the cache already holds every dated task', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: TODAY });
    const offline = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('offline') }), cache, today: TODAY });
    expect(offline.stale).toBe(true);
    expect(offline.upcoming.map((m) => m.id)).toContain('far');
  });
});

describe('next week', () => {
  const dinner = (id, date, extra = '') => ({ id, section_id: 'sd', content: id, description: makeRecipe(id, extra), due: { date } });

  test('next Monday to Sunday is built from the meals after this Sunday', async () => {
    const tasks = [dinner('this', '2026-12-05'), dinner('mon', '2026-12-07'), dinner('sun', '2026-12-13'), dinner('after', '2026-12-14')];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-06') });
    expect(w.next.days).toHaveLength(7);
    expect(w.next.days[0].date.getDate()).toBe(7);
    expect(w.next.days[0].date.getDay()).toBe(1);
    expect(w.next.days[0].meals.map((m) => m.id)).toEqual(['mon']);
    expect(w.next.days[6].meals.map((m) => m.id)).toEqual(['sun']);
    expect(w.next.days.flatMap((d) => d.meals).map((m) => m.id)).not.toContain('after');
    expect(w.days.flatMap((d) => d.meals).map((m) => m.id)).toEqual(['this']);
  });

  test('next week keeps its own chain notes', async () => {
    const tasks = [dinner('Roast', '2026-12-08', 'Makes: Pie'), dinner('Pie', '2026-12-10')];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-06') });
    expect(w.edges).toEqual([]);
    expect(w.next.edges.map((e) => [e.fromId, e.toId])).toEqual([['Roast', 'Pie']]);
    const el = document.createElement('div');
    renderWeek(el, w);
    expect(el.querySelector('[data-next] [data-chain]').textContent).toMatch(/Pie on Thursday needs this/);
  });

  test('with no dinners next week, the view is this week alone', async () => {
    const tasks = [dinner('this', '2026-12-05'), { id: 'br', section_id: 'sb', content: 'Toast', description: '', due: { date: '2026-12-08' } }];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-06') });
    const el = document.createElement('div');
    renderWeek(el, w);
    expect(el.querySelector('[data-next]')).toBeNull();
    expect(el.querySelectorAll('.day')).toHaveLength(7);
  });

  test('once next week has a dinner, its days continue the list after Sunday, with no heading between', async () => {
    const tasks = [dinner('this', '2026-12-05'), dinner('mon', '2026-12-07')];
    const w = await loadWeek({ client: fakeClient(tasks), cache: memCache(), today: D('2026-12-06') });
    const el = document.createElement('div');
    renderWeek(el, w);
    const heads = [...el.querySelectorAll('.day h2')].map((h) => h.textContent);
    expect(heads).toHaveLength(14);
    expect(heads.slice(5, 9)).toEqual(['Saturday Dec 5', 'Sunday Dec 6', 'Monday Dec 7', 'Tuesday Dec 8']);
    expect(heads[13]).toBe('Sunday Dec 13');
    expect(el.querySelector('h1')).toBeNull();
    expect(el.querySelector('[data-next] [data-meal="mon"] a').getAttribute('href')).toBe('#meal/mon');
  });

  test('a week cached before next week existed still renders', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: [{ date: D('2026-12-05'), meals: [] }], edges: [], problems: [] });
    expect(el.querySelector('[data-next]')).toBeNull();
  });
});
