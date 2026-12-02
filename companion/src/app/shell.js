// Hash router plus tab bar. Routes: week, meal/:id, shop, setup. Dependencies are injectable.
import * as defaultCache from '../store/cache.js';
import { createClient as defaultCreateClient, TodoistAuthError } from '../todoist/client.js';
import * as defaultQueue from '../store/queue.js';
import { loadWeek } from '../model/week.js';
import { loadGroceryTasks } from '../model/projects.js';
import { groupList } from '../grocery/group.js';
import { renderWeek } from '../views/week.js';
import { renderReading, renderStep } from '../views/meal.js';
import { renderShop } from '../views/shop.js';
import '../css/shop.css';
import { renderSetup } from './setup.js';

export const TOKEN_KEY = 'token';
export const GROCERY_CACHE_KEY = 'grocery';
const TABS = [['week', 'Week'], ['cook', 'Cook'], ['shop', 'Shop']];

export function normaliseRoute(route) {
  const r = typeof route === 'string' ? route.replace(/^#\/?/, '') : '';
  if (r === 'week' || r === 'shop' || r === 'setup') return r;
  if (/^meal\/[^/]+$/.test(r)) return r;
  return 'week';
}

export function mountShell(root, { onRoute = () => {}, cache = defaultCache, createClient = defaultCreateClient, queue = defaultQueue, today } = {}) {
  root.innerHTML = '<main class="view"></main><nav class="tabs"></nav>';
  const view = root.querySelector('main');
  const tabs = root.querySelector('nav');
  let seq = 0;
  let setupShown = false; // setup form is on screen; re-rendering it would wipe what the user typed
  // Step position per meal id, for this mount only: view state, never cached or queued. A repaint (cached
  // then fresh) keeps the cook where they were.
  const cooking = new Map();
  const shopState = {}; // refused-write notice, kept across shop redraws for this mount
  let shopStore = 'all'; // the store filter, view state for this mount only
  let rejectedToken = null; // the token Todoist refused; do not refetch with it until it changes

  const drawTabs = (route) => {
    const active = route.startsWith('meal/') ? 'cook' : route;
    tabs.innerHTML = TABS.map(([r, label]) => {
      const href = r === 'cook' ? '#week' : `#${r}`; // Cook has no index of its own until Task 9
      return `<a href="${href}"${r === active ? ' aria-current="page"' : ''}>${label}</a>`;
    }).join('');
  };

  function showSetup(message) {
    tabs.innerHTML = '';
    setupShown = true;
    renderSetup(view, {
      message,
      onSubmit: (token) => {
        if (!cache.write(TOKEN_KEY, token)) {
          showSetup('Could not save the token: browser storage is unavailable (a private window or blocked site data). Try a normal window.');
          return;
        }
        rejectedToken = null;
        go('week');
      },
    });
  }

  async function go(requested) {
    const stored = cache.read(TOKEN_KEY);
    const token = stored && typeof stored.value === 'string' && stored.value ? stored.value : null;
    // A foreground return must not rebuild the setup form while the user is mid-paste.
    if (setupShown && (!token || token === rejectedToken)) return;
    const mine = ++seq;
    let route = normaliseRoute(requested);
    if (!token) route = 'setup';
    onRoute(route);
    if (route === 'setup') { showSetup(''); return; }
    setupShown = false;
    drawTabs(route);
    if (route === 'week' || route.startsWith('meal/')) {
      const client = createClient({ token });
      let mealId = route.startsWith('meal/') ? route.slice(5) : null;
      try { if (mealId !== null) mealId = decodeURIComponent(mealId); } catch { /* hand-typed or stale hash: keep the raw id, it will not match a meal */ }
      const draw = (w) => (mealId === null ? renderWeek(view, w) : drawMeal(w, mealId));
      const paint = (w) => { if (mine === seq) draw(w); };
      try {
        paint(await loadWeek({ client, cache, today: today || new Date(), onCached: paint }));
      } catch (err) {
        if (mine !== seq) return;
        if (err instanceof TodoistAuthError) {
          // The token is deliberately kept: a transient 401 must not destroy a token that is hard to retype.
          rejectedToken = token;
          onRoute('setup');
          showSetup('Todoist rejected the saved token. Please sign in again.');
        } else {
          view.innerHTML = `<p class="banner" role="alert">Something went wrong loading the ${mealId === null ? 'week' : 'meal'}.</p><button type="button" data-retry>Try again</button>`;
          view.querySelector('[data-retry]').addEventListener('click', () => go(requested));
        }
      }
    } else if (route === 'shop') {
      await goShop(token, mine, requested);
    }
  }

  // Slim, because only these fields feed the list; the cache is the offline fallback in the shop.
  const slimTask = (t) => ({ id: t.id, content: t.content, description: t.description, labels: t.labels, sectionName: t.sectionName ?? null });

  async function goShop(token, mine, requested) {
    const client = createClient({ token });
    const when = today || new Date();
    let tasks;
    let stale = false;
    let meals = [];
    let mealsMissing = false;
    try {
      // loadWeek falls back to its own cache when offline, so meals (for the day-and-meal labels) survive either way.
      const [week, fresh] = await Promise.all([
        loadWeek({ client, cache, today: when }).then((w) => { meals = w.days.flatMap((d) => d.meals); mealsMissing = !!w.unavailable; return w; }),
        loadGroceryTasks({ client }),
      ]);
      tasks = fresh.map(slimTask);
      cache.write(GROCERY_CACHE_KEY, tasks); // a refused write only costs the offline fallback
    } catch (err) {
      if (mine !== seq) return;
      if (err instanceof TodoistAuthError) {
        rejectedToken = token;
        onRoute('setup');
        showSetup('Todoist rejected the saved token. Please sign in again.');
        return;
      }
      const hit = cache.read(GROCERY_CACHE_KEY);
      if (!hit || !Array.isArray(hit.value)) {
        view.innerHTML = '<p class="banner" role="alert">Something went wrong loading the grocery list.</p><button type="button" data-retry>Try again</button>';
        view.querySelector('[data-retry]').addEventListener('click', () => go(requested));
        return;
      }
      tasks = hit.value;
      stale = true;
    }
    if (mine !== seq) return;
    // Ticks never touch the network: the queue is local, and the only thing waiting on it is the redraw.
    const paint = () => renderShop(view, {
      list: groupList({ tasks, meals, today: when, store: shopStore }),
      queue, store: shopStore, stale, mealsMissing, state: shopState,
      onToggle: (id) => (queue.has(id) ? queue.remove(id) : queue.add({ taskId: id, op: 'complete' })),
      onStoreChange: (s) => { shopStore = s; paint(); },
    });
    paint();
  }

  function drawMeal(week, id) {
    if (week && week.unavailable) { renderWeek(view, week); return; }
    const days = Array.isArray(week && week.days) ? week.days : [];
    const all = days.flatMap((d) => d.meals);
    const meal = all.find((m) => m.id === id);
    if (!meal) {
      const p = document.createElement('p');
      p.className = 'banner';
      p.setAttribute('role', 'alert');
      p.textContent = 'That meal is not in this week\u2019s plan.';
      view.replaceChildren(p);
      return;
    }
    const byId = new Map(all.map((m) => [m.id, m]));
    const dependents = (week.edges || []).filter((e) => e.fromId === id).map((e) => byId.get(e.toId)).filter(Boolean);
    const show = () => {
      if (!cooking.has(id)) {
        renderReading(view, { meal, dependents, onStartCooking: () => { cooking.set(id, 0); show(); } });
        return;
      }
      renderStep(view, {
        meal,
        index: cooking.get(id),
        onIndex: (i) => { cooking.set(id, i); show(); },
        onExit: () => { cooking.delete(id); show(); },
      });
    };
    show();
  }

  return { go };
}
