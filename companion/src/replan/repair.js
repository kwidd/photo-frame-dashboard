// Works out the mechanical repair when a planned dinner does not happen, by the planner spec's own
// rule for "not cooking tonight" (shift forward): the skipped night becomes a night off; every dinner
// from that night on keeps its order and moves to the next night that has a dinner (a night with no
// dinner is a night out and is skipped over); the one that no longer fits loses its night. Nights
// before the skipped one never change. Matching the planner's rule is the point: the Mac turns what
// this app did into a revision file, and a different rule here would mean a revision that disagrees
// with what was applied.
//
// Only the week's dinners take part; lunches and notes are ignored. Guarantees: days before today
// are never moved, nothing is dated outside the week, and `moves`, `holds` and `out` are disjoint (a
// move keeps its dish and gets a new date, a hold loses its date, `out` is only the statement that
// the skipped night is now empty). Pure, local dates, never throws.
import { chainEdges } from '../recipe/chain.js';
import { DINNER_SECTION } from '../model/week.js';
import { wordsOf } from '../grocery/food.js';

const LABEL_SOURCE_FIRST = 'Every chain still has its source cooked first';
const LABEL_ONE_PER_NIGHT = 'No night has two dinners';
const LABEL_PAST_FROZEN = 'No night already past was moved';
const LABEL_WINDOW = 'Leftovers are eaten within their safe window';

// Cooked leftovers keep this many days after the night they were cooked; seafood keeps fewer.
export const LEFTOVER_DAYS = 4;
export const SEAFOOD_LEFTOVER_DAYS = 2;
// A fresh cook whose main protein is one of these keeps only about two days raw in the fridge, so
// moving it two or more nights later is worth a reminder to check whether it needs freezing. The app
// cannot know when it was bought, so this is a reminder to check, never a claim that it is unsafe.
const SEAFOOD = ['seafood', 'fish', 'shrimp', 'prawn', 'prawns', 'cod', 'salmon', 'tuna', 'halibut', 'haddock',
  'tilapia', 'trout', 'scallops', 'mussels', 'clams', 'crab', 'lobster', 'squid'];
const SHORT_RAW = [...SEAFOOD, 'chicken', 'poultry', 'turkey', 'duck', 'mince', 'ground'];
const FREEZE_AFTER_NIGHTS = 2;

const isDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());
// Calendar day as a local midnight, so a meal dated at noon and one at midnight compare as equal.
const dayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const key = (d) => d.getTime();
// Whole days between two local midnights; rounded, so a daylight-saving change does not shave one off.
const daysBetween = (a, b) => Math.round((key(b) - key(a)) / 86400000);
const weekdayName = (d) => d.toLocaleDateString('en-US', { weekday: 'long' });

const failure = (problem) => ({ ok: false, out: null, moves: [], holds: [], checks: [], warnings: [], problems: [problem] });

