// Hash router plus tab bar. Routes: week, meal/:id, replan/:id, shop, settings, setup. Dependencies are injectable.
import * as defaultCache from '../store/cache.js';
import { createClient as defaultCreateClient, TodoistAuthError } from '../todoist/client.js';
import * as defaultQueue from '../store/queue.js';
import { loadWeek, DINNER_SECTION } from '../model/week.js';
import { findProjects, loadGroceryTasks } from '../model/projects.js';
import { groupList } from '../grocery/group.js';
import { renderWeek, SETTINGS_LINK } from '../views/week.js';
import { renderReading, renderStep, mealTitle } from '../views/meal.js';
import { renderShop } from '../views/shop.js';
import { renderReplan } from '../views/replan.js';
import { renderApplied } from '../views/applied.js';
import { renderSettings } from '../views/settings.js';
import { unresolvedChainLines } from '../recipe/chain.js';
import { repairFor } from '../replan/repair.js';
import { deltaFor } from '../replan/delta.js';
import { applyRepair } from '../replan/apply.js';
import { createWriter as defaultCreateWriter } from '../todoist/write.js';
import '../css/shop.css';
import '../css/replan.css'; // also defines .visually-hidden, which the preview's screen-reader text needs
import { renderSetup } from './setup.js';

export const TOKEN_KEY = 'token';
export const GROCERY_CACHE_KEY = 'grocery';
// The write capability. Absent means off, and only an exact `true` means on: see writesEnabled().
export const WRITES_KEY = 'writes-enabled';
const TABS = [['week', 'Week'], ['cook', 'Cook'], ['shop', 'Shop']];

// Every meal the grocery list may date an item against: the seven days on screen, plus the meals
// loadWeek returns in `upcoming` for the fortnight after them. The week view deliberately shows
// only the seven; the shop needs the rest, or it can never tell you to buy next Friday's fish
// nearer the day. Tolerates a week built before `upcoming` existed, e.g. one read from an old cache.
const datableMeals = (w) => [
  ...(w && Array.isArray(w.days) ? w.days.flatMap((d) => d.meals) : []),
  ...(w && Array.isArray(w.upcoming) ? w.upcoming : []),
];

