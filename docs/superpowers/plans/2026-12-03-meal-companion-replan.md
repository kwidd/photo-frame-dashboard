# Mechanical Replan Path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a planned dinner does not happen, the app works out which later nights depended on it, shows exactly what would change, and on explicit approval writes the new dates to Todoist.

**Architecture:** A pure on-device repair engine over the existing `chainEdges`, behind an injectable `proposeRepair` seam so the Worker's cloud brain can later supply a richer repair without touching the preview or the write path. Writes are a separate module from the read client, use exactly one verb (set a task's due date), and sit behind two independent gates: a one-time capability toggle that is off by default, and a per-repair preview approval that cannot be skipped.

**Tech Stack:** Plain ES modules, no runtime dependencies. Vitest + jsdom. Todoist `api/v1`.

**Spec:** `docs/superpowers/specs/2026-12-01-meal-companion-design.md` — in particular "Writes are always previewed", "Repair scope and failure behaviour", and "What a repair writes back".

## Global Constraints

- **Zero runtime dependencies.** `dependencies` in `companion/package.json` stays empty.
- **The read client stays GET-only.** `src/todoist/client.js` is not given a write method. Writes live in a new module.
- **No write without a shown preview and an explicit approval.** Discard leaves everything untouched. (Spec, "Writes are always previewed".)
- **The capability guard is off by default.** No code path may write before the owner turns it on. (Spec, "Writes are built against the live household data read-only until explicitly approved".)
- **One write verb.** Setting a task's due date, or clearing it. No create, no delete, no retitle, no section or project move.
- **Days strictly before `today` are frozen** and are never moved. (Spec, "Days already eaten are frozen".)
- **A repair touches the changed night and the nights that depend on it**, plus any dinner those displace. Nothing else in the week moves.
- **The preview must not imply a check it did not make.** This build has no model, so every check shown is machine-verified; the panel says so in those words.
- Local dates only: build a date from parts, never `new Date(string)`.
- This repository is public: no tokens, no project or section ids, no household recipe text, no names of people, nothing revealing a specific eater's health, age or dietary constraint — in code, tests, fixtures or commit messages.

## Out of scope for this plan

The spec's repair section describes more than this plan builds. Named here so the gaps are
deliberate rather than discovered:

- **The Worker's cloud repair.** Choosing a *replacement* dish needs the planner snapshot published
  from the private HomeHQ repository — substitutions, macros, the no-repeat window, allergen and
  per-eater rules all live there, and that repository is not reachable from this build. Task 5's
  `proposeRepair` seam is the hole it drops into.
- **Library picks, "preferred and shown as such".** Same reason: there is no library here.
- **Validate, retry once, then fall back.** That loop is the Worker's. With no model in the chain
  there is nothing to validate against and nothing to retry; the mechanical repair either fits the
  week or reports that it does not.
- **Moving a night to a date of your choosing by hand.** The spec lists this among the manual
  fallbacks. This plan builds "this night is not happening" and the shuffle that follows from it;
  an arbitrary drag-to-a-date is a separate piece of work.

## Review Focus

1. **A repair proposed against a stale week.** The meals in memory may be minutes old; a night may have been moved in Todoist meanwhile. Expected: the task is re-read immediately before the write, and one whose date no longer matches is reported as a collision rather than overwritten. (Spec: "Todoist state wins; queued writes that no longer apply are surfaced, not forced".) — pinned in Tasks 3 and 6.
2. **Partial write failure.** The second of four reschedules fails. Expected: the ones that succeeded are named, the ones that did not are named, the plan is not silently half-applied, and nothing is retried automatically. — pinned in Task 6.
3. **The skipped night is the last dinner of the week.** There is no later night to slide it to. Expected: no shuffle is proposed; the one dish loses its date and waits, and nothing else in the week is touched. — pinned in Task 1.
4. **A chain whose shift runs past Sunday.** Expected: the members that do not fit are held rather than given dates outside the week. — pinned in Task 1.
5. **The capability toggle is off.** Expected: approving a preview refuses with a message naming the toggle, and sends no request. — pinned in Task 7.

---

### Task 1: The repair engine

**Files:**
- Create: `companion/src/replan/repair.js`
- Test: `companion/test/repair.test.js`

**Interfaces:**
- Consumes: `chainEdges(meals)` from `src/recipe/chain.js`, returning edges `{ fromId, toId, kind, note }`.
  `brokenBy` in the same file reports only a changed night's *direct* dependents, which is not enough here —
  a chain can be three nights long — so walk `chainEdges` transitively rather than calling `brokenBy`.
  Meals carry `{ id, title, date, recipe, sectionName }`; `chainEdges` already drops meals without a usable date.
- Produces: `repairFor({ meals, changedId, today }) -> Repair`, where

```js
Repair = {
  ok: boolean,          // false when no repair is possible; `problems` says why
  out: { date: Date, wasTitle: string } | null,  // the night that now has no dinner, and what was on it
  moves: [{ mealId, title, from: Date, to: Date }],
  holds: [{ mealId, title, from: Date, reason: string }],
  checks: [{ label: string, passed: boolean }],
  problems: [string],
}
```

