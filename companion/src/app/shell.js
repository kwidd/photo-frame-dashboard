// Hash router plus tab bar. Routes: week, meal/:id, shop, setup. Dependencies are injectable.
import * as defaultCache from '../store/cache.js';
import { createClient as defaultCreateClient, TodoistAuthError } from '../todoist/client.js';
import { loadWeek } from '../model/week.js';
import { renderWeek } from '../views/week.js';
import { renderSetup } from './setup.js';

export const TOKEN_KEY = 'token';
const TABS = [['week', 'Week'], ['cook', 'Cook'], ['shop', 'Shop']];

export function normaliseRoute(route) {
  const r = typeof route === 'string' ? route.replace(/^#\/?/, '') : '';
  if (r === 'week' || r === 'shop' || r === 'setup') return r;
  if (/^meal\/[^/]+$/.test(r)) return r;
  return 'week';
}

export function mountShell(root, { onRoute = () => {}, cache = defaultCache, createClient = defaultCreateClient, today } = {}) {
  root.innerHTML = '<main class="view"></main><nav class="tabs"></nav>';
  const view = root.querySelector('main');
  const tabs = root.querySelector('nav');
  let seq = 0;

  const drawTabs = (route) => {
    const active = route.startsWith('meal/') ? 'cook' : route;
    tabs.innerHTML = TABS.map(([r, label]) => {
      const href = r === 'cook' ? '#week' : `#${r}`; // Cook has no index of its own until Task 9
      return `<a href="${href}"${r === active ? ' aria-current="page"' : ''}>${label}</a>`;
    }).join('');
  };

  function showSetup(message) {
    tabs.innerHTML = '';
    renderSetup(view, {
      message,
      onSubmit: (token) => { cache.write(TOKEN_KEY, token); go('week'); },
    });
  }

  async function go(requested) {
    const mine = ++seq;
    let route = normaliseRoute(requested);
    const stored = cache.read(TOKEN_KEY);
    const token = stored && typeof stored.value === 'string' && stored.value ? stored.value : null;
    if (!token) route = 'setup';
    onRoute(route);
    if (route === 'setup') { showSetup(''); return; }
    drawTabs(route);
    if (route === 'week') {
      const client = createClient({ token });
      const paint = (w) => { if (mine === seq) renderWeek(view, w); };
      try {
        paint(await loadWeek({ client, cache, today: today || new Date(), onCached: paint }));
      } catch (err) {
        if (!(err instanceof TodoistAuthError) || mine !== seq) throw err;
        // The token is deliberately kept: a transient 401 must not destroy a token that is hard to retype.
        onRoute('setup');
        showSetup('Todoist rejected the saved token. Please sign in again.');
      }
    } else {
      view.innerHTML = `<p class="placeholder">${route} view is not built yet.</p>`;
    }
  }

  return { go };
}
