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

  test('meal and shop routes show an obvious placeholder', async () => {
    const s = setup();
    await s.shell.go('meal/abc');
    expect(s.last()).toBe('meal/abc');
    expect(s.root.textContent).toMatch(/not built yet/i);
    await s.shell.go('shop');
    expect(s.root.textContent).toMatch(/not built yet/i);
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

  test('the real cache module satisfies the read/write contract the shell uses', () => {
    expect(typeof realCache.read).toBe('function');
    expect(typeof realCache.write).toBe('function');
  });
});