The algorithm, which the signature does not determine: take the changed meal and every meal
transitively reachable from it through chain edges, in date order — the *chain*. The changed night's
dish moves to the next night. Then, walking the chain in date order, a dependent moves **only if** its
source's new date is no longer strictly before the dependent's own date; one that is still safely
later does not move at all, and appears in neither `moves` nor `holds`. A dependent that must move
goes to its source's new date plus one, and the same test cascades to whatever depends on it. Any
dinner displaced by a move that is not itself a chain member goes to `holds`, and so does any chain
member that would land after the week's last day. A meal dated before `today` is never moved and
never displaced.

The conditional test is the whole point: a Tuesday dish that cooks double for **Friday** does not
require Friday to move, because leftovers cooked on Wednesday are still there on Friday. Sliding it
anyway would evict Saturday's dinner for nothing, against the spec's "It does not reshuffle an
untouched week". For the common adjacent-night chain the test changes nothing.

Any check that comes back `passed: false` makes `ok` false, with a `problems` entry naming it in plain
language, while `moves`/`holds`/`out` stay populated. The preview hides Approve on `ok: false`, so
`true` beside a failed check would offer approval on a repair the engine knows is broken. The
source-first check looks only at edges with an endpoint in `moves` or `holds` — its label says
*still*, so it asks whether this repair broke an ordering, not whether the week's Todoist data was
already inconsistent. Without that narrowing one bad pair would make every unrelated repair in the
week un-approvable, with nothing on screen to explain why.

The three outcomes are disjoint and each means one thing: a meal in `moves` keeps its dish and gets a
new date; a meal in `holds` loses its date and waits undated in the Meals project; `out` is not a meal
at all but the statement that the changed night now has nothing on it. The changed night's own dish is
therefore normally in `moves`, not in `holds` — it is being cooked later, not abandoned.

**Fixture calendar**, shared by every test file in this plan: `today = 2026-12-01`, a **Tuesday**, so
the week runs Mon 2026-11-30 to Sun 2026-12-06. The ids `tue`/`wed`/`thu` are the dinners on
2026-12-01/02/03. `D(s)` builds a local date from parts. Any task inventing its own calendar will
contradict another task's expectations, so use this one.

- [ ] **Step 1: Write the failing tests**

```js
// Fixture shape mirrors the week model: { id, title, date, recipe, sectionName }.
// Chain is expressed the way real recipes do: a `Makes:` line on the source.
test('a skipped night whose dependent follows it shifts the chain and holds what it displaces', () => {
  // Tue source (cooks double) -> Wed dependent; Thu has nothing depending on it.
  const r = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });
  expect(r.ok).toBe(true);
  expect(r.moves).toEqual([
    { mealId: 'tue', title: 'Tikka cook', from: D('2026-12-01'), to: D('2026-12-02') },
    { mealId: 'wed', title: 'Tikka stew', from: D('2026-12-02'), to: D('2026-12-03') },
  ]);
  expect(r.holds.map((h) => h.mealId)).toEqual(['thu']);
});

test('a skipped night with nothing depending on it is simply held, with no shuffle', () => {
  // Nothing is slid onto Friday: Friday has its own dinner, and this night's dish is not owed to anyone.
  const r = repairFor({ meals: WEEK, changedId: 'thu', today: D('2026-12-01') });
  expect(r.moves).toEqual([]);
  expect(r.holds.map((h) => h.mealId)).toEqual(['thu']);
  expect(r.out).toEqual({ date: D('2026-12-03'), wasTitle: 'Sheet pan salmon' });
});

test('a chain member that would land past Sunday is held, not dated outside the week', () => {
  const r = repairFor({ meals: LATE_WEEK, changedId: 'sat', today: D('2026-12-01') });
  expect(r.moves.every((m) => m.to <= D('2026-12-06'))).toBe(true);
  expect(r.holds.length).toBeGreaterThan(0);
});

test('a night already past is never moved', () => {
  const r = repairFor({ meals: WEEK, changedId: 'wed', today: D('2026-12-03') });
  expect(r.moves.some((m) => m.from < D('2026-12-03'))).toBe(false);
});

test('an unknown changedId is not ok and says so without throwing', () => {
  const r = repairFor({ meals: WEEK, changedId: 'nope', today: D('2026-12-01') });
  expect(r.ok).toBe(false);
  expect(r.problems.join(' ')).toMatch(/not in this week/i);
});

test('checks report only what was machine-verified', () => {
  const r = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });
  expect(r.checks.map((c) => c.label)).toEqual([
    'Every chain still has its source cooked first',
    'No night has two dinners',
    'No night already past was moved',
  ]);
  expect(r.checks.every((c) => c.passed)).toBe(true);
});

test('nothing throws on hostile input', () => {
  for (const bad of [undefined, {}, { meals: null, changedId: 1 }, { meals: [null], changedId: 'x' }]) {
    expect(() => repairFor(bad)).not.toThrow();
  }
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/repair.test.js`
Expected: FAIL, `repairFor` is not exported.

- [ ] **Step 3: Implement `repairFor({ meals, changedId, today })` in `companion/src/replan/repair.js`**

