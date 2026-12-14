// Meal reading view: the whole recipe on one scrollable page, with ingredients to tick off as they are
// gathered; and the cooking step mode, one step at a time. All recipe and task text came from Todoist and is escaped.
import { normaliseItemName } from '../grocery/provenance.js';
import { DINNER_SECTION } from '../model/week.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const dayName = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? ` on ${DAY.format(d)}` : '');
// Ticks are view state, kept per meal so a repaint (cached then fresh, or a return to the app) does not
// blank them. They are never written to the cache or the queue.
const gathered = new Map();
// Clears all ticks. There is no sign-out in this app, so this has no production caller: it exists
// so tests start from a known state, and so a future sign-out has somewhere to clear them from.
export function resetGathered() { gathered.clear(); }
const URLISH = /^\s*https?:\/\//i;

// A web-sourced recipe has no title (its first line is a URL): use the Todoist task name instead.
export function mealTitle(meal) {
  const t = meal && meal.recipe && meal.recipe.title;
  if (typeof t === 'string' && t.trim() && !URLISH.test(t)) return t.trim();
  const c = meal && (meal.content || meal.title);
  return typeof c === 'string' && c.trim() && !URLISH.test(c) ? c.trim() : 'Untitled meal';
}

const BACK = '<a class="back" href="#week" aria-label="Back to week"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>';

function facts(r) {
  const parts = [];
  if (r.meta) parts.push(esc(r.meta.cuisine), `${r.meta.kcal} kcal`, `${r.meta.protein} g protein`, `${r.meta.fat} g fat`, `${r.meta.carbs} g carbs`);
  if (r.timing) parts.push(`Active ${r.timing.activeMin} min`, `Total ${r.timing.totalMin} min`);
  return parts.length ? `<p class="facts" data-facts>${parts.join(' · ')}</p>` : '';
}

export function renderReading(container, { meal, dependents = [], onStartCooking, upcoming = false } = {}) {
  const recipe = (meal && meal.recipe) || { ok: false, raw: '' };
  // Only a dinner of this week can be re-planned, so only one offers the way in; the repair works
  // out whether it can be done. A dinner of next week is for reading ahead.
  const notHappening = !upcoming && meal && meal.id != null && meal.sectionName === DINNER_SECTION ? `<a class="not-happening" data-not-happening href="#replan/${encodeURIComponent(meal.id)}">This is not happening</a>` : '';
  const head = `${BACK}<h1 class="meal-h">${esc(mealTitle(meal))}</h1>${notHappening}`;

  if (!recipe.ok) {
    // Not in the planner's format: show what is there, offer nothing that depends on structure,
    // and say why -- a cook who is used to the step view needs to know this screen is the fallback
    // and not a broken app.
    container.innerHTML = `<article class="reading">${head}<p class="banner banner-warn" data-raw-why role="status">This recipe is not in the usual format, so it is shown exactly as it is written in Todoist. Step-by-step cooking is not available for it.</p><pre class="raw" data-raw>${esc(recipe.raw)}</pre></article>`;
    return;
  }

  const notes = (dependents || [])
    .map((d) => `<p class="chain" data-chain>${esc(d.title)}${dayName(d.date)} needs this</p>`).join('');
  const ings = recipe.ingredients.map((i, k) => `<li><button type="button" class="ing" data-ing="${k}" aria-pressed="false"><span class="tick" aria-hidden="true"></span><span class="ing-name">${esc(i.name)}</span>${i.qty ? `<span class="ing-qty">${esc(i.qty)}</span>` : ''}</button></li>`).join('');
  const steps = recipe.steps.map((s) => `<li class="step" data-step="${s.n}"><span class="step-n" aria-hidden="true">${s.n}</span><div><p>${esc(s.text)}</p>${
    s.eaterNotes.map((e) => `<p class="eater-note"><strong>${esc(e.eater)}</strong> ${esc(e.text)}</p>`).join('')}</div></li>`).join('');
  const variants = recipe.variants.map((v) => `<div class="variant" data-variant><strong>${esc(v.eater)}</strong><p>${esc(v.text)}</p></div>`).join('');
  // Trailing prose the format does not describe. It is shown rather than dropped: a closing note
  // about textures or allergens is the last thing that may go missing from a cooking screen.
  const closing = (Array.isArray(recipe.closingNotes) ? recipe.closingNotes : [])
    .map((n) => `<p>${esc(n)}</p>`).join('');
  const start = typeof onStartCooking === 'function' ? '<button type="button" class="start" data-start>Start cooking</button>' : '';

  container.innerHTML = `<article class="reading">${head}${facts(recipe)}${
    recipe.summary ? `<p class="summary">${esc(recipe.summary)}</p>` : ''}${
    recipe.usesLeftoversFrom ? `<p class="chain">Uses leftovers from ${esc(recipe.usesLeftoversFrom)}</p>` : ''}${
    recipe.makes ? `<p class="makes">Makes: ${esc(recipe.makes)}</p>` : ''}${notes}${start}
    <section><h2>Ingredients <span class="gathered" data-gathered role="status"></span></h2><ul class="ings">${ings}</ul></section>
    <section><h2>Steps</h2><ol class="steps">${steps}</ol></section>${
    variants ? `<section><h2>Variants</h2>${variants}</section>` : ''}${
    closing ? `<section class="closing" data-closing><h2>Notes</h2>${closing}</section>` : ''}</article>`;

  // Gathered ticks are view state only: not groceries, never queued or cached.
  const total = recipe.ingredients.length;
  const key = meal && meal.id != null ? String(meal.id) : null;
  const set = key !== null && gathered.has(key) ? gathered.get(key) : new Set();
  if (key !== null) gathered.set(key, set);
  const counter = container.querySelector('[data-gathered]');
  const count = () => { counter.textContent = `${container.querySelectorAll('[data-ing][aria-pressed="true"]').length} of ${total} gathered`; };
  const buttons = container.querySelectorAll('[data-ing]');
  buttons.forEach((b, k) => { if (set.has(k)) b.setAttribute('aria-pressed', 'true'); });
  count();
  buttons.forEach((b, k) => {
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) set.add(k); else set.delete(k);
      count();
    });
  });
  const startBtn = container.querySelector('[data-start]');
  if (startBtn) startBtn.addEventListener('click', () => onStartCooking());
}

