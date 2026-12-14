import { beforeEach, describe, expect, test } from 'vitest';
import { mountShell, TOKEN_KEY } from '../src/app/shell.js';
import { TodoistAuthError } from '../src/todoist/client.js';
import * as realCache from '../src/store/cache.js';

function memCache(seed = {}) {
  const store = { ...seed };
  return {
    read: (k) => (store[k] === undefined ? null : { value: store[k], savedAt: 1 }),
    write: (k, v) => { store[k] = v; return true; },
    store,
  };
}

const okClient = {
  listProjects: async () => [{ id: 'p1', name: 'Meals' }],
  listTasks: async () => [],
  listSections: async () => [],
};

function setup({ token = 'tok', client = okClient } = {}) {
  const root = document.createElement('div');
  const routes = [];
  const cache = memCache(token ? { [TOKEN_KEY]: token } : {});
  const shell = mountShell(root, { onRoute: (r) => routes.push(r), cache, createClient: () => client, today: new Date(2026, 11, 1) });
  return { root, routes, cache, shell, last: () => routes[routes.length - 1] };
}

beforeEach(() => { window.location.hash = ''; });

describe('shell routing', () => {
  test('an unknown route falls back to week', async () => {
    const s = setup();
    await s.shell.go('nonsense');
    expect(s.last()).toBe('week');
  });

  test('with no stored token the shell routes to setup', async () => {
    const s = setup({ token: null });
    await s.shell.go('week');
    expect(s.last()).toBe('setup');
    expect(s.root.querySelector('input')).not.toBeNull();
  });

  test('a TodoistAuthError routes to setup with a re-enter message, not an empty list', async () => {
    const client = { ...okClient, listProjects: async () => { throw new TodoistAuthError(401, ''); } };
    const s = setup({ client });
    await s.shell.go('week');
    expect(s.last()).toBe('setup');
    expect(s.root.textContent).toMatch(/sign in again/i);
    expect(s.root.textContent).not.toMatch(/no meals planned/i);
    expect(s.cache.store[TOKEN_KEY]).toBe('tok'); // kept, not wiped
  });

  test('the shop route renders the grocery view (Task 11 replaced the placeholder)', async () => {
    const s = setup({ client: { ...okClient, listProjects: async () => [{ id: 'p1', name: 'Meals' }, { id: 'p2', name: 'Grocery List' }] } });
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-category], [data-empty]')).not.toBeNull();
  });

  describe('the grocery project', () => {
    const SAVED = [{ id: 't1', content: 'Oats', description: '', labels: [], sectionName: null }];
    const withGrocery = (grocery, tasks = []) => ({
      listProjects: async () => [{ id: 'p1', name: 'Meals' }, ...(grocery ? [{ id: 'p2', name: grocery }] : [])],
      listTasks: async ({ projectId }) => (projectId === 'p2' ? tasks : []),
      listSections: async () => [],
    });
    const shopWith = async (client) => {
      const s = setup({ client });
      s.cache.store.grocery = SAVED;
      await s.shell.go('shop');
      return s;
    };

    test('a missing or renamed project says so, shows no empty state, and leaves the saved list alone', async () => {
      const s = await shopWith(withGrocery('Groceries'));
      expect(s.root.querySelector('[data-no-grocery]').textContent).toMatch(/Grocery List project could not be found/);
      expect(s.root.querySelector('[data-empty]')).toBeNull();
      expect(s.root.textContent).not.toMatch(/nothing left to buy/i);
      expect(s.cache.store.grocery).toBe(SAVED);
    });

    test('a genuinely empty project still shows the empty state, and caches the empty list', async () => {
      const s = await shopWith(withGrocery('Grocery List'));
      expect(s.root.querySelector('[data-empty]').textContent).toMatch(/nothing left to buy/i);
      expect(s.root.querySelector('[data-no-grocery]')).toBeNull();
      expect(s.cache.store.grocery).toEqual([]);
    });

    test('a successful fetch is unaffected: items drawn, notice absent, cache written', async () => {
      const s = await shopWith(withGrocery('Grocery List', [{ id: 't9', content: 'Rice', description: '', labels: [], section_id: null }]));
      expect(s.root.querySelector('[data-no-grocery]')).toBeNull();
      expect(s.root.querySelector('[data-empty]')).toBeNull();
      expect(s.root.textContent).toMatch(/Rice/);
      expect(s.cache.store.grocery.map((t) => t.id)).toEqual(['t9']);
    });
  });

  test('the week route renders the week and a three-item tab bar', async () => {
    const s = setup();
    await s.shell.go('week');
    expect(s.root.textContent).toMatch(/no meals planned/i);
    expect(s.root.querySelectorAll('nav a')).toHaveLength(3);
  });

  test('submitting the setup form stores the token through cache and loads the week', async () => {
    const s = setup({ token: null });
    await s.shell.go('setup');
    s.root.querySelector('input').value = 'abc123';
    s.root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.cache.store[TOKEN_KEY]).toBe('abc123');
    expect(s.last()).toBe('week');
  });

  test('the real cache round-trips a value through localStorage as { value, savedAt }', () => {
    localStorage.clear();
    expect(realCache.read('k')).toBeNull();
    expect(realCache.write('k', { a: [1, 2] })).toBe(true);
    const got = realCache.read('k');
    expect(got.value).toEqual({ a: [1, 2] });
    expect(typeof got.savedAt).toBe('number');
  });

  test('a route is never interpolated as markup', async () => {
    const s = setup();
    await s.shell.go('meal/<img src=x onerror=alert(1)>');
    expect(s.root.querySelector('img')).toBeNull();
    expect(s.root.textContent).toMatch(/not in this week/i);
  });

  test('returning to the app does not wipe a half-typed token', async () => {
    const s = setup({ token: null });
    await s.shell.go('week');
    s.root.querySelector('input').value = 'half-typed';
    await s.shell.go('week'); // visibilitychange
    expect(s.root.querySelector('input').value).toBe('half-typed');
  });

  test('after a 401 a foreground return keeps the form and does not refetch', async () => {
    let calls = 0;
    const client = { ...okClient, listProjects: async () => { calls++; throw new TodoistAuthError(401, ''); } };
    const s = setup({ client });
    await s.shell.go('week');
    s.root.querySelector('input').value = 'pasted';
    await s.shell.go('week');
    expect(calls).toBe(1);
    expect(s.root.querySelector('input').value).toBe('pasted');
  });

  test('a failed token write says storage is unavailable', async () => {
    const s = setup({ token: null });
    s.cache.write = () => false;
    await s.shell.go('setup');
    s.root.querySelector('input').value = 'abc';
    s.root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(s.root.textContent).toMatch(/storage is unavailable/i);
    expect(s.last()).toBe('setup');
  });

  test('a non-auth failure shows an error state, not a blank view or unhandled rejection', async () => {
    const client = { ...okClient, listProjects: async () => { throw new Error('boom'); } };
    const s = setup({ client });
    await s.shell.go('week'); // loadWeek falls back to the cache path; empty cache => offline state
    expect(s.root.textContent).toMatch(/could not reach todoist/i);
    expect(s.root.textContent).not.toMatch(/no meals planned/i);
  });

  test('an unexpected error in the week render shows a retry state', async () => {
    const s = setup();
    s.cache.read = (k) => { if (k === TOKEN_KEY) return { value: 'tok', savedAt: 1 }; throw new Error('cache exploded'); };
    await s.shell.go('week');
    expect(s.root.textContent).toMatch(/something went wrong/i);
    expect(s.root.querySelector('[data-retry]')).not.toBeNull();
  });
});

