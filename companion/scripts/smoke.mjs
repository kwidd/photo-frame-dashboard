// Live contract smoke test for the Todoist api/v1 client. NOT part of `npm test`.
// Usage: TODOIST_TOKEN=... npm run smoke
// In a sandbox whose network goes through an HTTPS proxy that injects the credential,
// use any placeholder token and set NODE_USE_ENV_PROXY=1: Node's built-in fetch only
// honors HTTPS_PROXY when that is set. (The client itself needs no change for this.)
// Prints only counts, types and shapes -- never a field value (the data is private).
import { createClient } from '../src/todoist/client.js';
import { MEALS_PROJECT, GROCERY_PROJECT } from '../src/model/projects.js';
import { DINNER_SECTION } from '../src/model/week.js';

const token = process.env.TODOIST_TOKEN;
if (!token) {
  console.log('smoke: TODOIST_TOKEN is not set; skipping. Run: TODOIST_TOKEN=<token> npm run smoke');
  process.exit(0);
}

const BASE = 'https://api.todoist.com/api/v1';
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures.push(msg); };

try {
  for (const path of ['/tasks', '/sections', '/projects']) {
    const res = await fetch(`${BASE}${path}?limit=1`, { headers: { Authorization: `Bearer ${token}` } });
    const body = res.ok ? await res.json() : null;
    check(res.ok, `${path} responds 2xx (status ${res.status})`);
    check(!!body && typeof body === 'object' && Array.isArray(body.results), `${path} envelope has results array`);
    check(!!body && 'next_cursor' in body, `${path} envelope has next_cursor key`);
  }

  const client = createClient({ token });
  const tasks = await client.listTasks();
  const ids = new Set(tasks.map((t) => t.id));
  check(tasks.length > 50, `unfiltered listTasks spans more than one default page (${tasks.length} tasks)`);
  check(ids.size === tasks.length, `task ids are unique (${ids.size} of ${tasks.length})`);

  const dateRe = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/;
  const dated = tasks.filter((t) => t.due);
  // Counted off the valid set, not off three overlapping filters: a 10-character string that fails
  // the regex used to be counted as both date-only and invalid, understating the datetime figure in
  // exactly the failure case where the breakdown has to be trusted.
  const valid = dated.filter((t) => typeof t.due.date === 'string' && dateRe.test(t.due.date));
  const bad = dated.length - valid.length;
  const dateOnly = valid.filter((t) => t.due.date.length === 10).length;
  check(bad === 0, `every due.date matches the date / floating-datetime shape (${dated.length} dated: ${dateOnly} date-only, ${valid.length - dateOnly} datetime, ${bad} invalid)`);

  // The fields the app joins on. A rename here does not fail a request, it degrades the app into an
  // untagged, apparently-empty week with no error anywhere -- which is what cost a whole task once.
  const field = (name, ok) => {
    const missing = tasks.filter((t) => !ok(t)).length;
    check(missing === 0, `every task carries ${name} (${tasks.length} tasks, ${missing} without)`);
  };
  field('a section_id key (the join key for the Dinner filter and the store badge)', (t) => 'section_id' in t);
  field('a string content', (t) => typeof t.content === 'string');
  field('a string description (the whole recipe body)', (t) => typeof t.description === 'string');
  field('a labels array', (t) => Array.isArray(t.labels));
  const sectioned = tasks.filter((t) => t.section_id != null).length;
  check(sectioned > 0, `at least one task is in a section (${sectioned} of ${tasks.length})`);

  const sections = await client.listSections();
  const noName = sections.filter((s) => typeof s.name !== 'string').length;
  check(noName === 0, `every section has a string name (${sections.length} sections, ${noName} without)`);

  // The three names the app resolves by. Ids are never printed: they are household data.
  const projects = await client.listProjects();
  const named = (list, name) => list.filter((x) => x && x.name === name).length;
  for (const name of [MEALS_PROJECT, GROCERY_PROJECT]) {
    check(named(projects, name) === 1, `exactly one project is named "${name}" (${named(projects, name)} found of ${projects.length} projects)`);
  }
  const meals = projects.find((p) => p && p.name === MEALS_PROJECT);
  if (meals) {
    const mealSections = await client.listSections({ projectId: meals.id });
    check(named(mealSections, DINNER_SECTION) === 1,
      `exactly one section of "${MEALS_PROJECT}" is named "${DINNER_SECTION}" (${named(mealSections, DINNER_SECTION)} found of ${mealSections.length} sections)`);
    const mealTasks = await client.listTasks({ projectId: meals.id });
    const dinner = mealSections.find((x) => x && x.name === DINNER_SECTION);
    const inDinner = dinner ? mealTasks.filter((t) => t.section_id === dinner.id).length : 0;
    check(inDinner > 0, `"${MEALS_PROJECT}" has tasks in "${DINNER_SECTION}" (${inDinner} of ${mealTasks.length})`);
    const bodies = dinner ? mealTasks.filter((t) => t.section_id === dinner.id && typeof t.description === 'string' && t.description.trim() !== '').length : 0;
    check(bodies > 0, `"${DINNER_SECTION}" tasks carry a description (${bodies} of ${inDinner} non-empty)`);
  }
} catch (err) {
  check(false, `unexpected ${err.name}${err.status ? ` (status ${err.status})` : ''}`);
}

if (failures.length) {
  console.log(`smoke: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('smoke: all checks passed');
