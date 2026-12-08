// The write capability itself: the switch that turns it on, where it is stored, and the proof that
// with it off nothing reaches the network. The writer under test here is the REAL one from
// src/todoist/write.js -- only its `fetch` is faked -- because a test that swapped the guard for a
// stub would prove nothing about the guard.
import { beforeEach, describe, expect, test } from 'vitest';
import { mountShell, normaliseRoute, TOKEN_KEY, WRITES_KEY } from '../src/app/shell.js';
import { createWriter } from '../src/todoist/write.js';
import { renderWeek } from '../src/views/week.js';
import { FIXTURES } from './fixtures/recipes.js';

const mem = (seed) => {
  const store = { ...seed };
  return {
    read: (k) => (store[k] === undefined ? null : { value: store[k], savedAt: 1 }),
    write: (k, v) => { store[k] = v; return true; },
    store,
  };
};
const due = (d) => ({ date: d });
// Week Mon 2026-11-30 .. Sun 2026-12-06; today is Tuesday 2026-12-01. Skipping Tuesday shifts the
// tray to Wednesday and Wednesday's dinner to Thursday, and Thursday's pie, the last dinner of the
// week, loses its date: two moves, then one hold.
const tasks = [
  { id: 'tue', content: 'Harbour Bean Tray', description: FIXTURES.cooksDouble, due: due('2026-12-01'), section_id: 's1' },
  { id: 'thu', content: 'Thursday Bean Pie', description: FIXTURES.remix, due: due('2026-12-03'), section_id: 's1' },
  { id: 'wed', content: 'Flatbread Night', description: FIXTURES.urlFirst, due: due('2026-12-02'), section_id: 's1' },
];
const client = { listProjects: async () => [{ id: 'p1', name: 'Meals' }], listTasks: async () => tasks, listSections: async () => [{ id: 's1', name: 'Dinner' }] };

// The belt on this project's hard constraint that no test reaches the real Todoist API: the global
// `fetch` is replaced (see beforeEach) for the whole file, so even a test that leaves the shell to
// build its own writer cannot carry a write to a live household account. write.js maps a throw here
// to reason 'network', so this is a barrier, not an alarm -- what fails a test is its assertions.
const NO_FETCH = () => { throw new Error('a test must never reach fetch'); };

// `fetchImpl`, when given, is handed to the real createWriter, so the guard, the collision read and
// the request bodies are all the shipped ones. It is deliberately NOT defaulted: a test that passes
// none leaves `createWriter` unset, so the shell uses its own `defaultCreateWriter` and that whole
// chain -- mountShell -> write.js's guard -> the transport -- is what the run exercises. That is the
// only pin on the wiring R-M is about, and defaulting this field takes it away.
// `writesEnabled` seeds the cache as a previous visit would have left it -- including, deliberately,
// with values that are not booleans.
function setup({ token = 'tok', client: c = client, writesEnabled, fetchImpl, storageFails = false, storageUnreadable = false } = {}) {
  // In the document, not detached: jsdom fires a checkbox's `change` event only for a connected
  // input, and `change` is what the real screen listens for (a keyboard toggle fires it too).
  const root = document.createElement('div');
  document.body.append(root);
  const seed = {};
  if (token) seed[TOKEN_KEY] = token;
  if (writesEnabled !== undefined) seed[WRITES_KEY] = writesEnabled;
  const cache = mem(seed);
  if (storageFails) cache.write = (k, v) => (k === WRITES_KEY ? false : (cache.store[k] = v, true));
  // Storage that throws on read, which localStorage really does in some private-window and
  // blocked-site-data configurations. An unreadable cache is not permission.
  if (storageUnreadable) {
    const read = cache.read;
    cache.read = (k) => { if (k === WRITES_KEY) throw new DOMException('denied'); return read(k); };
  }
  const opts = { cache, createClient: () => c, today: new Date(2026, 11, 1) };
  if (fetchImpl) opts.createWriter = (args) => createWriter({ ...args, fetchImpl });
  return { root, cache, shell: mountShell(root, opts) };
}

// One macrotask: every awaited step in the apply path is a resolved promise, so the whole run has
// drained by the time a timer fires.
const tick = () => new Promise((r) => setTimeout(r, 0));
const toggle = (root) => root.querySelector('[data-allow-writes]');

beforeEach(() => { window.location.hash = ''; document.body.replaceChildren(); globalThis.fetch = NO_FETCH; });

