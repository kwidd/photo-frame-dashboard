// Splits the grocery list into "buy now" and "buy closer to the day". Only an item whose provenance
// says perishable may be deferred; anything undatable, pantry or unknown stays in buy-now, because
// a missing ingredient at the stove costs more than a little lost freshness. Items are keyed by
// Todoist task id, never by name. All dates are local calendar dates. Never throws.
import { provenanceFor } from './provenance.js';
import { PANTRY_MARKERS, classify } from './perishable.js';

export const CATEGORY_ORDER = ['Produce', 'Meat', 'Pantry', 'Household'];

// Category knowledge lives here. Perishable.js only splits perishable from pantry; Pantry reuses
// its markers, the rest are the extra words needed to tell Meat, Household and Produce apart.
const HOUSEHOLD_WORDS = ['pods', 'towels', 'soap', 'detergent', 'foil', 'sponges', 'sponge', 'bags', 'wipes', 'tissue'];
const MEAT_WORDS = ['shrimp', 'cod', 'salmon', 'fillet', 'fillets', 'beef', 'chicken', 'pork', 'lamb', 'mince', 'sausage', 'sausages', 'bacon', 'steak', 'tuna', 'fish'];

export const STORES = ['costco', 'market'];
export const DEFAULT_STORE = 'market';

// The store is named by the Todoist section or any label, ignoring case and a leading "@".
// Anything that names no known store is the default store.
export function storeFor(task) {
  const names = [task && task.sectionName, ...(task && Array.isArray(task.labels) ? task.labels : [])];
  for (const n of names) {
    if (typeof n !== 'string') continue;
    const id = n.trim().replace(/^@/, '').toLowerCase();
    if (STORES.includes(id)) return id;
  }
  return DEFAULT_STORE;
}
const PRODUCE_WORDS = ['cauliflower', 'leek', 'leeks', 'lemon', 'lemons', 'lime', 'limes', 'onion', 'onions', 'garlic', 'carrot', 'carrots', 'beans', 'lettuce', 'cucumber', 'pepper', 'peppers', 'apple', 'apples', 'berries', 'herbs', 'potatoes', 'broccoli'];

const words = (s) => String(s).toLowerCase().split(/[^a-z]+/);
const hasAny = (tokens, list) => tokens.some((t) => list.includes(t));

// Category comes only from the item name. A Todoist section names a store, never an aisle.
export function categoryFor(task) {
  const name = task && typeof task.content === 'string' ? task.content : '';
  const tokens = words(name);
  if (hasAny(tokens, HOUSEHOLD_WORDS)) return 'Household';
  if (classify(name) === 'pantry' || hasAny(tokens, PANTRY_MARKERS)) return 'Pantry';
  if (hasAny(tokens, MEAT_WORDS)) return 'Meat';
  return classify(name) === 'perishable' || hasAny(tokens, PRODUCE_WORDS) ? 'Produce' : 'Pantry';
}

// A day as a count of local calendar days, so DST and time of day never shift it.
function dayNumber(value) {
  let y; let m; let d;
  const iso = typeof value === 'string' ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (iso) { y = +iso[1]; m = +iso[2] - 1; d = +iso[3]; } else {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    y = date.getFullYear(); m = date.getMonth(); d = date.getDate();
  }
  return Date.UTC(y, m, d) / 86400000;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekday = (day) => WEEKDAYS[new Date(day * 86400000).getUTCDay()];

function earliestNeed(provenance) {
  let best = null;
  for (const n of provenance.needs) {
    const day = dayNumber(n.date);
    if (day !== null && (best === null || day < best.day)) best = { day, title: n.title };
  }
  return best;
}

export function groupList({ tasks, meals, today, horizonDays = 2, store = 'all' } = {}) {
  const todayDay = dayNumber(today ?? new Date()) ?? dayNumber(new Date());
  const horizon = Number.isFinite(horizonDays) ? horizonDays : 2;
  const wanted = typeof store === 'string' ? store.toLowerCase() : 'all';
  const now = new Map();
  const later = [];

  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task || typeof task !== 'object' || task.id == null) continue;
    const itemStore = storeFor(task);
    if (wanted !== 'all' && itemStore !== wanted) continue;

    const provenance = provenanceFor(task, meals);
    const need = earliestNeed(provenance);
    const fresh = provenance.perishable && need !== null;
    const item = {
      id: task.id,
      name: typeof task.content === 'string' ? task.content : '',
      store: itemStore,
      provenance,
      label: fresh ? `${weekday(need.day)} · ${need.title}` : null,
    };
    if (fresh && need.day - todayDay > horizon) {
      later.push({ item, day: need.day });
    } else {
      const category = categoryFor(task);
      if (!now.has(category)) now.set(category, []);
      now.get(category).push(item);
    }
  }

  const rank = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i === -1 ? CATEGORY_ORDER.length : i; };
  const buyNow = [...now.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map((category) => ({ category, items: now.get(category) }));
  const buyLater = later.sort((a, b) => a.day - b.day).map((e) => e.item);
  return { buyNow, buyLater, counts: { now: buyNow.reduce((n, c) => n + c.items.length, 0), later: buyLater.length } };
}
