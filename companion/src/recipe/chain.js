// Derives dependency edges between the week's meals from recipe chain lines, and reports which
// edges a change would break. Never throws. Targets are matched by title (interim inference);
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

// Nearest meal after (dir = 1) or before (dir = -1) `from` whose title matches `target`.
function nearest(meals, from, target, dir) {
  let best = null;
  for (const m of meals) {
    if (m === from || !matches(target, m.title)) continue;
    const gap = (time(m) - time(from)) * dir;
    if (gap <= 0) continue;
    if (!best || gap < best.gap) best = { meal: m, gap };
  }
  return best && best.meal;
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
