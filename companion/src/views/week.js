// Week view: HTML string into the container. All task text is escaped.
import { DINNER_SECTION } from '../model/week.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

export function renderWeek(container, week) {
  if (week && week.unavailable) {
    // A failure is not an empty week: say what went wrong and draw no days.
    container.innerHTML = week.unavailable === 'offline'
      ? '<p class="banner" role="alert">Could not reach Todoist and nothing is saved on this device yet.</p>'
      : '<p class="banner" role="alert">Could not find the Meals project in Todoist.</p>';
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

  container.innerHTML = `${week && week.stale ? '<p class="banner" role="status">Showing the saved plan. Could not reach Todoist.</p>' : ''}${
    any ? '' : '<p class="empty">No meals planned this week.</p>'}${shown.map(day).join('')}`;
}
