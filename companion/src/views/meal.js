// Meal reading view: the whole recipe on one scrollable page, with ingredients to tick off as they are
// gathered. All recipe and task text came from Todoist and is escaped. Task 10 adds renderStep beside this.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const dayName = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? ` on ${DAY.format(d)}` : '');
// Ticks are view state, kept per meal so a repaint (cached then fresh, or a return to the app) does not
// blank them. They are never written to the cache or the queue.
const gathered = new Map();
// Clears all ticks; a lifecycle operation (sign-out, tests) rather than a back door.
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

export function renderReading(container, { meal, dependents = [], onStartCooking } = {}) {
  const recipe = (meal && meal.recipe) || { ok: false, raw: '' };
  const head = `${BACK}<h1 class="meal-h">${esc(mealTitle(meal))}</h1>`;

  if (!recipe.ok) {
    // Not in the planner's format: show what is there, offer nothing that depends on structure.
    container.innerHTML = `<article class="reading">${head}<pre class="raw" data-raw>${esc(recipe.raw)}</pre></article>`;
    return;
  }

  const notes = (dependents || [])
    .map((d) => `<p class="chain" data-chain>${esc(d.title)}${dayName(d.date)} needs this</p>`).join('');
  const ings = recipe.ingredients.map((i, k) => `<li><button type="button" class="ing" data-ing="${k}" aria-pressed="false"><span class="tick" aria-hidden="true"></span><span class="ing-name">${esc(i.name)}</span>${i.qty ? `<span class="ing-qty">${esc(i.qty)}</span>` : ''}</button></li>`).join('');
  const steps = recipe.steps.map((s) => `<li class="step" data-step="${s.n}"><span class="step-n" aria-hidden="true">${s.n}</span><div><p>${esc(s.text)}</p>${
    s.eaterNotes.map((e) => `<p class="eater-note"><strong>${esc(e.eater)}</strong> ${esc(e.text)}</p>`).join('')}</div></li>`).join('');
  const variants = recipe.variants.map((v) => `<div class="variant" data-variant><strong>${esc(v.eater)}</strong><p>${esc(v.text)}</p></div>`).join('');
  const start = typeof onStartCooking === 'function' ? '<button type="button" class="start" data-start>Start cooking</button>' : '';

  container.innerHTML = `<article class="reading">${head}${facts(recipe)}${
    recipe.summary ? `<p class="summary">${esc(recipe.summary)}</p>` : ''}${
    recipe.usesLeftoversFrom ? `<p class="chain">Uses leftovers from ${esc(recipe.usesLeftoversFrom)}</p>` : ''}${
    recipe.makes ? `<p class="makes">Makes: ${esc(recipe.makes)}</p>` : ''}${notes}${start}
    <section><h2>Ingredients <span class="gathered" data-gathered role="status"></span></h2><ul class="ings">${ings}</ul></section>
    <section><h2>Steps</h2><ol class="steps">${steps}</ol></section>${
    variants ? `<section><h2>Variants</h2>${variants}</section>` : ''}</article>`;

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
