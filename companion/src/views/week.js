// Week view: HTML string into the container. All task text is escaped.
import { DINNER_SECTION } from '../model/week.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

// The only route to the settings screen, which holds the switch that lets this app change Todoist.
// It is here because the week is the one screen the tab bar always reaches -- and it is below, on
// the failure path too, because a week that could not be loaded must not leave that switch
// unreachable. Exported for the shell's thrown-error screen, which is the other way a week fails to
// load, and which must not be an exception to that reasoning: one copy, so the two cannot diverge.
export const SETTINGS_LINK = '<p class="week-settings"><a href="#settings">Settings</a></p>';
const SETTINGS = SETTINGS_LINK;

export function renderWeek(container, week) {
  if (week && week.unavailable) {
    // A failure is not an empty week: say what went wrong and draw no days.
    container.innerHTML = (week.unavailable === 'offline'
      ? '<p class="banner banner-error" role="alert">Could not reach Todoist and nothing is saved on this device yet.</p>'
      : '<p class="banner banner-error" role="alert">Could not find the Meals project in Todoist.</p>') + SETTINGS;
    return;
  }
  const days = Array.isArray(week && week.days) ? week.days : [];
  const edges = Array.isArray(week && week.edges) ? week.edges : [];
  const byId = new Map(days.flatMap((d) => d.meals).map((m) => [m.id, m]));
  const dependents = new Map();
  for (const e of edges) {
    const to = byId.get(e.toId);
    if (!to) continue;
    if (!dependents.has(e.fromId)) dependents.set(e.fromId, []);
    dependents.get(e.fromId).push(to);
  }
  const shown = days.map((d) => ({ ...d, meals: d.meals.filter((m) => m.sectionName === DINNER_SECTION) }));
  const any = shown.some((d) => d.meals.length);

  const meal = (m) => {
    const t = m.recipe && m.recipe.timing ? `<span class="meal-time">${m.recipe.timing.totalMin} min</span>` : '';
    const notes = (dependents.get(m.id) || [])
      .map((to) => `<p class="chain" data-chain>${esc(to.title)} on ${DAY.format(to.date)} needs this</p>`).join('');
    return `<li class="meal" data-meal="${esc(m.id)}"><a href="#meal/${encodeURIComponent(m.id)}"><span class="meal-title">${esc(m.title)}</span>${t}</a>${notes}</li>`;
  };
  const day = (d) => `<section class="day"><h2>${DAY.format(d.date)} <span class="day-date">${SHORT.format(d.date)}</span></h2>${
    d.meals.length ? `<ul class="meals">${d.meals.map(meal).join('')}</ul>` : '<p class="day-empty">Nothing planned</p>'}</section>`;

  const found = days.reduce((n, d) => n + d.meals.length, 0);

  // Three different things, three different notices. `stale` is a failure we recovered from;
  // `fromCache` alone is the first paint of a request that has not failed and usually will not, so
  // it must not cry wolf.
  const banner = week && week.stale
    ? '<p class="banner banner-warn" data-stale role="status">Showing the saved plan. Could not reach Todoist.</p>'
    : week && week.fromCache
      ? '<p class="banner banner-info" data-refreshing role="status">Saved plan · refreshing…</p>'
      : '';

  // Meals that exist but sit outside the Dinner section are not an empty week. A renamed section,
  // or a Meals project with no sections, would otherwise read as a legitimately empty week.
  const noDinner = !any && found > 0
    ? `<p class="banner banner-error" data-no-dinner role="alert">${found} meal${found === 1 ? '' : 's'} found, none in the ${esc(DINNER_SECTION)} section. This view shows the ${esc(DINNER_SECTION)} section only.</p>`
    : '';
  const empty = !any && found === 0 ? '<p class="empty">No meals planned this week.</p>' : '';

  // Parser and model problems, surfaced but unobtrusive: computed on every load and otherwise
  // rendered nowhere, which is how a drifted recipe format stays invisible.
  const problems = Array.isArray(week && week.problems) ? week.problems : [];
  const notes = problems.length
    ? `<details class="problems" data-problems><summary>${problems.length} note${problems.length === 1 ? '' : 's'} about this week’s recipes</summary><ul>${
      problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>`
    : '';

  container.innerHTML = `${banner}${noDinner}${empty}${shown.map(day).join('')}${notes}${SETTINGS}`;
}
