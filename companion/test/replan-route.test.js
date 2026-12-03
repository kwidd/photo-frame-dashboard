import { beforeEach, describe, expect, test } from 'vitest';
import { mountShell, normaliseRoute, TOKEN_KEY } from '../src/app/shell.js';
import { renderReading } from '../src/views/meal.js';
import { FIXTURES } from './fixtures/recipes.js';

const mem = (seed) => { const store = { ...seed }; return { read: (k) => (store[k] === undefined ? null : { value: store[k], savedAt: 1 }), write: (k, v) => { store[k] = v; return true; }, store }; };
const due = (d) => ({ date: d });
// Week Mon 2026-11-30 .. Sun 2026-12-06; today is Tuesday 2026-12-01.
const tasks = [
  { id: 'tue', content: 'Harbour Bean Tray', description: FIXTURES.cooksDouble, due: due('2026-12-01'), section_id: 's1' },
  { id: 'thu', content: 'Thursday Bean Pie', description: FIXTURES.remix, due: due('2026-12-03'), section_id: 's1' },
  { id: 'wed', content: 'Flatbread Night', description: FIXTURES.urlFirst, due: due('2026-12-02'), section_id: 's1' },
];
const client = { listProjects: async () => [{ id: 'p1', name: 'Meals' }], listTasks: async () => tasks, listSections: async () => [{ id: 's1', name: 'Dinner' }] };

function setup({ token = 'tok', client: c = client, proposeRepair, createWriter } = {}) {
  const root = document.createElement('div');
  const cache = mem(token ? { [TOKEN_KEY]: token } : {});
  const opts = { cache, createClient: () => c, today: new Date(2026, 11, 1) };
  if (proposeRepair) opts.proposeRepair = proposeRepair;
  if (createWriter) opts.createWriter = createWriter;
  return { root, cache, shell: mountShell(root, opts) };
}

beforeEach(() => { window.location.hash = ''; });

describe('replan route', () => {
  test('normaliseRoute accepts replan/<id> and nothing looser', () => {
    expect(normaliseRoute('#replan/tue')).toBe('replan/tue');
    expect(normaliseRoute('replan/')).toBe('week');
    expect(normaliseRoute('replan/a/b')).toBe('week');
  });

  test('the reading view offers a way to say tonight is not happening', () => {
    const el = document.createElement('div');
    renderReading(el, { meal: { id: 'tue', title: 'Harbour Bean Tray', recipe: { ok: false, raw: 'x' } } });
    expect(el.querySelector('[data-not-happening]').getAttribute('href')).toBe('#replan/tue');
  });

  test('an id with awkward characters is encoded into the control', () => {
    const el = document.createElement('div');
    renderReading(el, { meal: { id: 'a/b c', title: 'T', recipe: { ok: false, raw: 'x' } } });
    expect(el.querySelector('[data-not-happening]').getAttribute('href')).toBe('#replan/a%2Fb%20c');
  });

  test('the replan route renders a preview built from the week', async () => {
    const s = setup();
    await s.shell.go('replan/tue');
    expect(s.root.querySelector('[data-change]')).not.toBeNull();
    expect(s.root.querySelector('[data-said]').textContent).toMatch(/Harbour Bean Tray/);
  });

  test('proposeRepair is injectable, so the Worker can supply the repair later', async () => {
    let got = null;
    const s = setup({ proposeRepair: (arg) => { got = arg; return { ok: false, problems: ['from the seam'], moves: [], holds: [], checks: [], out: null }; } });
    await s.shell.go('replan/tue');
    expect(got.changedId).toBe('tue');
    expect(s.root.textContent).toMatch(/from the seam/);
  });

  test('a proposeRepair that throws shows a cannot-apply screen, not an exception', async () => {
    const s = setup({ proposeRepair: () => { throw new Error('boom'); } });
    await s.shell.go('replan/tue');
    expect(s.root.querySelector('[data-problems]')).not.toBeNull();
    expect(s.root.querySelector('[data-approve]')).toBeNull();
  });

  test('an unknown meal id says so rather than rendering an empty preview', async () => {
    const s = setup();
    await s.shell.go('replan/nope');
    expect(s.root.textContent).toMatch(/not in this week/i);
    expect(s.root.querySelector('[data-change]')).toBeNull();
  });

  test('a malformed escape in the hash does not throw', async () => {
    const s = setup();
    await s.shell.go('replan/%E0%A4%A');
    expect(s.root.textContent).toMatch(/not in this week/i);
  });

  test('the injected writer factory is used, and approve writes nothing yet', async () => {
    const calls = [];
    let built = 0;
    const s = setup({ createWriter: () => { built += 1; return { setDueDate: async (...a) => { calls.push(a); return { ok: true }; } }; } });
    await s.shell.go('replan/tue');
    expect(built).toBe(1);
    s.root.querySelector('[data-approve]').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([]);
  });

  test('a stale replan paint cannot overwrite a newer route', async () => {
    const releases = [];
    const slow = { ...client, listTasks: () => new Promise((r) => { releases.push(() => r(tasks)); }) };
    const s = setup({ client: slow });
    const first = s.shell.go('replan/tue');
    await new Promise((r) => setTimeout(r, 0));
    const second = s.shell.go('shop');
    await new Promise((r) => setTimeout(r, 0));
    releases.forEach((f) => f());
    await Promise.all([first, second]);
    expect(s.root.querySelector('[data-no-grocery]')).not.toBeNull(); // the shop, not the stale preview
    expect(s.root.querySelector('[data-discard]')).toBeNull();
  });

  test('discard returns to the week and writes nothing', async () => {
    const calls = [];
    const s = setup({ createWriter: () => ({ setDueDate: async (...a) => { calls.push(a); return { ok: true }; } }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-discard]').click();
    expect(window.location.hash).toBe('#week');
    expect(calls).toEqual([]);
  });
});
