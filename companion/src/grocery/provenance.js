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

// Parses a `for: m1, m2 | perishable: true` line out of a description. Other lines are ignored.
export function readProvenance(description) {
  if (typeof description !== 'string') return null;
  for (const line of description.split(/\r?\n/)) {
    const m = line.match(/^\s*for:\s*([^|]*?)\s*(?:\|\s*perishable:\s*(true|false)\s*)?$/i);
    if (!m) continue;
    const ids = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) continue;
    return { source: 'declared', perishable: (m[2] || '').toLowerCase() === 'true', ids };
  }
  return null;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
    const re = new RegExp(`(^|[^a-z])${escape(name)}($|[^a-z])`);
    const needs = [];
    for (const meal of meals) {
      const ings = meal && meal.recipe && Array.isArray(meal.recipe.ingredients) ? meal.recipe.ingredients : [];
      if (ings.some((i) => i && typeof i.name === 'string' && re.test(i.name.toLowerCase()))) needs.push(need(meal));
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
      return { source: 'declared', perishable: declared.perishable, needs };
    }
    return inferProvenance(task && task.content, meals);
  } catch {
    return NONE();
  }
}
