// Answers "which meal and day is this grocery item for, and is it perishable?" so the list can be
// split into buy-now and buy-closer-to-the-day. Provenance is read from the Todoist task
// description (never the content or labels): a declared line wins, otherwise it is inferred from
// recipe ingredient lines. Nothing here throws.
import { classify } from './perishable.js';

const NONE = () => ({ source: 'none', perishable: false, needs: [] });

// Strips a trailing parenthesised quantity and lower-cases: "Cod fillets (about 1 lb)" -> "cod fillets".
export function normaliseItemName(name) {
  if (typeof name !== 'string') return '';
  return name.replace(/\s*\([^()]*\)\s*$/, '').trim().toLowerCase();
}

// A declaration names task ids, which is all the planner will ever emit: no whitespace, no
// punctuation beyond - and _. A freeform description line that happens to begin "for:" ("for:
// Sunday dinner, ask Sam") is prose, and reading it as a declaration both invents ids out of
// sentence fragments and suppresses inference, which is the only provenance a hand-added item has.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// Parses a `for: m1, m2 | perishable: true` line out of a description. Other lines are ignored.
// `perishable` is null when the line omits the flag: omitted is unknown, not false, and the caller
// classifies the item name instead of assuming the planner meant "safe to defer".
export function readProvenance(description) {
  if (typeof description !== 'string') return null;
  for (const line of description.split(/\r?\n/)) {
    const m = line.match(/^\s*for:\s*([^|]*?)\s*(?:\|\s*perishable:\s*(true|false)\s*)?$/i);
    if (!m) continue;
    const ids = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length || !ids.every((id) => ID.test(id))) continue;
    return { source: 'declared', perishable: m[2] === undefined ? null : m[2].toLowerCase() === 'true', ids };
  }
  return null;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A grocery list and a recipe pluralise the same food differently: "Limes (3)" against "Lime",
// "Cherry tomato" against "cherry tomatoes". So the item name is matched in its own form and with
// its head noun's plural added or removed -- and NOTHING looser. The whole item name must still
// appear as whole words.
//
// Resisting something looser (shared significant words, or a head-noun-only match) is deliberate.
// group.js takes the EARLIEST need, so an extra match normally pulls an item toward buy-now, which
// is safe. The exception is an item that matches nothing today: give it one spurious match to a
// far meal and it moves into buy-later, telling the shopper to put off buying something they
// actually need now. Whole-phrase matching is the thing that keeps that from happening.
function formsOf(name) {
  const forms = new Set([name]);
  // Real -es plurals only: "tomatoes" -> "tomato", while "limes" is left to the -s rule below.
  if (/(?:oes|ses|xes|zes|ches|shes)$/.test(name)) forms.add(name.slice(0, -2));
  if (/s$/.test(name)) forms.add(name.slice(0, -1));
  forms.add(`${name}s`);
  forms.add(`${name}es`);
  return [...forms].filter((f) => f.length > 1);
}

function matcher(name) {
  const res = formsOf(name).map((f) => new RegExp(`(^|[^a-z])${escape(f)}($|[^a-z])`));
  return (text) => typeof text === 'string' && res.some((re) => re.test(text.toLowerCase()));
}

function need(meal) {
  return { mealId: meal.id, title: meal.title ?? null, date: meal.date ?? null };
}

export function inferProvenance(itemName, meals) {
  try {
    const kind = classify(itemName);
    // The pantry gate: staples are never tied to a dated meal, however a recipe words them.
    if (kind === 'pantry') return NONE();
    const name = normaliseItemName(itemName);
    if (!name || !Array.isArray(meals)) return NONE();
    const hits = matcher(name);
    const needs = [];
    for (const meal of meals) {
      const r = meal && meal.recipe ? meal.recipe : null;
      const ings = r && Array.isArray(r.ingredients) ? r.ingredients : [];
      // The ingredient lines first, then the description they were parsed from. Most meals in a
      // real plan state what is in them as a prose paragraph rather than an INGREDIENTS block --
      // of 19 dated meals in the live plan, only the 4 dinners carry a block -- so matching only
      // the parsed lines left most of the list with no meal and therefore no date.
      if (ings.some((i) => i && hits(i.name)) || (r && hits(r.raw))) needs.push(need(meal));
    }
    if (!needs.length) return NONE();
    return { source: 'inferred', perishable: kind === 'perishable', needs };
  } catch {
    return NONE();
  }
}

export function provenanceFor(task, meals) {
  try {
    const declared = readProvenance(task && task.description);
    if (declared) {
      const list = Array.isArray(meals) ? meals : [];
      // Ids with no meal in the list are dropped: a need without a date cannot be scheduled.
      const needs = declared.ids
        .map((id) => list.find((m) => m && m.id === id))
        .filter(Boolean)
        .map(need);
      // An omitted flag falls back to the classifier rather than to false: the planner not saying
      // is not the planner saying no.
      const perishable = declared.perishable === null
        ? classify(task && task.content) === 'perishable'
        : declared.perishable;
      return { source: 'declared', perishable, needs };
    }
    return inferProvenance(task && task.content, meals);
  } catch {
    return NONE();
  }
}
