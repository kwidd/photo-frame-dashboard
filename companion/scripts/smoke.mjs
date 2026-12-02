// Live contract smoke test for the Todoist api/v1 client. NOT part of `npm test`.
// Usage: TODOIST_TOKEN=... npm run smoke
// In a sandbox whose network goes through an HTTPS proxy that injects the credential,
// use any placeholder token and set NODE_USE_ENV_PROXY=1: Node's built-in fetch only
// honors HTTPS_PROXY when that is set. (The client itself needs no change for this.)
// Prints only counts, types and shapes -- never a field value (the data is private).
import { createClient } from '../src/todoist/client.js';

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
  const bad = dated.filter((t) => typeof t.due.date !== 'string' || !dateRe.test(t.due.date));
  const dateOnly = dated.filter((t) => typeof t.due.date === 'string' && t.due.date.length === 10).length;
  check(bad.length === 0, `every due.date matches the date / floating-datetime shape (${dated.length} dated: ${dateOnly} date-only, ${dated.length - dateOnly - bad.length} datetime, ${bad.length} invalid)`);

  const sections = await client.listSections();
  const noName = sections.filter((s) => typeof s.name !== 'string').length;
  check(noName === 0, `every section has a string name (${sections.length} sections, ${noName} without)`);
} catch (err) {
  check(false, `unexpected ${err.name}${err.status ? ` (status ${err.status})` : ''}`);
}

if (failures.length) {
  console.log(`smoke: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('smoke: all checks passed');
