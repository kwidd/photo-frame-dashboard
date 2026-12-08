import { beforeEach, describe, expect, test } from 'vitest';
import { mountShell, normaliseRoute, TOKEN_KEY } from '../src/app/shell.js';
import { DINNER_SECTION } from '../src/model/week.js';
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

// A fake Todoist whose `listTasks` reflects the writes, as the real one does. Every other client in
// this file hands back the same static array for ever, which is why a defect on the README's own
// first-real-write path survived six tests about that path: a hold clears the dish's due date, the
// week model drops any task with no `due`, so the refetched week no longer contains the meal the
// report belongs to. The due date is built from parts, never formatted off a full datetime.
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function liveTodoist(seed = tasks, { refuse = () => false } = {}) {
  const live = seed.map((t) => ({ ...t }));
  const calls = [];
  return {
    client: {
      listProjects: async () => [{ id: 'p1', name: 'Meals' }],
      listSections: async () => [{ id: 's1', name: 'Dinner' }],
      listTasks: async () => live.map((t) => ({ ...t })),
    },
    createWriter: () => ({
      setDueDate: async (a) => {
        calls.push(a);
        if (refuse(a, calls.length)) return { ok: false, reason: 'rejected' };
        const t = live.find((x) => x.id === a.taskId);
        if (!t) return { ok: false, reason: 'rejected' };
        t.due = a.date === null ? null : due(isoDay(a.date));
        return { ok: true };
      },
    }),
    live,
    calls,
  };
}

function setup({ token = 'tok', client: c = client, proposeRepair, createWriter } = {}) {
  const root = document.createElement('div');
  // No write capability is stored, and these tests do not need one: the shell refuses by handing
  // applyRepair a writer built `enabled: false`, and every writer injected below is a fake that has
  // no such guard. What the stored capability does is tested in replan-guard.test.js, against the
  // real writer. These tests are about what an approved repair does with the writer it is given.
  const cache = mem(token ? { [TOKEN_KEY]: token } : {});
  const opts = { cache, createClient: () => c, today: new Date(2026, 11, 1) };
  if (proposeRepair) opts.proposeRepair = proposeRepair;
  if (createWriter) opts.createWriter = createWriter;
  return { root, cache, shell: mountShell(root, opts) };
}

// One macrotask: every awaited step in the apply path is a resolved promise, so the whole run has
// drained by the time a timer fires.
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { window.location.hash = ''; });

