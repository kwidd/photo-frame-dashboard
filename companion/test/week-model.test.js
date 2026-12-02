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
    expect(el.querySelectorAll('[data-meal]')).toHaveLength(6); // Mon 11-30 has none, Tue..Sun one each
    expect(el.textContent).not.toMatch(/Breakfast \d/);
  });

  test('the cache keeps section names', async () => {
    const cache = memCache();
    await loadWeek({ client: fakeClient(TASKS), cache, today: D('2026-12-01') });
    const w = await loadWeek({ client: fakeClient(TASKS, { fail: new Error('x') }), cache, today: D('2026-12-01') });
    expect(w.days[1].meals[0].sectionName).toBe('Dinner');
  });
});

describe('due.date shapes', () => {
  const original = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles'; });
  afterAll(() => { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; });
  test('date-only value lands on its own weekday in a negative-offset zone', () => {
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

  test('loadGroceryTasks returns [] when the project is missing', async () => {
    expect(await loadGroceryTasks({ client: { listProjects: async () => [] } })).toEqual([]);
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
