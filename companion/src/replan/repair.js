// Works out the mechanical repair when a planned dinner does not happen: which later nights depended
// on it (walked transitively through recipe chain edges), where each slides to, and what that
// displaces. Only the week's dinners take part; lunches and notes are ignored. Guarantees: days
// before today are never moved or displaced, nothing is dated outside the week, and `moves`,
// `holds` and `out` are disjoint (a move keeps its dish and gets a new date, a hold loses its date,
// `out` is only the statement that the changed night is now empty). Pure, local dates, never throws.
import { chainEdges } from '../recipe/chain.js';
import { DINNER_SECTION } from '../model/week.js';

const LABEL_SOURCE_FIRST = 'Every chain still has its source cooked first';
const LABEL_ONE_PER_NIGHT = 'No night has two dinners';
const LABEL_PAST_FROZEN = 'No night already past was moved';

const isDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());
// Calendar day as a local midnight, so a meal dated at noon and one at midnight compare as equal.
const dayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const key = (d) => d.getTime();
const weekdayName = (d) => d.toLocaleDateString('en-US', { weekday: 'long' });

const failure = (problem) => ({ ok: false, out: null, moves: [], holds: [], checks: [], problems: [problem] });

function compute({ meals, changedId, today }) {
  if (!Array.isArray(meals)) return failure('No meals were given to repair.');
  if (!isDate(today)) return failure('Today is not a usable date.');
  const t0 = dayOf(today);
  // Monday-start week containing today; the last day bounds where anything may be re-dated.
  const weekStart = addDays(t0, -((t0.getDay() + 6) % 7));
  const weekEnd = addDays(weekStart, 6);

  const dinners = meals
    .filter((m) => m && typeof m === 'object' && m.sectionName === DINNER_SECTION && isDate(m.date))
    .map((m) => ({ meal: m, day: dayOf(m.date) }))
    .filter((e) => e.day >= weekStart && e.day <= weekEnd)
    .sort((a, b) => key(a.day) - key(b.day) || String(a.meal.id).localeCompare(String(b.meal.id)));

  const changed = dinners.find((e) => e.meal.id === changedId);
  if (!changed) return failure('That dinner is not in this week.');
  if (changed.day < t0) return failure('That night is already past and cannot be repaired.');

  // The chain: the changed meal plus everything reachable from it through chain edges.
  const edges = chainEdges(dinners.map((e) => e.meal));
  const inChain = new Set([changed.meal.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of edges) {
      if (inChain.has(e.fromId) && !inChain.has(e.toId)) { inChain.add(e.toId); grew = true; }
    }
  }
  const chain = dinners.filter((e) => inChain.has(e.meal.id));

  const moves = [];
  const holds = [];
  const finalDay = new Map(dinners.map((e) => [e.meal, e.day])); // null once held

  const hold = (e, reason) => {
    holds.push({ mealId: e.meal.id, title: e.meal.title, from: e.day, reason });
    finalDay.set(e.meal, null);
  };

  if (chain.length === 1) {
    // Nothing is owed to anyone, so sliding would only evict another night's dinner for no reason.
    hold(changed, 'Nothing depends on this dish, so it waits undated.');
  } else {
    const landing = new Map();
    // Where each chain member's dish is cooked after the repair; unclamped, so a source pushed past
    // Sunday still pushes its dependents.
    const newDay = new Map([[changed.meal.id, addDays(changed.day, 1)]]);
    for (const e of chain) {
      let to = null;
      if (e === changed) to = newDay.get(e.meal.id);
      else {
        // Leftovers keep, so a dependent that still falls after its source's new date stays put;
        // only one that would now come first or on the same night has to follow the source.
        const sources = edges.filter((x) => x.toId === e.meal.id && newDay.has(x.fromId)).map((x) => newDay.get(x.fromId));
        const latest = sources.reduce((a, b) => (a > b ? a : b), null);
        if (latest && latest >= e.day) to = addDays(latest, 1);
      }
      newDay.set(e.meal.id, to || e.day);
      if (!to) continue;
      if (to > weekEnd) hold(e, 'It would land after the last day of the week.');
      else { moves.push({ mealId: e.meal.id, title: e.meal.title, from: e.day, to }); landing.set(key(to), e); finalDay.set(e.meal, to); }
    }
    // Anyone outside the chain sitting on a night the slide now needs is displaced; past nights are
    // never touched because every landing night is after the changed night, which is not past.
    for (const e of dinners) {
      if (inChain.has(e.meal.id) || e.day < t0) continue;
      const taker = landing.get(key(e.day));
      if (taker) hold(e, `Displaced by ${taker.meal.title} moving to ${weekdayName(e.day)}.`);
    }
    holds.sort((a, b) => key(a.from) - key(b.from) || String(a.mealId).localeCompare(String(b.mealId)));
  }

  const stillOnNight = dinners.some((e) => e !== changed && finalDay.get(e.meal) && key(finalDay.get(e.meal)) === key(changed.day));
  const out = stillOnNight ? null : { date: changed.day, wasTitle: changed.meal.title };

  const checks = verify({ dinners, edges, finalDay, moves, holds, t0 });
  // A repair the engine knows is broken must not be approvable; the plan is still shown.
  const problems = checks.filter((c) => !c.passed).map((c) => `Check failed: "${c.label}". If applied, ${MEANING[c.label]}.`);
  return { ok: problems.length === 0, out, moves, holds, checks, problems };
}

const MEANING = {
  [LABEL_SOURCE_FIRST]: 'a dish that is cooked double or reused would be cooked after the night that uses it, or its source has no night',
  [LABEL_ONE_PER_NIGHT]: 'two dinners would land on the same night',
  [LABEL_PAST_FROZEN]: 'a night that has already passed would be changed',
};

// Re-derives each guarantee from the computed result rather than trusting the algorithm that made it.
function verify({ dinners, edges, finalDay, moves, holds, t0 }) {
  const byId = new Map(dinners.map((e) => [e.meal.id, e.meal]));
  // A dependent that stays dated needs its source dated and strictly earlier; a held dependent is
  // undated, so it cannot be cooked out of order.
  // Only edges this repair touched: pre-existing inconsistency elsewhere must not block it.
  const touched = new Set([...moves.map((m) => m.mealId), ...holds.map((h) => h.mealId)]);
  const sourceFirst = edges.filter((e) => touched.has(e.fromId) || touched.has(e.toId)).every((e) => {
    const from = byId.get(e.fromId);
    const to = byId.get(e.toId);
    const dTo = finalDay.get(to);
    if (!dTo) return true;
    const dFrom = finalDay.get(from);
    return Boolean(dFrom) && dFrom < dTo;
  });
  const seen = new Set();
  let onePerNight = true;
  for (const d of finalDay.values()) {
    if (!d) continue;
    if (seen.has(key(d))) onePerNight = false;
    seen.add(key(d));
  }
  const pastFrozen = moves.every((m) => m.from >= t0 && m.to >= t0) && holds.every((h) => h.from >= t0);
  return [
    { label: LABEL_SOURCE_FIRST, passed: sourceFirst },
    { label: LABEL_ONE_PER_NIGHT, passed: onePerNight },
    { label: LABEL_PAST_FROZEN, passed: pastFrozen },
  ];
}

export function repairFor(input) {
  try {
    if (!input || typeof input !== 'object') return failure('No repair request was given.');
    return compute(input);
  } catch {
    return failure('The repair could not be worked out.');
  }
}
