// The week model: dated tasks of the Meals project grouped into seven local days from Monday.
// Network first, cache as the fallback; an auth failure is never hidden behind the cache.
import { parseRecipe } from '../recipe/parse.js';
import { chainEdges } from '../recipe/chain.js';
import { TodoistAuthError } from '../todoist/client.js';
import { dueDate } from '../todoist/due.js';
import { findProjects, MEALS_PROJECT, GROCERY_PROJECT } from './projects.js';

export { MEALS_PROJECT, GROCERY_PROJECT };
export const WEEK_CACHE_KEY = 'week';
// The week view shows one meal per day: the Dinner section. Other sections stay loaded on the week.
export const DINNER_SECTION = 'Dinner';

// Meals after Sunday are returned separately, in `upcoming`. The week view never shows them; the
// grocery list needs them, because "buy the fish nearer the day" is impossible to say if the only
// meals in memory end on Sunday -- the case this app was asked for was fish bought on a Saturday
// for the following Friday. loadWeek already fetches and caches every dated task in the project,
// so this costs no extra request; build() was discarding them.
//
// Capped, because the shop labels an item with a weekday and a dish ("Fri · Cod bake"). Two weeks
// is as far as that label can reach before "Fri" starts being able to mean a month away.
export const UPCOMING_HORIZON_DAYS = 14;

// The local calendar day a Todoist due value names, as a local Date at midnight, or null when there
// is no readable day. Delegated to the one due-day reader in src/todoist/due.js: this module and
// src/todoist/write.js must never disagree about which night a task is on, or the app previews a
// change to one night and writes another.
export const localDate = dueDate;

const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function weekDays(today) {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const back = (base.getDay() + 6) % 7; // Monday = 0
  return Array.from({ length: 7 }, (_, i) => ({
    date: new Date(base.getFullYear(), base.getMonth(), base.getDate() - back + i),
    meals: [],
  }));
}

// Only these fields are cached; the recipe is re-parsed on read.
const slim = (t) => ({ id: t.id, content: t.content, description: t.description, date: t.due.date, sectionName: t.sectionName ?? null });

function build(rawTasks, today, problems) {
  const days = weekDays(today);
  const slot = new Map(days.map((d) => [key(d.date), d]));
  const lastDay = days[days.length - 1].date;
  const limit = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + UPCOMING_HORIZON_DAYS);
  const upcoming = [];
  for (const t of Array.isArray(rawTasks) ? rawTasks : []) {
    const date = t && typeof t === 'object' ? localDate(t.date) : null;
    if (!date) continue;
    const day = slot.get(key(date));
    if (!day && !(date > lastDay && date <= limit)) continue;
    const recipe = parseRecipe(typeof t.description === 'string' ? t.description : '');
    const sectionName = typeof t.sectionName === 'string' ? t.sectionName : null;
    const meal = { id: t.id, title: t.content, content: t.content, date, recipe, sectionName };
    if (!day) {
      // Parse problems are deliberately NOT collected for these. They are off-screen, so a note
      // about one is advice a cook cannot act on from any view, and there can be a fortnight of them.
      upcoming.push(meal);
      continue;
    }
    // Only the recipes this app renders. The Meals project also holds dated tasks outside the
    // Dinner section (lunches, reminders, notes); reporting their parse problems buries the ones a
    // cook can act on under dozens no screen can show.
    if (sectionName === DINNER_SECTION) for (const p of recipe.problems) problems.push(`${t.content}: ${p}`);
    day.meals.push(meal);
  }
  upcoming.sort((a, b) => a.date - b.date);
  // Chain edges stay a week-view feature: an arrow to a meal no day on screen shows has nowhere to
  // point, so upcoming meals are not given to chainEdges.
  return { days, upcoming, edges: chainEdges(days.flatMap((d) => d.meals)), next: nextWeek(lastDay, upcoming) };
}

// Next Monday to Sunday, drawn read-only below this week once its plan is in Todoist: the plan
// is loaded on Friday, and without this a cook opening the app at the weekend sees only the week
// that is ending. Built from `upcoming`, so it costs no request. Its chain edges are its own: a
// leftovers line points within the week it is drawn in. Nothing here can be replanned -- a repair
// only ever re-dates a dinner of the current week.
function nextWeek(lastDay, upcoming) {
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1 + i),
    meals: [],
  }));
  const slot = new Map(days.map((d) => [key(d.date), d]));
  for (const m of upcoming) {
    const day = slot.get(key(m.date));
    if (day) day.meals.push(m);
  }
  return { days, edges: chainEdges(days.flatMap((d) => d.meals)) };
}

// `projects` is an already-resolved (or in-flight) findProjects lookup, so a caller that needs both
// the week and the grocery list pays for one listProjects round trip rather than two.
//
// Two different facts about the data, never conflated: `fromCache` says this came off the device,
// `stale` says the network failed. The first paint of a visit is fromCache and NOT stale -- the
// request has not failed and usually will not, and claiming otherwise cried wolf on every weak
// signal in a shop.
export async function loadWeek({ client, cache, today = new Date(), onCached, projects } = {}) {
  const problems = [];
  const cached = cache.read(WEEK_CACHE_KEY);
  const cachedTasks = cached && Array.isArray(cached.value) ? cached.value : null;
  if (cachedTasks && onCached) {
    try { onCached({ ...build(cachedTasks, today, []), stale: false, fromCache: true, unavailable: null, problems: [] }); } catch { /* a view error must not stop the refresh */ }
  }
  try {
    const { meals } = await (projects ?? findProjects(client));
    if (!meals) {
      problems.push(`No Todoist project named "${MEALS_PROJECT}" was found.`);
      return { ...build([], today, problems), stale: false, fromCache: false, unavailable: 'no-project', problems };
    }
    const [all, sections] = await Promise.all([
      client.listTasks({ projectId: meals.id }),
      client.listSections({ projectId: meals.id }),
    ]);
    const names = new Map((sections || []).map((s) => [s.id, s.name]));
    const tasks = all
      .filter((t) => t && t.due && localDate(t.due.date))
      .map((t) => ({ ...t, sectionName: names.get(t.section_id) ?? null }));
    const raw = tasks.map(slim);
    cache.write(WEEK_CACHE_KEY, raw);
    return { ...build(raw, today, problems), stale: false, fromCache: false, unavailable: null, problems };
  } catch (err) {
    if (err instanceof TodoistAuthError) throw err;
    return { ...build(cachedTasks || [], today, problems), stale: true, fromCache: !!cachedTasks, unavailable: cachedTasks ? null : 'offline', problems };
  }
}