// D6: a role="alert" failure and a role="status" notice used to share one orange border, so
// "Could not reach Todoist" and "Showing the saved plan" looked identical.
describe('notices look different from failures', () => {
  test('base.css gives the three banner kinds different borders and colours', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${process.cwd()}/src/css/base.css`, 'utf8');
    const rule = (sel) => css.split('}').find((r) => r.includes(sel + ' '));
    const [err, warn, info] = ['.banner-error', '.banner-warn', '.banner-info'].map(rule);
    for (const [sel, r] of [['.banner-error', err], ['.banner-warn', warn], ['.banner-info', info]]) {
      expect(r, sel).toBeTruthy();
      expect(r, sel).toMatch(/border-color|color/);
    }
    expect(err).not.toBe(warn);
    expect(warn).not.toBe(info);
  });

  test('every banner in the app declares which kind it is', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const files = ['views/week.js', 'views/shop.js', 'views/meal.js', 'views/replan.js', 'views/applied.js', 'views/settings.js', 'app/shell.js', 'app/setup.js'];
    expect(readdirSync(`${process.cwd()}/src/views`).sort()).toEqual(['applied.js', 'meal.js', 'replan.js', 'settings.js', 'shop.js', 'week.js']);
    for (const f of files) {
      const src = readFileSync(`${process.cwd()}/src/${f}`, 'utf8');
      // Both spellings: markup strings (class="banner ...") and any string literal starting with
      // `banner`, which covers a className assignment and a class passed to a helper alike.
      const forms = [...src.matchAll(/class="banner([^"]*)"/g), ...src.matchAll(/(['"`])banner([^'"`]*)\1/g)]
        .map((m) => [m[0], m[2] ?? m[1]]);
      for (const [text, kind] of forms) {
        expect(kind, `${f}: ${text}`).toMatch(/banner-(error|warn|info)/);
      }
    }
  });
});

