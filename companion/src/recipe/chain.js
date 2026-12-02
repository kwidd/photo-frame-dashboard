// Derives dependency edges between the week's meals from recipe chain lines, and reports which
// edges a change would break. Never throws. Targets are matched by day reference, then by title (interim inference);
// an unmatched target yields no edge, silently.

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' });

const norm = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const time = (m) => (m.date instanceof Date ? m.date.getTime() : NaN);
const usable = (meals) => (Array.isArray(meals) ? meals : []).filter((m) => m && typeof m === 'object' && !Number.isNaN(time(m)));

function matches(target, title) {
  const t = norm(target);
  const n = norm(title);
  return t !== '' && n !== '' && (t.includes(n) || n.includes(t));
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_REF = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|tonight|tomorrow)\b/gi;
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

// Day references in a chain line, in reading order, each as a calendar-day key relative to `from`.
// "tonight" is the meal's own day and "tomorrow" the day after it; a weekday name is matched by
// its weekday. Returns [{ weekday }] or [{ key }].
function dayRefs(text, from) {
  const refs = [];
  for (const [word] of text.matchAll(DAY_REF)) {
    const w = word.toLowerCase();
    if (w === 'tonight') refs.push({ key: dayKey(from.date) });
    else if (w === 'tomorrow') refs.push({ key: dayKey(new Date(from.date.getFullYear(), from.date.getMonth(), from.date.getDate() + 1)) });
    else refs.push({ weekday: DAYS.indexOf(w) });
  }
  return refs;
}

function onRef(m, ref) {
  return ref.weekday !== undefined ? m.date.getDay() === ref.weekday : dayKey(m.date) === ref.key;
}

// Nearest meal after (dir = 1) or before (dir = -1) `from` accepted by `accept`; ties on a day
// prefer the Dinner section.
function nearestBy(meals, from, dir, accept) {
  let best = null;
  for (const m of meals) {
    if (m === from || !accept(m)) continue;
    const gap = (time(m) - time(from)) * dir;
    if (gap <= 0) continue;
    const dinner = m.sectionName === 'Dinner';
    if (!best || gap < best.gap || (gap === best.gap && dinner && !best.dinner)) best = { meal: m, gap, dinner };
  }
  return best && best.meal;
}

// Day reference first (the real Makes line is prose naming a day), bidirectional title
// containment as the fallback (the real Uses line carries the source dish's long title).
function nearest(meals, from, target, dir) {
  for (const ref of dayRefs(target, from)) {
    const hit = nearestBy(meals, from, dir, (m) => onRef(m, ref));
    if (hit) return hit;
  }
  return nearestBy(meals, from, dir, (m) => matches(target, m.title));
}

function dayName(meal) {
  try { return WEEKDAY.format(meal.date); } catch { return ''; }
}

export function chainEdges(meals) {
  const list = usable(meals);
  const edges = [];
  const seen = new Set();
  const add = (from, to, kind, note) => {
    const key = `${from.id}>${to.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ fromId: from.id, toId: to.id, kind, note });
  };
  for (const m of list) {
    const r = m.recipe;
    if (r && typeof r.makes === 'string') {
      const to = nearest(list, m, r.makes, 1);
      if (to) add(m, to, 'cooks-double', `${m.title} cooks double for ${to.title} on ${dayName(to)}`);
    }
  }
  for (const m of list) {
    const r = m.recipe;
    if (r && typeof r.usesLeftoversFrom === 'string') {
      const from = nearest(list, m, r.usesLeftoversFrom, -1);
      if (from) add(from, m, 'remix', `${m.title} uses leftovers from ${from.title} on ${dayName(from)}`);
    }
  }
  return edges;
}

// Edges that no longer hold when `changedId` is removed or moved. The new date of a move is not
// known here, so any move of a source night is treated as breaking its dependents.
export function brokenBy(meals, changedId, change) {
  if (change !== 'removed' && change !== 'moved') return [];
  return chainEdges(meals).filter((e) => e.fromId === changedId);
}