Only dinners (`sectionName === 'Dinner'`) take part in the shuffle; other sections are ignored entirely. The three `checks` labels are exact copy, verified against the computed result rather than asserted.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run test/repair.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add companion/src/replan/repair.js companion/test/repair.test.js
git commit -m "feat(companion): mechanical repair engine for a night that does not happen"
```

---

### Task 2: The grocery delta

**Files:**
- Create: `companion/src/replan/delta.js`
- Test: `companion/test/replan-delta.test.js`

**Interfaces:**
- Consumes: `Repair` from Task 1; `provenanceFor(task, meals)` from `src/grocery/provenance.js`; `queue.has(taskId)` from `src/store/queue.js`.
- Produces: `deltaFor({ repair, tasks, meals, queue }) -> { stillNeeded, strandedBought, movedLater }` — three arrays of `{ id, name, mealTitle }`.

Per the spec the three buckets are *buy this now*, *no longer needed but already bought*, and *moved
to a later week*. An item counts as already bought when `queue.has(id)` is true. An item whose only
meal is in `repair.holds` is stranded if bought and moved-later if not.

The delta is scoped to **what this repair changes**, not to the whole list: `stillNeeded` means "for a
meal this repair touches, and still wanted", not "everything to buy". An item tied to no affected
meal — a pantry staple, or an ingredient for an untouched night — belongs in no bucket at all, because
nothing about it changed and the preview must not imply otherwise.

An item whose needs span an affected meal **and** an unaffected one is `stillNeeded`. The shopper is
looking at this screen to answer "Wednesday is off, so what changes on my list?", and "you still buy
this one" is a real answer; leaving it out of every bucket leaves them guessing whether the chicken
was only for Wednesday. Note what the data cannot support: Todoist grocery items are bare strings
with no quantity, so `stillNeeded` means "still buy this", never "buy less of it".

- [ ] **Step 1: Write the failing tests**

```js
test('an item for a held meal that was already ticked is reported as stranded', () => {
  const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: (id) => id === 'gBeef' } });
  expect(d.strandedBought.map((i) => i.id)).toEqual(['gBeef']);
  expect(d.movedLater.map((i) => i.id)).not.toContain('gBeef');
});

test('an item for a held meal that was not ticked moves to a later week', () => {
  const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: () => false } });
  expect(d.movedLater.map((i) => i.id)).toEqual(['gBeef']);
});

test('an item for a merely moved meal is still needed, not moved later', () => {
  const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: () => false } });
  expect(d.stillNeeded.map((i) => i.id)).toContain('gChicken');
});

test('a pantry item is in no bucket, since it was never tied to a night', () => {
  const d = deltaFor({ repair: R, tasks: [...TASKS, { id: 'gSalt', content: 'Kosher salt', description: '' }], meals: WEEK, queue: { has: () => false } });
  expect([...d.stillNeeded, ...d.strandedBought, ...d.movedLater].map((i) => i.id)).not.toContain('gSalt');
});