// The words of a dish's title and ingredient names, for the two food questions below.
function foodWords(meal) {
  const ings = meal && meal.recipe && Array.isArray(meal.recipe.ingredients) ? meal.recipe.ingredients : [];
  return new Set([meal.title, ...ings.map((i) => (i && typeof i === 'object' ? i.name : i))].flatMap(wordsOf));
}
const mentions = (meal, vocab) => { const w = foodWords(meal); return vocab.some((v) => w.has(v)); };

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

  const edges = chainEdges(dinners.map((e) => e.meal));
  const finalDay = new Map(dinners.map((e) => [e.meal, e.day])); // null once held
  const moves = [];
  const holds = [];

  // The cooking nights from the skipped one on, in order. Dinners on night k move to night k + 1.
  // Another dinner sharing the skipped night (a week that already had two) is not the one skipped,
  // so it stays.
  const nights = [...new Set(dinners.filter((e) => e.day >= changed.day).map((e) => key(e.day)))].map((k) => new Date(k));
  const shifting = dinners.filter((e) => e === changed || e.day > changed.day);
  for (const e of shifting) {
    const i = nights.findIndex((n) => key(n) === key(e.day));
    const to = nights[i + 1];
    if (!to) {
      holds.push({ mealId: e.meal.id, title: e.meal.title, from: e.day, reason: 'No cooking night is left for it this week.' });
      finalDay.set(e.meal, null);
    } else {
      moves.push({ mealId: e.meal.id, title: e.meal.title, from: e.day, to });
      finalDay.set(e.meal, to);
    }
  }

  // A dependent whose source just lost its night has nothing to be made from. With order kept this
  // cannot happen for a single skip (the dish that drops is the last one), but if it ever does the
  // dependent drops too, as the spec says, rather than pointing at food that was never cooked.
  const byId = new Map(dinners.map((e) => [e.meal.id, e]));
  for (const ed of edges) {
    const src = byId.get(ed.fromId);
    const dep = byId.get(ed.toId);
    if (!src || !dep || finalDay.get(src.meal) !== null || !finalDay.get(dep.meal)) continue;
    const i = moves.findIndex((m) => m.mealId === dep.meal.id);
    if (i !== -1) moves.splice(i, 1);
    holds.push({ mealId: dep.meal.id, title: dep.meal.title, from: dep.day, reason: `Its leftovers come from ${src.meal.title}, which lost its night.` });
    finalDay.set(dep.meal, null);
  }
  holds.sort((a, b) => key(a.from) - key(b.from) || String(a.mealId).localeCompare(String(b.mealId)));

  const stillOnNight = dinners.some((e) => e !== changed && finalDay.get(e.meal) && key(finalDay.get(e.meal)) === key(changed.day));
  const out = stillOnNight ? null : { date: changed.day, wasTitle: changed.meal.title };

  // A fresh cook of a short-keeping protein, moved two or more nights later. A remix is never a fresh
  // cook: its meat is already cooked and the leftovers window check covers it.
  const remixes = new Set(edges.map((ed) => ed.toId));
  const warnings = moves
    .filter((m) => !remixes.has(m.mealId) && daysBetween(m.from, m.to) >= FREEZE_AFTER_NIGHTS)
    .filter((m) => mentions(byId.get(m.mealId).meal, SHORT_RAW))
    .map((m) => `${m.title} now cooks on ${weekdayName(m.to)}, ${daysBetween(m.from, m.to)} nights later. If its meat or fish is raw in the fridge, check whether it needs freezing tonight.`);

  const checks = verify({ dinners, edges, finalDay, moves, holds, t0, byId });
  // A repair the engine knows is broken must not be approvable; the plan is still shown.
  const problems = checks.filter((c) => !c.passed).map((c) => `Check failed: "${c.label}". If applied, ${MEANING[c.label]}.`);
  return { ok: problems.length === 0, out, moves, holds, checks, warnings, problems };
}

const MEANING = {
  [LABEL_SOURCE_FIRST]: 'a dish that is cooked double or reused would be cooked after the night that uses it, or its source has no night',
  [LABEL_ONE_PER_NIGHT]: 'two dinners would land on the same night',
  [LABEL_PAST_FROZEN]: 'a night that has already passed would be changed',
  [LABEL_WINDOW]: `leftovers would be eaten later than is safe (${LEFTOVER_DAYS} days after cooking, ${SEAFOOD_LEFTOVER_DAYS} for seafood)`,
};

// Re-derives each guarantee from the computed result rather than trusting the algorithm that made it.
// Only edges this repair touched are judged: a pre-existing problem elsewhere in the week must not
// make an unrelated repair un-approvable with nothing on screen to explain why.
function verify({ dinners, edges, finalDay, moves, holds, t0, byId }) {
  const touched = new Set([...moves.map((m) => m.mealId), ...holds.map((h) => h.mealId)]);
  const mine = edges.filter((e) => touched.has(e.fromId) || touched.has(e.toId));
  const days = (e) => ({ dFrom: finalDay.get(byId.get(e.fromId).meal), dTo: finalDay.get(byId.get(e.toId).meal) });
  // A dependent that stays dated needs its source dated and strictly earlier; a held dependent is
  // undated, so it cannot be cooked out of order.
  const sourceFirst = mine.every((e) => {
    const { dFrom, dTo } = days(e);
    return !dTo || (Boolean(dFrom) && dFrom < dTo);
  });
  const withinWindow = mine.every((e) => {
    const { dFrom, dTo } = days(e);
    if (!dTo || !dFrom) return true;
    const limit = mentions(byId.get(e.fromId).meal, SEAFOOD) ? SEAFOOD_LEFTOVER_DAYS : LEFTOVER_DAYS;
    return daysBetween(dFrom, dTo) <= limit;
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
    { label: LABEL_WINDOW, passed: withinWindow },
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
