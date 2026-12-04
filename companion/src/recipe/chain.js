// Derives dependency edges between the week's meals from recipe chain lines, and reports which
// edges a change would break. Never throws. Targets are matched by day reference, then by title (interim inference);
// an unmatched target yields no edge, silently -- `unresolvedChainLines` below is how a caller
// finds out which lines those were, so a screen is never silent about a link it did not follow.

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
    else if (w === 'tomorrow') refs.push({ tomorrow: true, key: dayKey(new Date(from.date.getFullYear(), from.date.getMonth(), from.date.getDate() + 1)) });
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

// Connectives and recipe boilerplate that say nothing about which dish a chain line names.
const STOPWORDS = new Set([
  'the', 'and', 'with', 'for', 'from', 'leftovers', 'leftover', 'remix', 'dinners', 'dinner', 'adult',
  'adults', 'tonight', 'tomorrow', 'portion', 'portions', 'two', 'one', 'makes', 'uses',
  'extra', 'plus', 'into', 'over', 'your', 'our', 'that', 'this', 'are', 'will',
  ...DAYS,
]);
const MIN_SHARED_WORDS = 2;

const words = (s) => new Set((norm(s).match(/[a-z]{3,}/g) || []).filter((w) => !STOPWORDS.has(w)));

// Third fallback: the candidate in the right direction sharing the most significant words with the
// chain line, accepted only with at least MIN_SHARED_WORDS and strictly more than the runner-up.
function byOverlap(meals, from, target, dir) {
  const want = words(target);
  if (want.size === 0) return null;
  let best = null;
  let second = 0;
  for (const m of meals) {
    if (m === from || (time(m) - time(from)) * dir <= 0) continue;
    let score = 0;
    for (const w of words(m.title)) if (want.has(w)) score++;
    if (!best || score > best.score) { if (best) second = best.score; best = { meal: m, score }; }
    else if (score > second) second = score;
  }
  return best && best.score >= MIN_SHARED_WORDS && best.score > second ? best.meal : null;
}

// Day reference first (the real Makes line is prose naming a day), bidirectional title
// containment as the fallback (the real Uses line carries the source dish's long title).
function nearest(meals, from, target, dir) {
  const refs = dayRefs(target, from);
  for (const ref of refs) {
    const hit = nearestBy(meals, from, dir, (m) => onRef(m, ref));
    if (hit) return hit;
  }
  // A named weekday or "tomorrow" is explicit: failing to resolve means the target is outside the
  // week, so do not guess. "tonight" alone names no target (it is the source's own servings).
  if (refs.some((r) => r.weekday !== undefined || r.tomorrow)) return null;
  return nearestBy(meals, from, dir, (m) => matches(target, m.title)) || byOverlap(meals, from, target, dir);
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

// The chain lines this module could NOT resolve, which is the other half of what chainEdges knows
// and used to throw away. An unmatched target yields no edge, silently, so a repair never follows
// that link: the dependent is not slid, nothing displaces anything, and "Every chain still has its
// source cooked first" passes with a tick because there is no edge to check. That is the spec's
// named anti-goal -- "shuffling a night without noticing that a later night depended on it, leaving
// a recipe pointing at food that was never cooked" -- so a screen that offers to re-date the week
// has to be able to say which lines it did not understand.
//
// Asked here rather than inferred from the edges, because this is the only place that knows whether
// a particular line resolved: chainEdges emits one edge per pair, so a source and its dependent
// naming each other -- what the real recipes do -- produce a single edge between them, and counting
// edges by kind would report the second line as unfollowed when it resolved perfectly.
//
// Each entry is { mealId, title, kind: 'cooks-double' | 'remix', line }, where `line` is the recipe
// text itself, so a preview can quote what it could not place. Never throws.
export function unresolvedChainLines(meals) {
  const list = usable(meals);
  const out = [];
  for (const m of list) {
    const r = m.recipe;
    if (!r || typeof r !== 'object') continue;
    if (typeof r.makes === 'string' && !nearest(list, m, r.makes, 1)) {
      out.push({ mealId: m.id, title: m.title, kind: 'cooks-double', line: r.makes });
    }
    if (typeof r.usesLeftoversFrom === 'string' && !nearest(list, m, r.usesLeftoversFrom, -1)) {
      out.push({ mealId: m.id, title: m.title, kind: 'remix', line: r.usesLeftoversFrom });
    }
  }
  return out;
}

// Edges that no longer hold when `changedId` is removed or moved. The new date of a move is not
// known here, so any move of a source night is treated as breaking its dependents.
export function brokenBy(meals, changedId, change) {
  if (change !== 'removed' && change !== 'moved') return [];
  return chainEdges(meals).filter((e) => e.fromId === changedId);
}