test('nothing throws on hostile input', () => {
  expect(() => deltaFor({})).not.toThrow();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/replan-delta.test.js`
Expected: FAIL, `deltaFor` is not exported.

- [ ] **Step 3: Implement `deltaFor({ repair, tasks, meals, queue })` in `companion/src/replan/delta.js`**

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add companion/src/replan/delta.js companion/test/replan-delta.test.js
git commit -m "feat(companion): grocery delta for a proposed repair"
```

---

### Task 3: The write client

**Files:**
- Create: `companion/src/todoist/write.js`
- Test: `companion/test/todoist-write.test.js`

**Interfaces:**
- Consumes: `TodoistError`, `TodoistAuthError` from `src/todoist/client.js`.
- Produces: `createWriter({ token, fetchImpl, enabled }) -> { setDueDate({ taskId, date, expectedDate }) }`, resolving to `{ ok: true }` or `{ ok: false, reason }` with `reason` one of `'disabled' | 'collision' | 'auth' | 'network' | 'rejected'`. `date` is a `Date` or `null` (clear the date). It never throws.

`enabled` is the capability guard and defaults to **false**; when false, `setDueDate` resolves
`{ ok: false, reason: 'disabled' }` and issues no request.

`expectedDate` distinguishes three states, and conflating any two of them would disable a safety
check silently: a `Date` means "the task should currently be on this day", `null` means "the task
should currently have no due date", and **omitting it** means "do not check". That matters because a
caller bug producing `null` where a `Date` was intended must surface as a refused write, not as an
unchecked overwrite of whatever someone else moved.

`expectedDate` is the date the caller believes the task currently has. Todoist has no conditional
update, so the only way to honour it is to read the task first: `setDueDate` GETs `/tasks/{id}`,
reads the day `due.date` names, compares it to `expectedDate`, and writes only if they match.

Reading the day is three cases, not one slice. A `"YYYY-MM-DD"` value and a floating
`"YYYY-MM-DDTHH:MM:SS"` with no zone are already local calendar days, so take the first ten
characters, as `week.js` does. A zone-suffixed value (`Z` or `±hh:mm`) must go through `new Date(s)`
and then be formatted as its **local** day: slicing it would yield the UTC day, and near midnight
that is a different day from the one the household sees. `new Date(string)` is forbidden for
date-only strings precisely because they are read as UTC midnight; for a zone-suffixed datetime it is
the correct and unambiguous parse, so the prohibition does not apply there — say so in a comment, or
the next reader will "fix" it back. Anything unreadable — including a `due` object present with no
usable `date` — resolves `'collision'`. A safety check that cannot establish which day a task is on
must refuse rather than assume, because the dangerous direction is a false *match*: a write let
through against a day nobody verified. A
mismatch resolves `'collision'` and writes nothing. Omitting `expectedDate` skips the read and the
check; Task 6 never omits it, including when clearing a date, because a night someone else has already
moved is exactly the case the check exists for. The extra round trip is worth it: the preview may be
minutes old, and silently overwriting a night someone moved in Todoist meanwhile is the one outcome
this app must not produce.

- [ ] **Step 1: Write the failing tests**

```js
test('with the guard off it sends no request at all', async () => {
  const calls = [];
  const w = createWriter({ token: 't', fetchImpl: (...a) => { calls.push(a); }, enabled: false });
  expect(await w.setDueDate({ taskId: '1', date: D('2026-12-02'), expectedDate: D('2026-12-01') })).toEqual({ ok: false, reason: 'disabled' });
  expect(calls).toEqual([]);
});

test('the guard defaults to off when not given', async () => {
  const w = createWriter({ token: 't', fetchImpl: () => { throw new Error('must not be called'); } });
  expect((await w.setDueDate({ taskId: '1', date: null })).reason).toBe('disabled');
});

test('it POSTs the task with a local date string and the bearer token', async () => {
  // The fake must answer the collision GET with the expected date, or the write is correctly
  // refused and this test reads the GET instead of the POST.
  let post = null;
  const w = createWriter({ token: 'tok', enabled: true, fetchImpl: async (url, opt) => {
    if (opt && opt.method === 'POST') post = { url, opt };
    return { ok: true, status: 200, json: async () => ({ id: 'abc', due: { date: '2026-12-02' } }) };
  } });
  await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') });
  expect(post.url).toBe('https://api.todoist.com/api/v1/tasks/abc');
  expect(post.opt.headers.Authorization).toBe('Bearer tok');
  expect(JSON.parse(post.opt.body)).toEqual({ due_date: '2026-12-03' });
});

test('expectedDate null means "expect no due date", and undefined skips the check', async () => {
  const dated = async () => ({ ok: true, status: 200, json: async () => ({ id: 'a', due: { date: '2026-12-02' } }) });
  const w = createWriter({ token: 't', enabled: true, fetchImpl: dated });
  expect((await w.setDueDate({ taskId: 'a', date: null, expectedDate: null })).reason).toBe('collision');
  const calls = [];
  const w2 = createWriter({ token: 't', enabled: true, fetchImpl: async (u, o) => { calls.push((o && o.method) || 'GET'); return { ok: true, status: 200, json: async () => ({}) }; } });
  await w2.setDueDate({ taskId: 'a', date: null });
  expect(calls).toEqual(['POST']); // no read, because no expectation was stated
});

test('clearing a date sends due_string "no date"', async () => {
  let body = null;
  const w = createWriter({ token: 't', enabled: true, fetchImpl: async (u, o) => { body = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({}) }; } });
  await w.setDueDate({ taskId: 'abc', date: null });
  expect(body).toEqual({ due_string: 'no date' });
});

test('it re-reads the task and refuses when the date is no longer what the caller expected', async () => {
  const methods = [];
  const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
    methods.push((opt && opt.method) || 'GET');
    return { ok: true, status: 200, json: async () => ({ id: 'abc', due: { date: '2026-12-05' } }) };
  } });
  const r = await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') });
  expect(r).toEqual({ ok: false, reason: 'collision' });
  expect(methods).toEqual(['GET']); // read, then no POST
});

test('a matching date is read once and then written', async () => {
  const methods = [];
  const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
    methods.push((opt && opt.method) || 'GET');
    return { ok: true, status: 200, json: async () => ({ id: 'abc', due: { date: '2026-12-02' } }) };
  } });
  expect(await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') })).toEqual({ ok: true });
  expect(methods).toEqual(['GET', 'POST']);
});

test('a 401 is auth, a 5xx is rejected, a thrown fetch is network', async () => {
  const mk = (impl) => createWriter({ token: 't', enabled: true, fetchImpl: impl });
  expect((await mk(async () => ({ ok: false, status: 401, text: async () => '' })).setDueDate({ taskId: 'a', date: null })).reason).toBe('auth');
  expect((await mk(async () => ({ ok: false, status: 503, text: async () => '' })).setDueDate({ taskId: 'a', date: null })).reason).toBe('rejected');
  expect((await mk(async () => { throw new TypeError('offline'); }).setDueDate({ taskId: 'a', date: null })).reason).toBe('network');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/todoist-write.test.js`
Expected: FAIL, `createWriter` is not exported.

- [ ] **Step 3: Implement `createWriter` in `companion/src/todoist/write.js`**

Validate `taskId` and `token` immediately after the guard, failing closed with `'rejected'` and no
request: a falsy `taskId` makes the URL `/api/v1/tasks/`, which is Todoist's **create** endpoint, and
the collision check passes vacuously there because a task list has no `due.date`. Read the response
body only on the GET — a write that returns `204 No Content` or an empty `200` must resolve
`{ ok: true }`, since the first real write anyone makes with this app is a date clear whose response
shape is undocumented, and reporting a landed clear as a failure invites a retry against a date that
is already gone.

Format the date as `YYYY-MM-DD` from `getFullYear`/`getMonth`/`getDate`, never `toISOString`, which
would shift the day in a negative-offset zone.

**Checked against the live documentation, 2026-12-03.** Setting a date is confirmed:
`POST /api/v1/tasks/{task_id}` takes `due_date` (their own sample is `"2025-02-12"`) and `due_string`,
with `Authorization: Bearer`. **Clearing one is not documented for that endpoint**: `due_date` and
`due_string` say only "Omit this field to keep it unchanged", with no "Pass null to clear the value" —
which the neighbouring `assignee_id`, `duration` and `deadline_date` all have — and `due_string: "no
date"` appears nowhere in the docs. It is a real Todoist natural-language value, but undocumented.
Keep `"no date"`, and say exactly this in a comment above it, naming the documented alternative:
`POST /api/v1/sync` with an `item_update` command whose `due` is an Object. No mocked test can settle
it; the first supervised write below is a hold, which is precisely the check.

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add companion/src/todoist/write.js companion/test/todoist-write.test.js
git commit -m "feat(companion): guarded Todoist write client with one verb"
```

---

### Task 4: The preview view

**Files:**
- Create: `companion/src/views/replan.js`, `companion/src/css/replan.css`
- Test: `companion/test/replan-view.test.js`

**Interfaces:**
- Consumes: `Repair` (Task 1), the delta (Task 2).
- Produces: `renderReplan(container, { repair, delta, said, onApprove, onDiscard, applying, result })`. `said` is the plain sentence describing what the person told the app, e.g. `"Tuesday, we're eating out"`.

All Todoist-derived text is escaped. The approve control is absent when `repair.ok` is false.

- [ ] **Step 1: Write the failing tests**

```js
test('each change is shown as a before and an after', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: "Tuesday, we're eating out" });
  const rows = [...el.querySelectorAll('[data-change]')].map((n) => n.textContent);
  expect(rows[0]).toMatch(/Tikka cook/);
  expect(rows[0]).toMatch(/Tue/);
  expect(rows[0]).toMatch(/Wed/);
});

