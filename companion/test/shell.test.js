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
    const s = setup();
    await s.shell.go('shop');
    expect(s.root.querySelector('[data-category], [data-empty]')).not.toBeNull();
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
    const files = ['views/week.js', 'views/shop.js', 'views/meal.js', 'app/shell.js', 'app/setup.js'];
    expect(readdirSync(`${process.cwd()}/src/views`).sort()).toEqual(['meal.js', 'shop.js', 'week.js']);
    for (const f of files) {
      const src = readFileSync(`${process.cwd()}/src/${f}`, 'utf8');
      for (const m of src.matchAll(/class="banner([^"]*)"/g)) {
        expect(m[1], `${f}: ${m[0]}`).toMatch(/banner-(error|warn|info)/);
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