describe('the write capability switch', () => {
  test('normaliseRoute accepts settings and nothing looser', () => {
    expect(normaliseRoute('#settings')).toBe('settings');
    expect(normaliseRoute('settings')).toBe('settings');
    expect(normaliseRoute('settings/on')).toBe('week');
  });

  test('the settings screen is reachable with a token already stored, and the toggle is off', async () => {
    const s = setup({ client });
    await s.shell.go('settings');
    expect(toggle(s.root).checked).toBe(false);
  });

  test('the screen says what the toggle does, in the words the plan fixed', async () => {
    const s = setup({ client });
    await s.shell.go('settings');
    const label = s.root.querySelector(`label[for="${toggle(s.root).id}"]`);
    expect(label.textContent).toBe('Allow this app to change my Todoist plan');
    expect(s.root.textContent).toContain('Off by default. Every change is shown for approval first.');
  });

  test('with no token stored, settings is still behind the setup gate', async () => {
    const s = setup({ token: null });
    await s.shell.go('settings');
    expect(toggle(s.root)).toBeNull();
    expect(s.root.querySelector('form.setup')).not.toBeNull();
  });

  test('the week view links to it, or the toggle can never be found', async () => {
    const s = setup({ client });
    await s.shell.go('week');
    const link = s.root.querySelector('a[href="#settings"]');
    expect(link).not.toBeNull();
    expect(link.textContent).toBe('Settings');
  });

  test('a week that could not be loaded still links to it', () => {
    const el = document.createElement('div');
    renderWeek(el, { days: [], edges: [], unavailable: 'offline', problems: [] });
    expect(el.textContent).toMatch(/could not reach todoist/i);
    expect(el.querySelector('a[href="#settings"]')).not.toBeNull();
  });

  // The week view's `unavailable` path was deliberately given this link "because a week that could
  // not be loaded must not leave that switch unreachable". A week load that THROWS lands on a
  // different screen, which had no link: the capability could not be switched off while the week
  // was failing that way.
  test('a week whose load throws still links to it', async () => {
    // Storage that throws on read: loadWeek reads its cache before its own try, so this is the path
    // that reaches the shell's thrown-error screen rather than the week view's offline one.
    const s = setup({ client });
    const read = s.cache.read;
    s.cache.read = (k) => { if (k === 'week') throw new DOMException('denied'); return read(k); };
    await s.shell.go('week');
    expect(s.root.textContent).toMatch(/went wrong loading the week/i);
    expect(s.root.querySelector('a[href="#settings"]')).not.toBeNull();
    expect(s.root.querySelector('[data-retry]')).not.toBeNull();
  });

  test('turning it on persists it under writes-enabled', async () => {
    const s = setup({ client });
    await s.shell.go('settings');
    toggle(s.root).click();
    expect(s.cache.store['writes-enabled']).toBe(true);
  });

  test('turning it off again persists that too', async () => {
    const s = setup({ client, writesEnabled: true });
    await s.shell.go('settings');
    toggle(s.root).click();
    expect(s.cache.store['writes-enabled']).toBe(false);
  });

  test('a stored true shows the toggle on, so the screen never understates the capability', async () => {
    const s = setup({ client, writesEnabled: true });
    await s.shell.go('settings');
    expect(toggle(s.root).checked).toBe(true);
  });

  test('a cached value that is not true reads as off', async () => {
    const s = setup({ client, writesEnabled: 'yes' });
    await s.shell.go('settings');
    expect(toggle(s.root).checked).toBe(false);
  });

  test('when storage refuses the setting, the screen says so and the toggle stays off', async () => {
    const s = setup({ client, storageFails: true });
    await s.shell.go('settings');
    toggle(s.root).click();
    expect(s.cache.store['writes-enabled']).toBeUndefined();
    expect(toggle(s.root).checked).toBe(false);
    expect(s.root.textContent).toMatch(/could not be saved/i);
  });

  // The capability read fails closed. Four lines of catch, and nothing exercised them: a cache that
  // throws must read as "no permission", never as permission by accident.
  describe('when storage cannot even be read', () => {
    test('the toggle shows off rather than throwing', async () => {
      const s = setup({ client, storageUnreadable: true });
      await s.shell.go('settings');
      expect(toggle(s.root).checked).toBe(false);
    });

    test('an approved repair sends no request and says it is not allowed', async () => {
      const calls = [];
      const s = setup({ client, writesEnabled: true, storageUnreadable: true, fetchImpl: (...a) => { calls.push(a); } });
      await s.shell.go('replan/tue');
      s.root.querySelector('[data-approve]').click();
      await tick();
      expect(calls).toEqual([]);
      expect(s.root.querySelector('[data-nothing-changed]').textContent).toMatch(/not allowed to change/i);
    });
  });

  test('writes are refused until it is on, and the refusal names the screen', async () => {
    const s = setup({ client }); // nothing stored
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.root.textContent).toMatch(/not allowed to change/i);
    expect(s.root.textContent).toMatch(/settings/i);
  });

  test('approving with the guard off sends no request at all', async () => {
    // the shell builds its writer from the real createWriter, so the guard under test is the real one
    const calls = [];
    const s = setup({ client, fetchImpl: (...a) => { calls.push(a); } });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls).toEqual([]);
  });

  test('a cached value that is not true sends no request either', async () => {
    const calls = [];
    const s = setup({ client, writesEnabled: 'yes', fetchImpl: (...a) => { calls.push(a); } });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls).toEqual([]);
    expect(s.root.textContent).toMatch(/not allowed to change/i);
  });

  // The other half of the guard, and the only test that proves the shell actually hands the stored
  // value to the writer: with the switch on, the shipped writer issues the shipped requests.
  test('with the toggle on, an approved repair really does issue the Todoist writes', async () => {
    const current = { tue: '2026-12-01', wed: '2026-12-02', thu: '2026-12-03' };
    const posts = [];
    const fetchImpl = async (url, init) => {
      const id = String(url).split('/tasks/')[1];
      if (init.method === 'GET') return { ok: true, status: 200, json: async () => ({ id, due: { date: current[id] } }), text: async () => '' };
      posts.push({ id, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => '' };
    };
    const s = setup({ client, writesEnabled: true, fetchImpl });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    // Moves before holds: two dinners shift a night, then the last one loses its date.
    expect(posts).toEqual([
      { id: 'tue', body: { due_date: '2026-12-02' } },
      { id: 'wed', body: { due_date: '2026-12-03' } },
      { id: 'thu', body: { due_string: 'no date' } },
    ]);
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night, Thursday Bean Pie/);
    expect(s.root.querySelector('[data-nothing-changed]')).toBeNull();
  });

  // Two views of this app, or one tab left open: the consent screen is painted while the capability
  // is on, the owner takes it back, and only then is Approve tapped. The permission that run would
  // spend no longer exists, so it must be re-read at the tap and not at the paint.
  test('a capability taken back behind a painted preview is not spent by it', async () => {
    const calls = [];
    const s = setup({ client, writesEnabled: true, fetchImpl: (...a) => { calls.push(a); } });
    await s.shell.go('replan/tue');
    s.cache.store[WRITES_KEY] = false; // unticked in the other view, after this screen was drawn
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(calls).toEqual([]);
    expect(s.root.querySelector('[data-nothing-changed]').textContent).toMatch(/not allowed to change/i);
    expect(s.root.querySelector('[data-applied-list]')).toBeNull();
  });

  // The mirror of the test above, and the other half of making the tap the only moment that
  // decides: the preview is painted with the capability off, the owner turns it on, and only then
  // is Approve tapped. The permission exists when it is spent, so the run must happen -- and the
  // screen must not tell them to go and turn on a toggle they have just turned on.
  test('a capability granted behind a painted preview is honoured by it', async () => {
    const current = { tue: '2026-12-01', wed: '2026-12-02', thu: '2026-12-03' };
    const posts = [];
    const fetchImpl = async (url, init) => {
      const id = String(url).split('/tasks/')[1];
      if (init.method === 'GET') return { ok: true, status: 200, json: async () => ({ id, due: { date: current[id] } }), text: async () => '' };
      posts.push({ id, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => '' };
    };
    const s = setup({ client, fetchImpl }); // nothing stored when the preview is drawn
    await s.shell.go('replan/tue');
    s.cache.store[WRITES_KEY] = true; // ticked in the other view, after this screen was drawn
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(posts.map((p) => p.id)).toEqual(['tue', 'wed', 'thu']);
    expect(s.root.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night, Thursday Bean Pie/);
    expect(s.root.querySelector('[data-nothing-changed]')).toBeNull();
    expect(s.root.textContent).not.toMatch(/not allowed to change/i);
  });

  test('a refused write does not turn the toggle back off', async () => {
    const s = setup({ client, writesEnabled: true, fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' }) });
    await s.shell.go('replan/tue');
    s.root.querySelector('[data-approve]').click();
    await tick();
    expect(s.cache.store['writes-enabled']).toBe(true);
    expect(s.root.querySelector('[data-failed]')).not.toBeNull();
  });
});