test('the reason the nights moved is stated', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
  expect(el.querySelector('[data-reason]').textContent).toMatch(/depend/i);
});

test('the checks panel says these were machine-verified, and claims nothing else', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
  const panel = el.querySelector('[data-checks]').textContent;
  expect(panel).toMatch(/checked by the app/i);
  expect(panel).not.toMatch(/macro|allergen|repeat/i);
});

test('an emptied night is stated plainly, since no replacement is created', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
  expect(el.textContent).toMatch(/no dinner/i);
});

test('the three grocery buckets are labelled distinctly', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
  expect(el.querySelector('[data-bucket="now"]').textContent).toMatch(/buy/i);
  expect(el.querySelector('[data-bucket="stranded"]').textContent).toMatch(/already bought/i);
  expect(el.querySelector('[data-bucket="later"]').textContent).toMatch(/later week/i);
});

test('both controls are present, and discard is offered even when approve is not', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
  expect(el.querySelector('[data-approve]')).not.toBeNull();
  expect(el.querySelector('[data-discard]')).not.toBeNull();
  renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'] }, delta: DELTA, said: 'x' });
  expect(el.querySelector('[data-discard]')).not.toBeNull(); // the only way off this screen
});

test('an un-repairable proposal offers no approve control', () => {
  renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'] }, delta: DELTA, said: 'x' });
  expect(el.querySelector('[data-approve]')).toBeNull();
  expect(el.textContent).toMatch(/nope/);
});

test('Todoist text is escaped', () => {
  const r = { ...R, holds: [{ mealId: 'h', title: '<img src=x onerror=alert(1)>', from: D('2026-12-03'), reason: 'displaced' }] };
  renderReplan(el, { repair: r, delta: DELTA, said: 'x' });
  expect(el.querySelector('img')).toBeNull();
});

test('while applying, the approve control is disabled so it cannot be sent twice', () => {
  renderReplan(el, { repair: R, delta: DELTA, said: 'x', applying: true });
  expect(el.querySelector('[data-approve]').disabled).toBe(true);
});
```

- [ ] **Step 2: Run to verify they fail**

- [ ] **Step 3: Implement `renderReplan` in `companion/src/views/replan.js` and its stylesheet**

Layout follows the approved mockup: what you said, the reason, the list of changes, the grocery
buckets, the checks panel, then approve and discard. The checks panel's heading is exactly
`Checked by the app`. The controls carry `data-approve` and `data-discard`; Task 5 and Task 6 drive
the view through those two hooks, so neither attribute is optional. `result`, when given, is the
outcome of an applied repair — Task 6 owns what it renders and brings its own test for it; accept and
ignore it here.

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add companion/src/views/replan.js companion/src/css/replan.css companion/test/replan-view.test.js
git commit -m "feat(companion): replan preview view"
```