describe('replan route', () => {
  test('normaliseRoute accepts replan/<id> and nothing looser', () => {
    expect(normaliseRoute('#replan/tue')).toBe('replan/tue');
    expect(normaliseRoute('replan/')).toBe('week');
    expect(normaliseRoute('replan/a/b')).toBe('week');
  });

  test('the reading view offers a way to say tonight is not happening', () => {
    const el = document.createElement('div');
    renderReading(el, { meal: { id: 'tue', sectionName: DINNER_SECTION, title: 'Harbour Bean Tray', recipe: { ok: false, raw: 'x' } } });
    expect(el.querySelector('[data-not-happening]').getAttribute('href')).toBe('#replan/tue');
  });

  test('a meal that is not a dinner offers no replan link', () => {
    const el = document.createElement('div');
    renderReading(el, { meal: { id: 'lun', sectionName: 'Lunch', title: 'Soup', recipe: { ok: false, raw: 'x' } } });
    expect(el.querySelector('[data-not-happening]')).toBeNull();
  });

  test('an id with awkward characters is encoded into the control', () => {
    const el = document.createElement('div');
    renderReading(el, { meal: { id: 'a/b c', sectionName: DINNER_SECTION, title: 'T', recipe: { ok: false, raw: 'x' } } });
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
    expect(s.root.querySelector('[data-problems]').textContent).toMatch(/could not be worked out/i);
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

  // Skipping Tuesday shifts every dinner a night later: the tray to Wednesday, Wednesday's dinner to
  // Thursday, and Thursday's pie, the last dinner of the week, loses its date.
  test('approving sends the repair through the injected writer, moves before holds', async () => {
    const calls = [];
    let built = 0;
    const s = setup({ createWriter: () => { built += 1; return { setDueDate: async (a) => { calls.push(a); return { ok: true }; } }; } });
    await s.shell.go('replan/tue');
    expect(built).toBe(1);
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls.map((c) => c.taskId)).toEqual(['tue', 'wed', 'thu']);
    expect(calls.map((c) => (c.date === null ? 'clear' : 'set'))).toEqual(['set', 'set', 'clear']);
    expect(calls.every((c) => c.expectedDate instanceof Date)).toBe(true);
  });

  test('after applying, the screen says to run the Mac sync to record it', async () => {
    const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: true }) }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.textContent).toMatch(/run \/meal-change sync on the Mac/i);
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray/);
    expect(s.root.querySelector('[data-approve]')).toBeNull(); // the proposal is no longer a proposal
  });

  test('a blocked write says nothing was changed, and names no failure', async () => {
    const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: false, reason: 'disabled' }) }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.querySelector('[data-nothing-changed]').textContent).toMatch(/not allowed to change/i);
    expect(s.root.querySelector('[data-failed]')).toBeNull();
    expect(s.root.textContent).not.toMatch(/run \/meal-change sync on the Mac/i);
  });

  test('a half-applied repair names both what landed and what did not', async () => {
    let n = 0;
    const s = setup({ createWriter: () => ({ setDueDate: async () => (++n === 2 ? { ok: false, reason: 'rejected' } : { ok: true }) }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray/);
    expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Flatbread Night/);
  });

  test('tapping approve twice runs the writes once', async () => {
    const calls = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    const s = setup({ createWriter: () => ({ setDueDate: async (a) => { calls.push(a); await gate; return { ok: true }; } }) });
    await s.shell.go('replan/tue');
    const approve = s.root.querySelector('[data-approve]');
    approve.click();
    approve.click();
    release();
    await tick();
    expect(calls.map((c) => c.taskId)).toEqual(['tue', 'wed', 'thu']);
  });

  test('a run where every write collided does not claim that a Todoist change stands', async () => {
    const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: false, reason: 'collision' }) }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(s.root.querySelector('[data-collisions]').textContent).toMatch(/Harbour Bean Tray/);
    expect(s.root.querySelector('[data-plan-unpublished]')).toBeNull();
    expect(s.root.textContent).not.toMatch(/Todoist change stands/i);
  });

  test('a run where every write failed does not claim that a Todoist change stands', async () => {
    const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: false, reason: 'rejected' }) }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Harbour Bean Tray/);
    expect(s.root.querySelector('[data-plan-unpublished]')).toBeNull();
    expect(s.root.textContent).not.toMatch(/Todoist change stands/i);
  });

  test('a writer that throws names every night as unchanged, and claims nothing landed', async () => {
    const s = setup({ createWriter: () => ({ setDueDate: async () => { throw new Error('boom'); } }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night/);
    expect(s.root.querySelector('[data-plan-unpublished]')).toBeNull();
  });

  // The last resort: a repair whose entries are not describable cannot be reported night by night,
  // so the screen says only what it knows. Reachable because proposeRepair is an injected seam.
  test('a repair with an unusable entry leaves a warning, not an exception or a false claim', async () => {
    const calls = [];
    const s = setup({
      proposeRepair: () => ({ ok: true, out: null, moves: [null], holds: [], checks: [], problems: [] }),
      createWriter: () => ({ setDueDate: async (a) => { calls.push(a); return { ok: true }; } }),
    });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls).toEqual([]);
    expect(s.root.textContent).toMatch(/went wrong applying/i);
    expect(s.root.querySelector('[data-applied-list]')).toBeNull();
  });

  // main.js re-runs go(location.hash) on every visibilitychange, and the outcome paints without
  // changing the hash, which stays #replan/<id>. So one app switch used to rebuild the preview --
  // losing the failed notice, losing the "planner has not been told" notice, and putting a live
  // Approve back on screen for a repair that had already been applied. The README's own
  // first-real-write procedure instructs that switch at step 2 ("Confirm it in the Todoist app").
  describe('the outcome of a run', () => {
    test('survives a foreground return, with no live Approve', async () => {
      const t = liveTodoist(tasks, { refuse: (a, n) => n === 2 });
      const s = setup({ client: t.client, createWriter: t.createWriter });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      await s.shell.go('replan/tue'); // what a visibilitychange does
      expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray/);
      expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Flatbread Night/);
      expect(s.root.querySelector('[data-plan-unpublished]')).not.toBeNull();
      expect(s.root.querySelector('[data-approve]')).toBeNull();
    });

    // The README's step 1 is a hold-only run and its step 2 is this app switch. A hold clears the
    // dish's due date, and week.js keeps only tasks that have one, so on the refetched week the meal
    // is simply gone -- which used to reach showMissingMeal() before the kept outcome was ever
    // looked at, and the only record of the writes was replaced by "That meal is not in this
    // week's plan."
    test('survives the app switch the README asks for, even though the hold took the dish out of the week', async () => {
      const t = liveTodoist();
      const s = setup({ client: t.client, createWriter: t.createWriter });
      await s.shell.go('replan/thu'); // the last dinner of the week, so the repair is a hold and nothing else
      expect(s.root.querySelector('[data-hold]')).not.toBeNull();
      expect(s.root.querySelector('[data-change]')).toBeNull();
      s.root.querySelector('[data-approve]').click();
      await tick();
      expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Thursday Bean Pie/);
      await s.shell.go('replan/thu'); // what a visibilitychange does
      expect(t.live.find((x) => x.id === 'thu').due).toBeNull(); // the week really did lose the dish
      expect(s.root.textContent).not.toMatch(/not in this week/i);
      expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Thursday Bean Pie/);
      // The heading still names the dish: it is carried on the kept outcome, because the meal it
      // was read from is no longer in the week to read it from again.
      expect(s.root.querySelector('[data-said]').textContent).toMatch(/Thursday Bean Pie/);
      expect(s.root.querySelector('[data-approve]')).toBeNull();
    });

    // The other early return in front of the kept outcome: a week that cannot be read at all. The
    // report is the only record of the writes, so an unreadable week must not paint over it either.
    test('survives a week that cannot be read after the run', async () => {
      const t = liveTodoist();
      let gone = false;
      const client = { ...t.client, listProjects: async () => (gone ? [] : [{ id: 'p1', name: 'Meals' }]) };
      const s = setup({ client, createWriter: t.createWriter });
      await s.shell.go('replan/wed');
      s.root.querySelector('[data-approve]').click();
      await tick();
      gone = true; // the Meals project is no longer found
      await s.shell.go('replan/wed');
      expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Flatbread Night/);
      expect(s.root.querySelector('[data-approve]')).toBeNull();
    });

    test('is not re-applied by the repaint, so no second set of writes is issued', async () => {
      const t = liveTodoist();
      const s = setup({ client: t.client, createWriter: t.createWriter });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      await s.shell.go('replan/tue');
      await tick();
      expect(t.calls.map((c) => c.taskId)).toEqual(['tue', 'wed', 'thu']);
    });

    test('is deferred rather than destroyed when the route changed under it', async () => {
      let release;
      const gate = new Promise((r) => { release = r; });
      const s = setup({ createWriter: () => ({ setDueDate: async () => { await gate; return { ok: true }; } }) });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await s.shell.go('week');
      release();
      await tick();
      expect(s.root.querySelector('[data-applied-list]')).toBeNull(); // not painted over the week
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray/);
    });

    test('belongs to the meal it was run for, and no other', async () => {
      const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: true }) }) });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      await s.shell.go('replan/wed');
      expect(s.root.querySelector('[data-applied-list]')).toBeNull();
      expect(s.root.querySelector('[data-approve]')).not.toBeNull();
    });

    test('is cleared by the way back, so the screen can be used again', async () => {
      const s = setup({ createWriter: () => ({ setDueDate: async () => ({ ok: true }) }) });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      s.root.querySelector('[data-back]').click();
      expect(window.location.hash).toBe('#week');
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-approve]')).not.toBeNull();
      expect(s.root.querySelector('[data-applied-list]')).toBeNull();
    });

    test('a run that could not even be described keeps saying so, and offers a way off', async () => {
      const s = setup({
        proposeRepair: () => ({ ok: true, out: null, moves: [null], holds: [], checks: [], problems: [] }),
        createWriter: () => ({ setDueDate: async () => ({ ok: true }) }),
      });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      await s.shell.go('replan/tue');
      expect(s.root.textContent).toMatch(/went wrong applying/i);
      expect(s.root.querySelector('[data-approve]')).toBeNull();
      s.root.querySelector('[data-back]').click();
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-approve]')).not.toBeNull();
    });
  });

  // The README claims "the only task ids it is ever handed are this week's dinners, so nothing in
  // the `Grocery List` project is written to by any path". proposeRepair is a seam, so that is only
  // true if the shell enforces it rather than trusting whatever came back through the seam.
  // A Makes line the parser read but the chain resolver could not place contributes no edge, so the
  // repair cannot follow it and the preview must not imply it did.
  describe('a chain line that could not be placed', () => {
    // Saturday has no dinner in this week, so the Makes line names a night that is not there.
    const dangling = FIXTURES.cooksDouble.replace('Thursday’s pie', 'Saturday’s pie');
    const danglingTasks = [{ ...tasks[0], description: dangling }, tasks[2]];
    const danglingClient = { ...client, listTasks: async () => danglingTasks };

    test('is named in the preview, with the dish it is on', async () => {
      const s = setup({ client: danglingClient });
      await s.shell.go('replan/tue');
      const panel = s.root.querySelector('[data-unresolved]');
      expect(panel.textContent).toMatch(/Harbour Bean Tray/);
      expect(panel.textContent).toMatch(/could not tell which night/i);
    });

    test('a week whose lines all resolve says nothing of the kind', async () => {
      const s = setup();
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-unresolved]')).toBeNull();
    });
  });

  // Provenance is decided by which function the shell called, not by a field on the data, so a
  // repair arriving through the seam cannot assert its own verification.
  describe('which checks are shown as machine-verified', () => {
    test('the in-process engine’s checks are, because it re-derives them', async () => {
      const s = setup();
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-checks]').textContent).toMatch(/Checked by the app/);
      expect(s.root.querySelector('[data-checks]').textContent).toMatch(/No night has two dinners/);
      expect(s.root.querySelector('[data-checks-unverified]')).toBeNull();
    });

    test('a seam-supplied repair’s checks are not, even when it says they were', async () => {
      const s = setup({
        proposeRepair: () => ({
          ok: true,
          out: null,
          moves: [],
          holds: [],
          checks: [{ label: 'Allergen pacing holds', passed: true, verified: true }],
          problems: [],
        }),
      });
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-checks]')).toBeNull();
      const panel = s.root.querySelector('[data-checks-unverified]');
      expect(panel.textContent).toMatch(/Allergen pacing holds/);
      expect(panel.textContent).toMatch(/not checked by the app/i);
    });
  });

  test('a repair naming an id that is not a dinner of this week writes nothing', async () => {
    const calls = [];
    const s = setup({
      proposeRepair: () => ({
        ok: true,
        out: null,
        moves: [{ mealId: 'gMilk', title: 'Milk', from: new Date(2026, 11, 1), to: new Date(2026, 11, 2) }],
        holds: [{ mealId: 'gBread', title: 'Bread', from: new Date(2026, 11, 2), reason: 'x' }],
        checks: [],
        problems: [],
      }),
      createWriter: () => ({ setDueDate: async (a) => { calls.push(a); return { ok: true }; } }),
    });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls).toEqual([]);
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Milk/);
    expect(s.root.querySelector('[data-failed]').textContent).toMatch(/Bread/);
  });

  test('a write still in flight when the route changes cannot paint over the new screen', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const s = setup({ createWriter: () => ({ setDueDate: async () => { await gate; return { ok: true }; } }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await s.shell.go('week');
    release();
    await tick();
    expect(s.root.querySelector('[data-applied-list]')).toBeNull();
  });

  test('a stale replan paint cannot overwrite a newer route', async () => {
    const releases = [];
    let first = true;
    const slowOnce = { ...client, listTasks: () => (first ? (first = false, new Promise((r) => { releases.push(() => r(tasks)); })) : Promise.resolve(tasks)) };
    let proposed = 0;
    const s = setup({ client: slowOnce, proposeRepair: (a) => { proposed += 1; return { ok: false, problems: ['p'], moves: [], holds: [], checks: [], out: null }; } });
    const stale = s.shell.go('replan/tue');
    await new Promise((r) => setTimeout(r, 0));
    await s.shell.go('replan/wed'); // the newer route paints
    releases.forEach((f) => f());
    await stale;
    expect(proposed).toBe(1); // the stale load never reached the repair
    expect(s.root.querySelector('[data-said]').textContent).toMatch(/Flatbread Night/);
  });

  describe('the grocery part of the preview', () => {
    const groceryClient = (listTasks) => ({
      listProjects: async () => [{ id: 'p1', name: 'Meals' }, { id: 'p2', name: 'Grocery List' }],
      listSections: async () => [{ id: 's1', name: 'Dinner' }],
      listTasks,
    });
    const names = (root) => root.querySelector('.replan-groceries').textContent;

    test('with no saved grocery cache the list is fetched, and its items appear', async () => {
      const grocery = [{ id: 'g1', content: 'zzfetched', description: 'for: tue', labels: [], due: null, section_id: null }];
      const s = setup({ client: groceryClient(async ({ projectId } = {}) => (projectId === 'p2' ? grocery : tasks)) });
      await s.shell.go('replan/tue');
      expect(names(s.root)).toMatch(/zzfetched/);
      expect(s.root.querySelector('[data-grocery-unreadable]')).toBeNull();
    });

    test('when the grocery fetch fails, and nothing is cached, it says the list could not be read', async () => {
      const c = groceryClient(async ({ projectId } = {}) => { if (projectId === 'p2') throw new Error('offline'); return tasks; });
      const s = setup({ client: c });
      await s.shell.go('replan/tue');
      const note = s.root.querySelector('[data-grocery-unreadable]');
      expect(note.textContent).toMatch(/grocery list could not be read/i);
      expect(s.root.querySelector('[data-bucket]')).toBeNull(); // not an empty "None." section
    });

    test('a failed fetch falls back to the saved list and says it may be out of date', async () => {
      const c = groceryClient(async ({ projectId } = {}) => { if (projectId === 'p2') throw new Error('offline'); return tasks; });
      const s = setup({ client: c });
      s.cache.store.grocery = [{ id: 'g1', content: 'zzcached', description: 'for: tue', labels: [], sectionName: null }];
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-grocery-stale]').textContent).toMatch(/saved copy/i);
      expect(names(s.root)).toMatch(/zzcached/);
      expect(s.root.querySelector('[data-bucket]')).not.toBeNull();
    });

    test('a grocery project that is not found is reported, not shown as empty', async () => {
      const s = setup(); // the shared client has no Grocery List project
      await s.shell.go('replan/tue');
      expect(s.root.querySelector('[data-grocery-unreadable]')).not.toBeNull();
    });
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