// B3: after a 401 the app no longer retries on foreground, so a transient 401 left the user staring
// at a field asking for a token they cannot read and may not have kept.
describe('retrying with the stored token', () => {
  const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };

  test('a 401 offers a retry that reuses the stored token and recovers', async () => {
    let fail = true;
    const client = {
      ...okClient,
      listProjects: async () => { if (fail) throw new TodoistAuthError(401, ''); return [{ id: 'p1', name: 'Meals' }]; },
    };
    const s = setup({ client });
    await s.shell.go('week');
    expect(s.root.textContent).toMatch(/sign in again/i);
    const retry = s.root.querySelector('[data-retry]');
    expect(retry).not.toBeNull();
    expect(retry.textContent).toMatch(/try again/i);
    fail = false;
    retry.click();
    await flush();
    expect(s.last()).toBe('week');
    expect(s.root.textContent).toMatch(/no meals planned/i);
    expect(s.root.querySelector('input')).toBeNull();
  });

  test('a retry that fails again returns to the setup screen, keeping the token', async () => {
    const client = { ...okClient, listProjects: async () => { throw new TodoistAuthError(401, ''); } };
    const s = setup({ client });
    await s.shell.go('week');
    s.root.querySelector('[data-retry]').click();
    await flush();
    expect(s.root.querySelector('input')).not.toBeNull();
    expect(s.root.textContent).toMatch(/sign in again/i);
    expect(s.cache.store[TOKEN_KEY]).toBe('tok');
  });

  test('first run offers no retry: there is no stored token to retry with', async () => {
    const s = setup({ token: null });
    await s.shell.go('week');
    expect(s.root.querySelector('input')).not.toBeNull();
    expect(s.root.querySelector('[data-retry]')).toBeNull();
  });

  test('a retry never re-reads a half-typed value as the token', async () => {
    const client = { ...okClient, listProjects: async () => { throw new TodoistAuthError(401, ''); } };
    const s = setup({ client });
    await s.shell.go('week');
    s.root.querySelector('input').value = 'half-typed';
    s.root.querySelector('[data-retry]').click();
    await flush();
    expect(s.cache.store[TOKEN_KEY]).toBe('tok');
  });
});

// C3: defence in depth for an origin holding a full-scope Todoist token in localStorage.
describe('the deployed security headers', () => {
  const read = async (p) => (await import('node:fs')).readFileSync(`${process.cwd()}/${p}`, 'utf8');

  test('public/_headers declares the CSP and the two hardening headers', async () => {
    const h = await read('public/_headers');
    expect(h).toMatch(/^\/\*$/m);
    const csp = h.match(/Content-Security-Policy:(.*)$/m)[1].trim();
    for (const d of [
      "default-src 'self'",
      "connect-src 'self' https://api.todoist.com",
      "img-src 'self' data:",
      "object-src 'none'",
      "base-uri 'none'",
    ]) expect(csp).toContain(d);
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(h).toMatch(/Referrer-Policy: strict-origin-when-cross-origin/);
    expect(h).toMatch(/X-Content-Type-Options: nosniff/);
  });

  test('the CSP allows every origin the app actually talks to, and only those', async () => {
    const csp = (await read('public/_headers')).match(/Content-Security-Policy:(.*)$/m)[1];
    // The only cross-origin request in the whole app.
    const clientSrc = await read('src/todoist/client.js');
    const base = clientSrc.match(/const BASE = '([^']+)'/)[1];
    expect(csp).toContain(new URL(base).origin);
    for (const f of ['src/main.js', 'src/css/fonts.css', 'index.html']) {
      const src = await read(f);
      // Fonts and scripts are bundled from node_modules, so nothing is fetched from a third party.
      expect(src).not.toMatch(/https?:\/\/(?!api\.todoist\.com)/);
    }
  });

  test('index.html has no inline script or style for the CSP to have to allow', async () => {
    const html = await read('index.html');
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).not.toMatch(/<style|style="/);
  });
});