---

### Task 5: The entry point and route

**Files:**
- Modify: `companion/src/app/shell.js`, `companion/src/views/meal.js`, `companion/src/main.js`
- Test: `companion/test/replan-route.test.js`

**Interfaces:**
- Produces: route `#replan/<mealId>`; `proposeRepair` and `createWriter` injectable on `mountShell`,
  `proposeRepair` defaulting to Task 1's `repairFor`. That is the seam the Worker's repair later implements —
  same argument object, same `Repair` shape.
- `normaliseRoute` must accept `replan/<id>` alongside `meal/<id>`, or the route falls back to the week.
- This test file carries its own `setup({ token, client, proposeRepair, createWriter })` helper, modelled on the one
  at the top of `test/shell.test.js` (an in-memory cache, an injected client, a fixed `today`). Do not widen that one.

- [ ] **Step 1: Write the failing tests**

```js
test("the reading view offers a way to say tonight is not happening", async () => {
  // meal route, then the control is present and points at the replan route
  expect(el.querySelector('[data-not-happening]').getAttribute('href')).toBe('#replan/tue');
});

test('the replan route renders a preview built from the week', async () => {
  const s = setup({ client });
  await s.shell.go('replan/tue');
  expect(s.root.querySelector('[data-change]')).not.toBeNull();
});

test('proposeRepair is injectable, so the Worker can supply the repair later', async () => {
  let got = null;
  const s = setup({ client, proposeRepair: (arg) => { got = arg; return { ok: false, problems: ['from the seam'], moves: [], holds: [], checks: [], out: null }; } });
  await s.shell.go('replan/tue');
  expect(got.changedId).toBe('tue');
  expect(s.root.textContent).toMatch(/from the seam/);
});

test('an unknown meal id says so rather than rendering an empty preview', async () => {
  const s = setup({ client });
  await s.shell.go('replan/nope');
  expect(s.root.textContent).toMatch(/not in this week/i);
});

test('discard returns to the week and writes nothing', async () => {
  const calls = [];
  const s = setup({ client, createWriter: () => ({ setDueDate: async (...a) => { calls.push(a); return { ok: true }; } }) });
  await s.shell.go('replan/tue');
  s.root.querySelector('[data-discard]').click();
  expect(calls).toEqual([]);
});
```

- [ ] **Step 2: Run to verify they fail**

- [ ] **Step 3: Wire the route in `shell.js`, the control in `meal.js`, the stylesheet in `main.js`**

The meal id is encoded into the hash and decoded inside the route's `try`, as the existing meal route does.

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add companion/src/app/shell.js companion/src/views/meal.js companion/src/main.js companion/test/replan-route.test.js
git commit -m "feat(companion): replan route and entry point, with an injectable repair seam"
```

---

### Task 6: Applying an approved repair

**Files:**
- Create: `companion/src/replan/apply.js`
- Modify: `companion/src/app/shell.js`
- Test: `companion/test/replan-apply.test.js`

**Interfaces:**
- Produces: `applyRepair({ repair, writer, publishRevisedPlan }) -> { blocked, applied, failed, collisions, planPublished, planReason }`.
  `applied`/`failed`/`collisions` are arrays of `{ mealId, title }`; `failed` entries also carry `reason`.
  `blocked` is `true` when the very first write came back `'disabled'` — the capability guard is off.
  That is not a failure of the repair and must not be reported as one: nothing was attempted, and
  Task 7's refusal message is what the screen shows. Stop at the first `'disabled'`; do not walk the
  rest of the list issuing writes that cannot happen.

Order is the spec's: every Todoist reschedule first, then the revised plan.

Within the reschedules, moves go before holds, then `out` needs no write of its own (the changed
night's dish is already in `moves`). Todoist does not mind two dinners on one night, so the order is
not a correctness constraint — it is about what a half-finished run leaves behind. A move keeps the
dish findable with a date; a hold takes its date away. Doing the recoverable ones first is the spec's
"least destructive first". Nothing is retried.

`publishRevisedPlan` defaults to a stub resolving `{ ok: false, reason: 'no-endpoint' }`, because the
Worker endpoint does not exist yet. That is the spec's own defined state, not a gap in this plan: "If
the second write fails, the app says so and the Todoist change stands."

- [ ] **Step 1: Write the failing tests**

```js
test('moves are sent before holds, so a half-finished run leaves dishes dated', async () => {
  const order = [];
  await applyRepair({ repair: R, writer: { setDueDate: async ({ taskId, date }) => { order.push([taskId, date === null ? 'clear' : 'set']); return { ok: true }; } } });
  expect(order).toEqual([['tue', 'set'], ['wed', 'set'], ['thu', 'clear']]);
});

test('a partial failure names what landed and what did not, and retries nothing', async () => {
  let n = 0;
  const r = await applyRepair({ repair: R, writer: { setDueDate: async () => (++n === 2 ? { ok: false, reason: 'rejected' } : { ok: true }) } });
  expect(r.applied.map((a) => a.mealId)).toEqual(['tue', 'thu']);
  expect(r.failed.map((f) => f.mealId)).toEqual(['wed']);
  expect(n).toBe(3); // no retry
});