// ---- Cooking step mode -------------------------------------------------------------------------

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasPhrase = (text, phrase) => new RegExp(`(^|[^a-z0-9])${escRe(phrase)}s?(?![a-z0-9])`).test(text);

// An ingredient is needed by a step when the step text names it. Names carry descriptors ("Flat beans,
// trimmed") that a step never repeats, so match the name before its first comma, then its last word
// (the noun: "Pearl couscous" -> "couscous"). normaliseItemName is the shared normaliser.
function needsOf(recipe, stepText) {
  const text = stepText.toLowerCase();
  return recipe.ingredients.filter((i) => {
    const head = normaliseItemName(i.name).split(',')[0].trim();
    if (!head) return false;
    const noun = head.split(/[\s-]+/).pop();
    return hasPhrase(text, head) || (noun.length >= 3 && hasPhrase(text, noun));
  });
}

// Step mode shows one step. `index` is clamped, so a stale or hand-typed position cannot crash it.
export function renderStep(container, { meal, index, onIndex, onExit } = {}) {
  const recipe = (meal && meal.recipe) || { ok: false };
  const exit = () => { if (typeof onExit === 'function') onExit(); };
  if (!recipe.ok || !recipe.steps.length) {
    container.innerHTML = '<article class="cook"><p class="cook-text">This recipe has no steps to cook through.</p><button type="button" class="cook-exit" data-exit>Exit</button></article>';
    container.querySelector('[data-exit]').addEventListener('click', exit);
    return;
  }
  const last = recipe.steps.length - 1;
  const at = Number.isFinite(index) ? Math.min(Math.max(Math.trunc(index), 0), last) : 0;
  const step = recipe.steps[at];
  const needs = needsOf(recipe, step.text).map((i) => `<li class="cook-need" data-need><span>${esc(i.name)}</span>${i.qty ? `<span class="cook-qty">${esc(i.qty)}</span>` : ''}</li>`).join('');
  // Only the step's own notes. Recipe-level variants would repeat on every screen and become wallpaper,
  // burying the time-critical step-specific ones; they remain in the reading view.
  const eater = step.eaterNotes.map((e) => `<p class="cook-eater" data-eater><strong>${esc(e.eater)}</strong> ${esc(e.text)}</p>`).join('');
  const isLast = at === last;

  container.innerHTML = `<article class="cook" aria-label="Cooking ${esc(mealTitle(meal))}">
    <header class="cook-head"><p class="cook-progress" data-progress aria-live="polite">STEP ${at + 1} OF ${last + 1}</p><button type="button" class="cook-exit" data-exit>Exit</button></header>
    <p class="cook-text" data-text>${esc(step.text)}</p>${needs ? `<ul class="cook-needs">${needs}</ul>` : ''}${eater}
    <footer class="cook-nav"><button type="button" class="cook-btn" data-back${at === 0 ? ' disabled' : ''}>Back</button><button type="button" class="cook-btn cook-primary" data-next>${isLast ? 'Done' : 'Next'}</button></footer></article>`;

  container.querySelector('[data-exit]').addEventListener('click', exit);
  container.querySelector('[data-back]').addEventListener('click', () => { if (at > 0 && typeof onIndex === 'function') onIndex(at - 1); });
  const next = container.querySelector('[data-next]');
  next.addEventListener('click', () => {
    if (isLast) exit(); else if (typeof onIndex === 'function') onIndex(at + 1);
  });
  // Every step rebuilds this subtree, which destroys both the aria-live progress region (so nothing
  // is announced) and the button that was just pressed (so focus drops to <body> mid-recipe).
  // Moving focus to the new forward control announces the step and keeps the hands-busy path working.
  next.focus();
}