export function normaliseRoute(route) {
  const r = typeof route === 'string' ? route.replace(/^#\/?/, '') : '';
  if (r === 'week' || r === 'shop' || r === 'settings' || r === 'setup') return r;
  if (/^(meal|replan)\/[^/]+$/.test(r)) return r;
  return 'week';
}

export function mountShell(root, { onRoute = () => {}, cache = defaultCache, createClient = defaultCreateClient, queue = defaultQueue, today, proposeRepair = repairFor, createWriter = defaultCreateWriter } = {}) {
  root.innerHTML = '<main class="view"></main><nav class="tabs"></nav>';
  const view = root.querySelector('main');
  const tabs = root.querySelector('nav');
  let seq = 0;
  let setupShown = false; // setup form is on screen; re-rendering it would wipe what the user typed
  // Step position per meal id, for this mount only: view state, never cached or queued. A repaint (cached
  // then fresh) keeps the cook where they were.
  const cooking = new Map();
  const shopState = {}; // refused-write notice, kept across shop redraws for this mount
  // The outcome of an applied repair, for this mount only, keyed by meal id: view state, never
  // cached or queued. It is kept because the outcome paints without changing the hash, which stays
  // `#replan/<id>`, and main.js re-runs go(location.hash) on every visibilitychange. Without this,
  // one app switch rebuilt the preview -- losing the notice saying which nights failed and the
  // notice saying the planner was not told, the two messages that exist precisely because nothing
  // is retried and the planner is blind, and putting a live Approve back on screen for a repair
  // already applied. The README's own first-real-write procedure instructs that switch at step 2.
  const outcomes = new Map();
  let shopStore = 'all'; // the store filter, view state for this mount only
  let rejectedToken = null; // the token Todoist refused; do not refetch with it until it changes
  let cookHref = '#week'; // Cook has no index of its own, so it goes to tonight's dinner
  let currentRoute = 'week';
  let settingsSaveFailed = false; // storage refused the last change to the write capability

  const drawTabs = (route) => {
    const active = route.startsWith('meal/') ? 'cook' : (route.startsWith('replan/') ? 'week' : route);
    tabs.innerHTML = TABS.map(([r, label]) => {
      const href = r === 'cook' ? cookHref : `#${r}`;
      return `<a href="${href}"${r === active ? ' aria-current="page"' : ''}>${label}</a>`;
    }).join('');
  };

  const dayKey = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : null);

  // Point the Cook tab at tonight's dinner. Two of three tabs used to navigate to the same screen,
  // which reads as a bug on first tap. With no dinner tonight it goes to the week, which is the
  // only other honest destination. The id is encoded: it comes from Todoist.
  const noteTonight = (w) => {
    const wanted = dayKey(today || new Date());
    const meals = (w && Array.isArray(w.days) ? w.days : []).flatMap((d) => d.meals);
    const tonight = meals.find((m) => m && m.sectionName === DINNER_SECTION && dayKey(m.date) === wanted);
    const next = tonight && tonight.id != null ? `#meal/${encodeURIComponent(tonight.id)}` : '#week';
    if (next === cookHref) return;
    cookHref = next;
    if (currentRoute !== 'setup') drawTabs(currentRoute);
  };

  // `canRetry` is true when a token is stored, so a transient 401 can be retried without the user
  // retyping a token they cannot read and may never have kept a copy of.
  function showSetup(message, { canRetry = false } = {}) {
    tabs.innerHTML = '';
    setupShown = true;
    renderSetup(view, {
      message,
      onRetry: canRetry ? () => { rejectedToken = null; setupShown = false; go('week'); } : null,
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
    currentRoute = route;
    onRoute(route);
    if (route === 'setup') { showSetup('', { canRetry: !!token }); return; }
    setupShown = false;
    drawTabs(route);
    if (route === 'week' || route.startsWith('meal/') || route.startsWith('replan/')) {
      const client = createClient({ token });
      const replan = route.startsWith('replan/');
      let mealId = route === 'week' ? null : route.slice(replan ? 7 : 5);
      try { if (mealId !== null) mealId = decodeURIComponent(mealId); } catch { /* hand-typed or stale hash: keep the raw id, it will not match a meal */ }
      const draw = (w) => (mealId === null ? renderWeek(view, w) : drawMeal(w, mealId));
      const paint = (w) => { if (mine !== seq) return; noteTonight(w); draw(w); };
      // The replan preview is a consent screen, so it is drawn once, when both the week and the grocery
      // list are known. A cached first paint would show the groceries as empty while they are unread.
      const projects = replan ? findProjects(client) : undefined;
      const grocery = replan ? readGrocery(client, projects) : null;
      try {
        const w = await loadWeek({ client, cache, today: today || new Date(), onCached: replan ? undefined : paint, projects });
        if (replan) {
          const g = await grocery;
          if (mine !== seq) return;
          noteTonight(w);
          // A write survives a route change, so the outcome paints only while this route is still
          // the one on screen.
          drawReplan(w, mealId, token, g, () => mine === seq);
        } else paint(w);
      } catch (err) {
        if (mine !== seq) return;
        if (err instanceof TodoistAuthError) {
          // The token is deliberately kept: a transient 401 must not destroy a token that is hard to retype.
          rejectedToken = token;
          onRoute('setup');
          showSetup('Todoist rejected the saved token. Please sign in again.', { canRetry: true });
        } else {
          // The Settings link is here for the same reason the week view's offline screen has one: a
          // week that could not be loaded must not leave the write capability unreachable, and this
          // is the other way a week fails to load.
          view.innerHTML = `<p class="banner banner-error" role="alert">Something went wrong loading the ${mealId === null ? 'week' : (replan ? 'plan' : 'meal')}.</p><button type="button" data-retry>Try again</button>${SETTINGS_LINK}`;
          view.querySelector('[data-retry]').addEventListener('click', () => go(requested));
        }
      }
    } else if (route === 'shop') {
      await goShop(token, mine, requested);
    } else if (route === 'settings') {
      settingsSaveFailed = false; // a fresh visit, not the failure of the last tap
      drawSettings();
    }
  }

  // Slim, because only these fields feed the list; the cache is the offline fallback in the shop.
  const slimTask = (t) => ({ id: t.id, content: t.content, description: t.description, labels: t.labels, sectionName: t.sectionName ?? null });

  // A queued tick whose task is no longer in the grocery project can never be matched to a row
  // again: Todoist excludes completed tasks, and next week's plan brings new ids. Left alone the
  // entry sits in the banner for ever, counting a check that matches nothing on screen and that the
  // user has no control to clear -- and a number that only rises gets ignored, which defeats the
  // banner. Forgetting it is NOT a sync: nothing is sent, nothing is drained, no write of any kind
  // happens. It drops a local note whose subject is already complete in Todoist, so a future replay
  // of that note would have been a no-op anyway.
  //
  // Only ever on a fresh, successful fetch of the WHOLE grocery project. Never on the stale or
  // offline path (the fetched set is the cache, not the truth) and never when the project was not
  // found (a renamed project is not an empty project, and that would wipe the whole queue).
  const forgetOrphanedTicks = (fetched, groceryProject) => {
    if (!groceryProject) return;
    try {
      const live = new Set(fetched.map((t) => String(t.id)));
      for (const e of queue.list()) if (!live.has(String(e.taskId))) queue.remove(e.taskId);
    } catch { /* an over-counting banner beats a broken shop screen */ }
  };

  const savedGrocery = () => {
    try {
      const hit = cache.read(GROCERY_CACHE_KEY);
      return hit && Array.isArray(hit.value) ? hit.value : null;
    } catch { return null; }
  };

  async function goShop(token, mine, requested) {
    const client = createClient({ token });
    const when = today || new Date();
    let tasks;
    let stale = false;
    let fromCache = false;
    let meals = [];
    let mealsMissing = false;
    let groceryMissing = false;
    // One project lookup for both loaders: this screen used to spend two paginated listProjects
    // round trips per visit, on the connection least able to afford them.
    const projects = findProjects(client);
    // loadWeek hands the cached week back synchronously, before it awaits anything, so `meals` is
    // populated in time for the cache-first paint below.
    const weekLoad = loadWeek({
      client, cache, today: when, projects, onCached: (w) => { meals = datableMeals(w); noteTonight(w); },
    });
    // Cache-first. This screen is read standing in an aisle: show the saved list at once, labelled
    // as refreshing rather than as failed, instead of leaving the previous route on screen.
    const saved = savedGrocery();
    if (saved && mine === seq) { tasks = saved; fromCache = true; paintShop(); }
    try {
      // loadWeek falls back to its own cache when offline, so meals (for the day-and-meal labels) survive either way.
      const [, fresh] = await Promise.all([
        weekLoad.then((w) => { meals = datableMeals(w); mealsMissing = !!w.unavailable; noteTonight(w); return w; }),
        loadGroceryTasks({ client, projects }),
      ]);
      fromCache = false;
      if (fresh === null) {
        // The project was not found: say so, and leave the saved list alone. A renamed project is
        // not an empty one, and writing [] here would destroy the offline list.
        groceryMissing = true;
        tasks = [];
      } else {
        tasks = fresh.map(slimTask);
        cache.write(GROCERY_CACHE_KEY, tasks); // a refused write only costs the offline fallback
        forgetOrphanedTicks(tasks, (await projects).grocery);
      }
    } catch (err) {
      if (mine !== seq) return;
      if (err instanceof TodoistAuthError) {
        rejectedToken = token;
        onRoute('setup');
        showSetup('Todoist rejected the saved token. Please sign in again.', { canRetry: true });
        return;
      }
      const hit = savedGrocery();
      if (!hit) {
        view.innerHTML = '<p class="banner banner-error" role="alert">Something went wrong loading the grocery list.</p><button type="button" data-retry>Try again</button>';
        view.querySelector('[data-retry]').addEventListener('click', () => go(requested));
        return;
      }
      tasks = hit;
      stale = true;
      fromCache = true;
    }
    if (mine !== seq) return;
    paintShop();

    // Ticks never touch the network: the queue is local, and the only thing waiting on it is the redraw.
    function paintShop() {
      renderShop(view, {
        list: groupList({ tasks, meals, today: when, store: shopStore }),
        queue, store: shopStore, stale, fromCache, mealsMissing, groceryMissing, state: shopState,
      // Defensive: this runs inside a click listener, so a throw here escapes the listener, leaves
      // no refusal on screen and makes the shop stop responding to taps. A failure returns false,
      // which renderShop says out loud.
        onToggle: (id) => {
          try { return queue.has(id) ? queue.remove(id) : queue.add({ taskId: id, op: 'complete' }); } catch { return false; }
        },
        onStoreChange: (s) => { shopStore = s; paintShop(); },
      });
    }
  }

  // Permission to write, as stored. Strictly `true`: a stored string, number or object -- a
  // half-written value, or anything another version of this app might leave behind -- is not
  // permission, and an unreadable cache is not permission either. It fails closed.
  const writesEnabled = () => {
    try {
      const hit = cache.read(WRITES_KEY);
      return !!hit && hit.value === true;
    } catch { return false; }
  };

  // renderSettings holds no state, so the stored value is re-read on every paint and the checkbox on
  // screen is always what the writer would be given. The redraw after a tap happens only to show or
  // clear the could-not-be-saved notice; on the ordinary path the checkbox is left alone, so the
  // control the user just tapped keeps focus.
  function drawSettings() {
    renderSettings(view, {
      allowWrites: writesEnabled(),
      saveFailed: settingsSaveFailed,
      onAllowWrites: (value) => {
        // A falsy return is a refusal, as it is for the token: the setting is not stored, so the
        // capability has not changed and the screen must not claim it has.
        let ok;
        try { ok = cache.write(WRITES_KEY, value === true); } catch { ok = false; }
        const was = settingsSaveFailed;
        settingsSaveFailed = !ok;
        if (!ok || was) drawSettings();
      },
    });
  }

  const showMissingMeal = () => {
    const p = document.createElement('p');
    p.className = 'banner banner-error';
    p.setAttribute('role', 'alert');
    p.textContent = 'That meal is not in this week\u2019s plan.';
    view.replaceChildren(p);
  };

  // The grocery list for the replan preview: fetched, falling back to the saved copy, and never
  // reported as empty when it was not read. Never rejects.
  async function readGrocery(client, projects) {
    try {
      const fresh = await loadGroceryTasks({ client, projects });
      if (fresh !== null) return { tasks: fresh.map(slimTask), state: 'fresh' };
    } catch { /* fall through to the saved copy */ }
    const saved = savedGrocery();
    return saved ? { tasks: saved, state: 'stale' } : { tasks: [], state: 'unreadable' };
  }

  // What a finished run says, painted in place of the proposal it came from. `onBack` is also the
  // only thing that clears the kept outcome, so the screen can be used again afterwards. The
  // heading is carried on the entry rather than recomputed from the week: by the time this is
  // painted again the dish may no longer be in the week at all -- a hold clears its due date, and
  // the week model keeps only dated tasks -- and the report must not depend on finding it.
  function paintOutcome(id, entry) {
    const said = typeof entry.said === 'string' ? entry.said : '';
    const back = () => { outcomes.delete(id); window.location.hash = '#week'; };
    if (entry.kind === 'threw') {
      // What landed is unknown and saying so is the only honest outcome. It is kept like any other
      // outcome, because a repaint that replaced it with a live Approve would be the worse answer.
      const p = document.createElement('p');
      p.className = 'banner banner-error';
      p.setAttribute('role', 'alert');
      p.textContent = 'Something went wrong applying this plan. Check the dates in Todoist before trying again.';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'replan-back';
      button.setAttribute('data-back', '');
      button.textContent = 'Back to the week';
      button.addEventListener('click', back);
      view.replaceChildren(p, button);
      return;
    }
    renderApplied(view, { said, result: entry.result, onBack: back });
  }

  // The replan preview, and the one place in the app where approval turns into writes. The writer is
  // built from the injectable factory so the real guard is what the route is tested against.
  // `isCurrent` says whether this route is still the one on screen; a write outlives a route change.
  function drawReplan(week, id, token, grocery, isCurrent) {
    // The report of a finished run comes first, ahead of every reason this function has for
    // painting something else. This repair has already been run: it is never a preview again and
    // never offers another Approve, and the report is the only record that the writes happened,
    // because nothing is retried and the planner was not told. Both of the returns below would
    // destroy it, and one of them does so on the README's own first-real-write path: step 1 is a
    // hold, which clears the dish's due date, the week model keeps only tasks that have one, so
    // the refetch of step 2's app switch comes back without that meal at all. It is only cleared
    // by "Back to the week".
    const done = outcomes.get(id);
    if (done) { paintOutcome(id, done); return; }
    if (week && week.unavailable) { renderWeek(view, week); return; }
    const days = Array.isArray(week && week.days) ? week.days : [];
    const meals = days.flatMap((d) => d.meals);
    const meal = meals.find((m) => m.id === id);
    if (!meal) { showMissingMeal(); return; }
    const said = `${mealTitle(meal)} is not happening`;
    // Taken from the week this screen was built from, not from the repair: a repair may only ever
    // re-date a dinner of the week on screen.
    const dinnerIds = meals.filter((m) => m && m.sectionName === DINNER_SECTION).map((m) => m.id);
    let repair;
    try { repair = proposeRepair({ meals, changedId: id, today: today || new Date() }); } catch { repair = null; }
    if (!repair || typeof repair !== 'object') repair = { ok: false, out: null, moves: [], holds: [], checks: [], problems: ['The repair could not be worked out.'] };
    // Provenance for the checks panel, decided by WHICH FUNCTION was called and never read off the
    // repair: only the in-process engine re-derives each guarantee from its own computed result, so
    // only its checks may be shown as machine-verified. A repair arriving through the seam -- the
    // Worker's cloud repair, over the network -- is making a claim about itself, and the spec is
    // explicit that the preview must not imply those were checked. Any `verified` the repair set
    // itself is overwritten here.
    const verified = proposeRepair === repairFor;
    if (Array.isArray(repair.checks)) {
      repair = { ...repair, checks: repair.checks.map((c) => (c && typeof c === 'object' ? { ...c, verified } : c)) };
    }
    let delta;
    try { delta = deltaFor({ repair, tasks: grocery.tasks, meals: datableMeals(week), queue }); } catch { delta = undefined; }
    // Chain lines the resolver could not place. Computed from the week rather than taken from the
    // repair, so it is said no matter who proposed the repair: a line that resolves to nothing yields no
    // edge, so no repair can follow it, and a preview that said nothing would imply the chain was
    // fully understood -- the spec's named anti-goal.
    let unresolved;
    try { unresolved = unresolvedChainLines(meals); } catch { unresolved = []; }
    // The capability becomes the writer's `enabled` here and nowhere else, so with it off setDueDate
    // makes no request of any kind. Nothing on this screen can turn it on. It is read again at the
    // tap, below, because the screen can outlive the answer it was painted with.
    const enabledAtPaint = writesEnabled();
    const writer = createWriter({ token, enabled: enabledAtPaint });
    let applying = false;

    const approve = async () => {
      if (applying) return; // one run per approval: nothing here is retried
      applying = true;
      paintPreview(); // the button says "Applying…" while the writes are in flight
      let result;
      try {
        // The tap is what decides, not the paint: in a second view, or a tab left open, the owner
        // can take the capability back -- or grant it -- after this preview was drawn. So the stored
        // answer is read again here and the writer rebuilt when it has changed, which lets this
        // moment grant as well as block. A permission that no longer exists cannot be spent by a
        // screen that predates its withdrawal, and one granted since is not refused by a screen
        // that predates the grant, which would have sent the owner to turn on a toggle already on.
        // Either way the verdict is write.js's own: a writer built with `enabled: false` refuses
        // before any request, which is the blocked outcome the result screen already states.
        const enabledNow = writesEnabled();
        const permitted = enabledNow === enabledAtPaint ? writer : createWriter({ token, enabled: enabledNow });
        // The only ids this run may name: the dinners of the week that is on screen. `repair` can
        // come from the proposeRepair seam -- a Worker-supplied repair, over the network -- so the
        // README's promise that nothing outside this week's dinners is ever written to is enforced
        // here rather than assumed from the in-process engine's behaviour.
        result = await applyRepair({ repair, writer: permitted, allowedIds: dinnerIds });
      } catch {
        // The last resort. applyRepair gives every entry a verdict, a writer that throws included,
        // so this is reached only by a repair whose entries it cannot even describe — possible
        // because proposeRepair is a seam. What landed is then unknown, and saying so is the only
        // honest outcome; guessing would be worse. A throw must also not escape a click listener.
        applying = false;
        outcomes.set(id, { kind: 'threw', said });
        if (!isCurrent()) return;
        paintOutcome(id, outcomes.get(id));
        return;
      }
      applying = false;
      // Kept before anything is painted, and whether or not this route is still on screen: a report
      // that cannot be drawn now is deferred to the next visit to this screen, never dropped. It is
      // the only record that these writes happened, because nothing here is retried and the planner
      // was not told.
      outcomes.set(id, { kind: 'result', result, said });
      if (!isCurrent()) return;
      paintOutcome(id, outcomes.get(id));
    };

    const paintPreview = () => {
      renderReplan(view, {
        repair, delta, said, applying, unresolved,
        onApprove: approve,
        onDiscard: () => { window.location.hash = '#week'; },
      });
      // renderReplan states only what it is given, so an unread list is said here: an empty groceries
      // section would read as "nothing to buy" when the list was never looked at.
      const section = view.querySelector('.replan-groceries');
      if (section && grocery.state !== 'fresh') {
        const p = document.createElement('p');
        p.className = 'banner banner-warn';
        p.setAttribute('role', 'status');
        if (grocery.state === 'unreadable') {
          p.setAttribute('data-grocery-unreadable', '');
          p.textContent = 'The grocery list could not be read, so this preview does not show what happens to your shopping. Check the Shop tab before applying.';
          section.replaceChildren(Object.assign(document.createElement('h2'), { textContent: 'Groceries' }), p);
        } else {
          p.setAttribute('data-grocery-stale', '');
          p.textContent = 'The grocery list could not be refreshed, so this uses the saved copy, which may be out of date.';
          section.insertBefore(p, section.children[1] || null);
        }
      }
    };

    paintPreview();
  }

  function drawMeal(week, id) {
    if (week && week.unavailable) { renderWeek(view, week); return; }
    const days = Array.isArray(week && week.days) ? week.days : [];
    // A dinner of next week opens too, once the week view shows it. It is looked up after this
    // week's, with that week's own chain edges, and it is read-only: the repair works on this week.
    const nextDays = week && week.next && Array.isArray(week.next.days) ? week.next.days : [];
    let all = days.flatMap((d) => d.meals);
    let edges = week.edges || [];
    let meal = all.find((m) => m.id === id);
    const upcoming = !meal;
    if (upcoming) {
      all = nextDays.flatMap((d) => d.meals);
      edges = (week.next && week.next.edges) || [];
      meal = all.find((m) => m.id === id);
    }
    if (!meal) { showMissingMeal(); return; }
    const byId = new Map(all.map((m) => [m.id, m]));
    const dependents = edges.filter((e) => e.fromId === id).map((e) => byId.get(e.toId)).filter(Boolean);
    const show = () => {
      if (!cooking.has(id)) {
        renderReading(view, { meal, dependents, upcoming, onStartCooking: () => { cooking.set(id, 0); show(); } });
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