test('a disabled writer is reported as blocked, not failed, and stops after the first call', async () => {
  let n = 0;
  const r = await applyRepair({ repair: R, writer: { setDueDate: async () => { n++; return { ok: false, reason: 'disabled' }; } } });
  expect(r.blocked).toBe(true);
  expect(r.failed).toEqual([]);
  expect(r.applied).toEqual([]);
  expect(n).toBe(1);
});

test('a collision is reported separately from a failure', async () => {
  const r = await applyRepair({ repair: R, writer: { setDueDate: async () => ({ ok: false, reason: 'collision' }) } });
  expect(r.collisions.length).toBe(3);
  expect(r.failed).toEqual([]);
});

test('the revised plan is attempted only after the Todoist writes', async () => {
  const order = [];
  await applyRepair({
    repair: R,
    writer: { setDueDate: async () => { order.push('todoist'); return { ok: true }; } },
    publishRevisedPlan: async () => { order.push('plan'); return { ok: true }; },
  });
  expect(order[order.length - 1]).toBe('plan');
});

test('with no Worker endpoint the plan is reported unpublished and the Todoist change stands', async () => {
  const r = await applyRepair({ repair: R, writer: { setDueDate: async () => ({ ok: true }) } });
  expect(r.applied.length).toBe(3);
  expect(r.planPublished).toBe(false);
  expect(r.planReason).toBe('no-endpoint');
});
```

And in the route's test file, that the result is shown:

```js
test('after applying, the screen says the planner has not been told', async () => {
  // approve with a writer that succeeds
  expect(s.root.textContent).toMatch(/planner has not been updated/i);
});
```

- [ ] **Step 2: Run to verify they fail**

- [ ] **Step 3: Implement `applyRepair` and wire approval in `shell.js`**

Every `setDueDate` call passes `expectedDate` from the repair's `from` — holds included — so a night
moved in Todoist since the preview collides instead of being overwritten.

- [ ] **Step 4: Run to verify they pass**

- [ ] **Step 5: Commit**

```bash
git add companion/src/replan/apply.js companion/src/app/shell.js companion/test/replan-apply.test.js
git commit -m "feat(companion): apply an approved repair, in the spec's order"
```

**Controller rulings on this task (these override the task text above where they differ):**

- **R-H: `applyRepair` refuses a repair whose `ok` is not `true`, and writes nothing.** Return
  `{ blocked: false, applied: [], failed: [], collisions: [], refused: true, planPublished: false,
  planReason: 'repair-not-ok' }`. Task 4 already hides Approve when `ok` is false, but that is a UI
  gate, and this function is the last thing between a bad repair and a shared household list. The
  engine's `problems` array exists precisely because the engine can know a repair is broken; writing
  one anyway would be the worst outcome this feature can produce. Test: a repair with
  `ok: false` calls the writer zero times.
- **R-I: when `blocked` is true, `publishRevisedPlan` is not called.** `planPublished` is `false`
  with `planReason: 'blocked'`. Nothing was written to Todoist, so there is no change for the
  planner to record, and publishing one would corrupt the planner's history input in the other
  direction — it would believe a repair happened that did not.
- **R-J: the revised plan reports what actually landed, not what was proposed.** `publishRevisedPlan`
  is called with the applied writes, not the repair. The spec's stated reason for the second write is
  that "without the second write every app repair would quietly corrupt the planner's history
  input"; publishing the proposal after a partial run would record nights Todoist never accepted,
  which is that same corruption by another route. So it is called once any write landed — a partial
  run still publishes — and it is handed only the entries in `applied`. Test: after a run where the
  second of three writes fails, `publishRevisedPlan` receives exactly the two mealIds that landed
  and not the failed one.
- **Precision on the task text above:** "the changed night's dish is already in `moves`" is
  incomplete. The changed dish is always in `moves` *or* in `holds` — it is held when nothing depends
  on it, and held when its slide would land past the last day of the week. Either way it gets a
  write, so `out` still needs no write of its own. Do not special-case `out`.

---

### Task 7: The capability toggle, and the docs

**Files:**
- Create: `companion/src/views/settings.js`
- Modify: `companion/src/app/shell.js`, `companion/src/views/week.js`, `companion/README.md`
- Test: `companion/test/replan-guard.test.js`

**Interfaces:**
- Produces: cache key `writes-enabled`; route `#settings`; `renderSettings(container, { allowWrites, onAllowWrites })`.

The toggle needs a screen that can be reached when a token is already stored, and `#setup` cannot be
it: the shell only shows setup when there is no usable token or Todoist refused one, and `setupShown`
guards it against being redrawn mid-paste. So this is a route of its own with a view of its own, and
`setup.js` is not touched. The week view gets the only link to it.

`renderSettings` holds no state: it is given the current value and reports a change, and the shell
writes it to the cache — the same split every other view in this app uses.

- [ ] **Step 1: Write the failing tests**