// C2: this repository is public and its front page invites strangers to point an agent at it, while
// companion/ asks for a full-scope Todoist token. The README is the only thing that explains that.
describe('the README', () => {
  const read = async (p) => (await import('node:fs')).readFileSync(`${process.cwd()}/${p}`, 'utf8');

  // The README's loudest claim used to be that the app never writes. It can now change a dinner's
  // due date, so this pins the claims that replaced it: a reader deciding whether to allow that is
  // entitled to each of them, and none may quietly fall out of the file.
  test('states that writing is off by default, approved first, and limited to dates', async () => {
    const md = await read('README.md');
    expect(md).toMatch(/\bGET\b/);
    expect(md).toMatch(/off until someone turns it on/i);
    expect(md).toMatch(/due date/i);
    expect(md).toMatch(/shown on screen and approved/i);
    expect(md).toMatch(/never drained/i);
  });

  test('says how the planner learns of a change, that it is not built yet, and that clearing a date is unverified', async () => {
    const md = await read('README.md');
    expect(md).toMatch(/\/meal-change sync/);
    expect(md).toMatch(/not built yet/i);
    // R-N: every hold in the feature rides on an undocumented field, and the file must say so.
    expect(md).toContain('UNVERIFIED');
  });

  // The README describes what the mechanical layer guarantees, and the preview shows that list by
  // name. Spelling them differently there sends someone looking for a check that is not on screen.
  test('names the four checks the preview shows, as the repair engine spells them', async () => {
    const md = await read('README.md');
    const labels = [...(await read('src/replan/repair.js')).matchAll(/^const LABEL_[A-Z_]+ = '([^']+)';$/gm)].map((m) => m[1]);
    expect(labels).toHaveLength(4);
    for (const l of labels) expect(md).toContain(l);
  });

  test('names the three Todoist names the app resolves by, and where the token lives', async () => {
    const md = await read('README.md');
    const { MEALS_PROJECT, GROCERY_PROJECT } = await import('../src/model/projects.js');
    const { DINNER_SECTION } = await import('../src/model/week.js');
    for (const n of [MEALS_PROJECT, GROCERY_PROJECT, DINNER_SECTION]) expect(md).toContain(n);
    expect(md).toMatch(/localStorage/);
    expect(md).toMatch(/npm run smoke/);
  });

  test('every npm script it tells you to run exists', async () => {
    const md = await read('README.md');
    const pkg = JSON.parse(await read('package.json'));
    const named = [...md.matchAll(/npm (?:run )?([a-z]+)/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(3);
    for (const s of new Set(named)) {
      if (s === 'install') continue;
      expect(Object.keys(pkg.scripts), `npm run ${s}`).toContain(s);
    }
  });

  test('leaks no token, project id or household name', async () => {
    const md = await read('README.md');
    // A Todoist token is 40 hex characters; an api/v1 id is a long digit or alphanumeric run.
    expect(md).not.toMatch(/\b[0-9a-f]{32,}\b/);
    expect(md).not.toMatch(/\b\d{8,}\b/);
  });

  test('package.json still carries no runtime dependency', async () => {
    const pkg = JSON.parse(await read('package.json'));
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});

// --- The shop dates items against meals beyond this Sunday ---
// The app was asked for exactly this case: fish bought on a Saturday for the following Friday.
// With only the current Mon-Sun week in memory the shop could never say it, because the meal that
// needs the fish is not loaded.
describe('groceries for meals past the current week', () => {
  const COD_MEAL = {
    id: 'mFri', section_id: 'sd', content: 'Lemon cod bake',
    description: 'Lemon cod bake\n\nCod fillets, lemon and parsley, baked.',
    due: { date: '2026-12-11', timezone: null }, // the Friday AFTER this week's Sunday (2026-12-06)
  };
  const COD_ITEM = { id: 'gCod', content: 'Cod fillets (about 1 lb)', description: '', labels: [], section_id: null };

  const client = {
    listProjects: async () => [{ id: 'p1', name: 'Meals' }, { id: 'p2', name: 'Grocery List' }],
    listTasks: async ({ projectId }) => (projectId === 'p1' ? [COD_MEAL] : [COD_ITEM]),
    listSections: async ({ projectId }) => (projectId === 'p1' ? [{ id: 'sd', name: 'Dinner' }] : []),
  };

  test('an item needed only next week lands in buy-later, labelled with that meal', async () => {
    const s = setup({ client });
    await s.shell.go('shop');
    const later = s.root.querySelector('[data-later]');
    expect(later, 'a buy-later section should exist').not.toBeNull();
    expect(later.textContent).toMatch(/Cod fillets/);
    expect(later.textContent).toMatch(/Lemon cod bake/);
  });

  test('that meal is not among this week\'s days, but its day follows them once next week is loaded', async () => {
    const s = setup({ client });
    await s.shell.go('week');
    const thisWeek = [...s.root.querySelectorAll('.day:not([data-next])')];
    expect(thisWeek).toHaveLength(7);
    expect(thisWeek.map((d) => d.textContent).join(' ')).not.toMatch(/Lemon cod bake/);
    expect(s.root.querySelector('[data-next] [data-meal="mFri"]').closest('.day').querySelector('h2').textContent).toBe('Friday Dec 11');
  });

  test('a next-week dinner opens for reading, with no way to replan it', async () => {
    const s = setup({ client });
    await s.shell.go('meal/mFri');
    expect(s.root.querySelector('.meal-h').textContent).toMatch(/Lemon cod bake/);
    expect(s.root.querySelector('[data-not-happening]')).toBeNull();
  });
});
