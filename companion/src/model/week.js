// The week model: dated tasks of the Meals project grouped into seven local days from Monday.
// Network first, cache as the fallback; an auth failure is never hidden behind the cache.
import { parseRecipe } from '../recipe/parse.js';
import { chainEdges } from '../recipe/chain.js';
import { TodoistAuthError } from '../todoist/client.js';
import { findProjects, MEALS_PROJECT, GROCERY_PROJECT } from './projects.js';

export { MEALS_PROJECT, GROCERY_PROJECT };
export const WEEK_CACHE_KEY = 'week';
// The week view shows one meal per day: the Dinner section. Other sections stay loaded on the week.
export const DINNER_SECTION = 'Dinner';

// Todoist due.date is "YYYY-MM-DD" or a floating "YYYY-MM-DDTHH:MM:SS" with no zone. Both are
// local calendar days, so take the first 10 characters and build the Date from parts.
// new Date(string) would read the date-only shape as UTC midnight and shift the weekday.
export function localDate(value) {
  const m = typeof value === 'string' ? value.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return Number.isNaN(d.getTime()) ? null : d;
}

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
  for (const t of Array.isArray(rawTasks) ? rawTasks : []) {
    const date = t && typeof t === 'object' ? localDate(t.date) : null;
    const day = date && slot.get(key(date));
    if (!day) continue;
    const recipe = parseRecipe(typeof t.description === 'string' ? t.description : '');
    const sectionName = typeof t.sectionName === 'string' ? t.sectionName : null;
    // Only the recipes this app renders. The Meals project also holds dated tasks outside the
    // Dinner section (lunches, reminders, notes); reporting their parse problems buries the ones a
    // cook can act on under dozens no screen can show.
    if (sectionName === DINNER_SECTION) for (const p of recipe.problems) problems.push(`${t.content}: ${p}`);
    day.meals.push({ id: t.id, title: t.content, content: t.content, date, recipe, sectionName });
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