```js
test('the settings screen is reachable with a token already stored, and the toggle is off', async () => {
  const s = setup({ client });
  await s.shell.go('settings');
  expect(s.root.querySelector('[data-allow-writes]').checked).toBe(false);
});

test('the week view links to it, or the toggle can never be found', async () => {
  const s = setup({ client });
  await s.shell.go('week');
  expect(s.root.querySelector('a[href="#settings"]')).not.toBeNull();
});

test('turning it on persists it under writes-enabled', async () => {
  const s = setup({ client });
  await s.shell.go('settings');
  s.root.querySelector('[data-allow-writes]').click();
  expect(s.cache.store['writes-enabled']).toBe(true);
});

test('writes are refused until it is on, and the refusal names the screen', async () => {
  const s = setup({ client }); // nothing stored
  await s.shell.go('replan/tue');
  s.root.querySelector('[data-approve]').click();
  await tick();
  expect(s.root.textContent).toMatch(/not allowed to change/i);
  expect(s.root.textContent).toMatch(/settings/i);
});

test('approving with the guard off sends no request at all', async () => {
  // the shell builds its writer from the real createWriter, so the guard under test is the real one
  const calls = [];
  const s = setup({ client, fetchImpl: (...a) => { calls.push(a); } });
  await s.shell.go('replan/tue');
  s.root.querySelector('[data-approve]').click();
  await tick();
  expect(calls).toEqual([]);
});

test('a refused write does not turn the toggle back off', async () => {
  const s = setup({ client, writesEnabled: true, fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' }) });
  await s.shell.go('replan/tue');
  s.root.querySelector('[data-approve]').click();
  await tick();
  expect(s.cache.store['writes-enabled']).toBe(true);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run test/replan-guard.test.js`
Expected: FAIL.

- [ ] **Step 3: Add `renderSettings`, the `settings` route, the week-view link, and the README section**

The checkbox's label is exactly `Allow this app to change my Todoist plan`, with the note
`Off by default. Every change is shown for approval first.` The week view's link reads `Settings`.
`normaliseRoute` accepts `settings`. The README gains a "Replanning a night" section: what the
mechanical layer decides and what it does not, that it only ever changes due dates, that the planner
is not updated until the Worker endpoint exists, and how to turn the capability off again. The
"It never writes to Todoist" section is no longer true as written and must be rewritten in the same
commit — it is the README's first and loudest claim, and leaving it would be the most misleading line
in the repository.

- [ ] **Step 4: Run to verify they pass, then the full suite and a shuffled run**

Run: `npx vitest run && npx vitest run --sequence.shuffle && npx vite build`
Expected: all green, build emits `dist/_headers`.

- [ ] **Step 5: Commit**

```bash
git add companion/src/views/settings.js companion/src/app/shell.js companion/src/views/week.js companion/README.md companion/test/replan-guard.test.js
git commit -m "feat(companion): default-off write capability toggle, settings screen, and replan docs"
```

**Controller rulings on this task (these override the task text above where they differ):**

- **R-L: `companion/src/views/applied.js` is also in this task's file list.** The task text was written
  before Task 6 existed. The refusal sentence this task must extend is now at
  `views/applied.js:37` — `This app is not allowed to change your Todoist plan, so nothing was
  changed.` — not in `shell.js`. It already satisfies the `/not allowed to change/i` assertion but
  contains no "settings", so the second assertion of the fourth test fails until you extend it to
  name the screen. Extend that sentence where it lives; do not add a second refusal message
  elsewhere, or the app will have two answers to the same question.
- **R-M: the shell must pass the stored value into `createWriter` as `enabled`.** `shell.js:286`
  currently calls `createWriter({ token })` with no `enabled`, which is why it defaults to false and
  every approve today returns `'disabled'`. Read `writes-enabled` from the cache and pass it. The
  fifth test only means something if the guard under test is the real one — if the shell keeps
  building a writer that can never write, that test passes while proving nothing, which is the defect
  class this plan has already had to fix three times.
- **R-N: the README's new section must say the hold path is unverified against the live API.**
  Clearing a due date is implemented as `due_string: 'no date'` and is marked UNVERIFIED in
  `todoist/write.js`, because Todoist's docs do not document how to clear a date and every test here
  mocks `fetch`. Every hold in this feature depends on it. A reader deciding whether to turn the
  toggle on is entitled to know that the "mark a night as not happening" path has never been run
  against the real API, so say so plainly in the same section, alongside the first-supervised-write
  order. Do not soften it and do not remove the UNVERIFIED comment from the code.
- **Rewriting "It never writes to Todoist" is not optional and not a separate commit.** It is the
  README's first and loudest claim and this task makes it false. The replacement must say what is
  true after this task: the app can change Todoist due dates, only with the toggle on, only after
  showing the change for approval, and the toggle is off by default.

---

## First real write

No unit test can confirm that Todoist's `api/v1` task update really takes `due_date` and
`due_string`, because every test here mocks `fetch` — the same blind spot that once let a whole green
suite miss that REST v2 had been removed. The first supervised write is therefore also the check on
that field name; a `400` there means the field is wrong, not that the repair is.

The guard means no live write happens during implementation. The first one is a deliberate, supervised act, taken with the owner present, on a single night, and reversible by setting the date back by hand. Do it in this order, stopping at the first surprise: approve a repair whose only change is one `hold` (a date cleared), confirm it in the Todoist app, restore the date by hand, then approve a two-night shuffle. Do not deploy the toggle as on.
