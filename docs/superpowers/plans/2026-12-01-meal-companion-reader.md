# Meal Companion — Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone-installable, read-only companion that renders this week's meals as a readable recipe and a cooking step mode, and the grocery list split into buy-now and buy-closer-to-the-day with per-item provenance.

**Architecture:** A new Vite app at `companion/`, separate from `dashboard/` (different device, different browser target, different look). Plain ES modules, no framework, matching the repo's style but using real modules with exports rather than `window.App` globals, because this code is unit-tested. It reads Todoist directly over REST v2, parses recipe bodies out of task descriptions, and caches everything in `localStorage`. It performs **no Todoist writes** — check-offs are held in a local pending queue that is deliberately never drained in this plan.

**Tech Stack:** Vite, Vitest, Wrangler (static asset Worker), vanilla ES modules, CSS custom properties. No runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-01-meal-companion-design.md`

## Scope

The spec describes four subsystems. This plan implements **one**:

| Subsystem | Status |
|---|---|
| **1. Reader (this plan)** | Unblocked. Ships alone — it fixes the original complaint. |
| 2. Writes and queue drain | Blocked on the owner enabling writes (spec: Development and testing). |
| 3. Worker API and repair | Blocked on HomeHQ: needs the plan JSON shape, the spec's `[V]` rules and the validator. |
| 4. HomeHQ planner changes | Blocked on HomeHQ being attached to a session. |

This plan therefore uses the spec's **fallback** provenance path throughout (match grocery items against the week's ingredient lines; classify perishability by keyword). Subsystem 4 later supplies authoritative provenance; the interface in Task 5 is shaped so that becomes a second source, not a rewrite.

## Global Constraints

- **iOS Safari is the floor.** No service-worker background sync. Sync happens on app foreground and on explicit user action only.
- **Caches must survive eviction.** Every cached value is treated as absent-by-default; the app rebuilds from Todoist when a read returns nothing.
- **No Todoist writes in this plan.** No code path may call a Todoist endpoint with a method other than `GET`.
- **This repo is public.** No tokens, no project or section IDs, no household recipe text, no people's names in any committed file. Test fixtures are synthetic and carry the format's shape only.
- **Do not modify `dashboard/`.** The frame app keeps working untouched.
- **Provenance is read from the Todoist task description**, never from item content or labels.
- **A recipe that does not match the format shows its raw text** and records a problem; it never renders a partial cooking view.
- **Todoist is authoritative for state.** On a successful fetch, Todoist's version replaces the cache.
- `companion/` keeps the repo's plain-module style. No framework, no runtime dependency added without a line in the commit message saying why.

## Review Focus

Five input classes the spec implies, each pinned by a test in the task that owns the code:

1. **A description that isn't in the planner's format at all.** The recipe library already holds items whose description starts with a source URL and a `Serves 2 · Cook 20 min` line instead of the planner's header. Must fall back to raw text, not a half-built cooking view. — *Task 2*
2. **A pantry staple whose name appears inside a dated recipe's ingredient line.** e.g. an item `Kosher salt` against an ingredient line `Kosher salt & black pepper — to taste`. Must not be tagged perishable-for-Friday and hidden from the buy-now list. — *Task 5*
3. **An expired or revoked token.** A `401` must prompt re-entry; it must not render an empty grocery list that reads as "all stocked up". — *Task 1*
4. **Storage evicted mid-shop.** iOS can drop `localStorage` between sessions. Pending check-offs are local-only in this plan, so eviction silently loses them. The queue must declare its own age and the UI must say the checks are unsynced. — *Task 6*
5. **A week with no dated meals.** Between planning runs there may be no meal tasks for the current week. Week view must render an empty state, not crash on an absent day. — *Task 8*

---

### Task 1: Scaffold and the Todoist read client

**Files:**
- Create: `companion/package.json`, `companion/vite.config.js`, `companion/wrangler.jsonc`, `companion/.gitignore`, `companion/index.html`
- Create: `companion/src/todoist/client.js`
- Test: `companion/test/todoist-client.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `createClient({ token, fetchImpl }) -> Client`
  - `Client.listTasks({ projectId, sectionId }) -> Promise<RawTask[]>`
  - `Client.listSections({ projectId }) -> Promise<RawSection[]>`
  - `Client.listProjects() -> Promise<RawProject[]>`
  - Throws `TodoistAuthError` on `401`, `TodoistError` on any other non-2xx.
  - `RawTask` is Todoist REST v2's task shape, passed through unchanged.

- [ ] **Step 1: Write the failing tests**

```js
// companion/test/todoist-client.test.js
test('listTasks requests the project and passes the bearer token', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, opts]); return jsonOk([]); };
  await createClient({ token: 't0ken', fetchImpl }).listTasks({ projectId: 'P1' });
  expect(calls[0][0]).toBe('https://api.todoist.com/rest/v2/tasks?project_id=P1');
  expect(calls[0][1].headers.Authorization).toBe('Bearer t0ken');
  expect(calls[0][1].method ?? 'GET').toBe('GET');
});

test('listTasks narrows by section when given one', async () => { /* url ends with &section_id=S1 */ });

test('a 401 throws TodoistAuthError', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => '' });
  await expect(createClient({ token: 'bad', fetchImpl }).listTasks({ projectId: 'P1' }))
    .rejects.toBeInstanceOf(TodoistAuthError);
});

test('a 500 throws TodoistError carrying the status', async () => { /* err.status === 500 */ });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- todoist-client`
Expected: FAIL — module not found.

- [ ] **Step 3: Scaffold the project**

`package.json` with scripts `dev` (vite), `build` (vite build), `test` (vitest run), `deploy` (vite build && wrangler deploy); devDependencies vite, vitest, wrangler. `vite.config.js` sets `build.target: 'safari15'` (iOS floor, not the dashboard's `chrome106`) and a `test` block with `environment: 'jsdom'`. `wrangler.jsonc` mirrors `dashboard/wrangler.jsonc` with `name: "home-companion"`. `.gitignore` adds `node_modules`, `dist`, and `fixtures/real/` — the last so captured real descriptions can sit on disk without being committed.

- [ ] **Step 4: Implement the client in `companion/src/todoist/client.js`**

`fetchImpl` defaults to `globalThis.fetch`, so tests inject and the app does not. Export the two error classes.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd companion && npm test -- todoist-client`
Expected: PASS, 4 tests.

- [ ] **Step 6: Verify Todoist allows browser CORS**

Run the dev server and call `listTasks` from the page against a real token. If the browser blocks it, stop and record in the plan that reads must proxy through the Worker — that changes Task 7's wiring but no interface above. Do not work around it with a public CORS proxy.

- [ ] **Step 7: Commit**

```bash
git add companion/
git commit -m "feat(companion): scaffold vite app and Todoist read client"
```

---

### Task 2: Recipe description parser

**Files:**
- Create: `companion/src/recipe/parse.js`
- Create: `companion/test/fixtures/recipes.js` (synthetic, invented food)
- Test: `companion/test/recipe-parse.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `parseRecipe(description: string) -> Recipe` where

```js
Recipe = {
  ok: boolean,              // false when INGREDIENTS or STEPS is missing
  title: string|null,
  meta: { cuisine, kcal, protein, fat, carbs }|null,
  timing: { activeMin, totalMin }|null,
  makes: string|null,              // text after "Makes:"
  usesLeftoversFrom: string|null,  // text after "Uses leftovers from:"
  summary: string|null,
  ingredients: [{ name: string, qty: string|null }],
  steps: [{ n: number, text: string, eaterNotes: [{ eater: string, text: string }] }],
  variants: [{ eater: string, text: string }],
  raw: string,              // always the input, untouched
  problems: string[]
}
```

- [ ] **Step 1: Write the failing tests**

```js
test('parses the nutrition line into numbers', () => {
  const r = parseRecipe(FIXTURES.full);
  expect(r.meta).toEqual({ cuisine: 'Coastal', kcal: 640, protein: 58, fat: 16, carbs: 70 });
});

test('parses timing', () => { expect(parseRecipe(FIXTURES.full).timing).toEqual({ activeMin: 20, totalMin: 35 }); });

test('splits ingredients on the em dash into name and quantity', () => {
  const r = parseRecipe(FIXTURES.full);
  expect(r.ingredients).toContainEqual({ name: 'Flat beans, trimmed', qty: '12 oz' });
});

test('an ingredient with no dash keeps a null quantity', () => { /* { name: 'Flake salt', qty: null } */ });

test('numbers the steps from one and keeps their text', () => {
  const r = parseRecipe(FIXTURES.full);
  expect(r.steps.map(s => s.n)).toEqual([1, 2, 3, 4]);
  expect(r.steps[1].text).toMatch(/^Heat the oven/);
});

test('lifts a per-eater sentence out of the step that carries it', () => {
  const r = parseRecipe(FIXTURES.full);
  expect(r.steps[2].eaterNotes).toEqual([{ eater: 'SMALL', text: 'Set a smaller serving aside before adding the sauce.' }]);
});

test('collects recipe-level variant paragraphs', () => {
  expect(parseRecipe(FIXTURES.full).variants.map(v => v.eater)).toEqual(['SECOND', 'SMALL']);
});

test('captures the chain lines verbatim', () => {
  expect(parseRecipe(FIXTURES.cooksDouble).makes).toBe('2 dinners tonight plus beans for Thursday’s pie');
  expect(parseRecipe(FIXTURES.remix).usesLeftoversFrom).toBe('Harbour Bean Tray');
});

// Review Focus 1
test('a description in a foreign format is not ok and keeps its raw text', () => {
  const r = parseRecipe(FIXTURES.urlFirst); // starts with a source URL + "Serves 2 · Cook 20 min"
  expect(r.ok).toBe(false);
  expect(r.steps).toEqual([]);
  expect(r.raw).toBe(FIXTURES.urlFirst);
  expect(r.problems).toContain('no INGREDIENTS block');
});

test('an empty description is not ok and does not throw', () => { expect(parseRecipe('').ok).toBe(false); });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- recipe-parse`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the synthetic fixtures**

Five descriptions in `companion/test/fixtures/recipes.js`: `full` (every block present, two variants, one per-step eater note), `cooksDouble` (a `Makes:` line), `remix` (a `Uses leftovers from:` line), `urlFirst` (source URL then `Serves N · Cook N min`, no `INGREDIENTS`/`STEPS` headings), `empty`. Invented dishes and ingredients only. Eater keywords in fixtures are `SECOND` and `SMALL`, so no committed file implies anything about the household.

- [ ] **Step 4: Implement `parseRecipe` in `companion/src/recipe/parse.js`**

Block-scan: split on lines, find the `INGREDIENTS` and `STEPS` headings, treat everything before the first blank line as the header, everything after `STEPS`' last numbered item as variants. Per-eater detection is an upper-case word of 3+ letters followed by a colon, at the start of a paragraph (recipe-level) or of a sentence inside a step (step-level). Ingredient quantity split is on the em dash `—` only; a hyphen inside a name must not split it.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd companion && npm test -- recipe-parse`
Expected: PASS, 11 tests.

- [ ] **Step 6: Check the parser against real captured descriptions**

The spec requires the parser be tested against real descriptions held outside this repo. Save several real meal and recipe-library descriptions into `companion/fixtures/real/` (gitignored by Task 1) and run a throwaway script that parses each and prints `ok` and `problems`. Every dated meal description must come back `ok: true`. Recipe-library entries in a foreign format may come back `ok: false` — that is correct, and Task 9 renders them as raw text. Record the counts in the commit message. Do not commit anything from that directory.

- [ ] **Step 7: Commit**

```bash
git add companion/src/recipe/parse.js companion/test/
git commit -m "feat(companion): parse recipe bodies out of Todoist descriptions"
```

---

### Task 3: Chain edges between meals

**Files:**
- Create: `companion/src/recipe/chain.js`
- Test: `companion/test/chain.test.js`

**Interfaces:**
- Consumes: `parseRecipe` (Task 2) — specifically `makes` and `usesLeftoversFrom`.
- Produces:
  - `chainEdges(meals: Meal[]) -> Edge[]` where `Meal = { id, title, date, recipe }` and `Edge = { fromId, toId, kind: 'cooks-double'|'remix', note: string }`
  - `brokenBy(meals, changedId, change: 'removed'|'moved') -> Edge[]` — the edges that no longer hold.

- [ ] **Step 1: Write the failing tests**

```js
test('a Makes line pointing at a later dish produces a cooks-double edge', () => {
  expect(chainEdges(MEALS)).toContainEqual(
    { fromId: 'm1', toId: 'm3', kind: 'cooks-double', note: expect.stringContaining('Thursday') });
});

test('a Uses-leftovers-from line matches the earlier dish by title', () => { /* kind: 'remix' */ });

test('a chain line naming a dish that is not in the week yields no edge', () => {
  expect(chainEdges(MEALS_MISSING_TARGET)).toEqual([]);
});

test('removing the source night reports the dependent edge as broken', () => {
  expect(brokenBy(MEALS, 'm1', 'removed').map(e => e.toId)).toEqual(['m3']);
});

test('moving a source night after its dependent reports the edge as broken', () => {
  expect(brokenBy(MEALS, 'm1', 'moved').map(e => e.toId)).toEqual(['m3']);
});

test('removing a night nothing depends on reports nothing broken', () => {
  expect(brokenBy(MEALS, 'm2', 'removed')).toEqual([]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- chain`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `chainEdges` and `brokenBy` in `companion/src/recipe/chain.js`**

Match a chain line's target by case-insensitive containment against the other meals' titles in the same week; a title that matches more than one meal matches the nearest later date for `Makes:` and the nearest earlier date for `Uses leftovers from:`. An unmatched target yields no edge and is not an error — Task 4 of the HomeHQ subsystem replaces this inference with explicit fields.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- chain`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/recipe/chain.js companion/test/chain.test.js
git commit -m "feat(companion): derive meal chain edges and detect broken ones"
```

---

### Task 4: Perishability classifier

**Files:**
- Create: `companion/src/grocery/perishable.js`
- Test: `companion/test/perishable.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `classify(itemName: string) -> 'perishable' | 'pantry' | 'unknown'`
  - `FRESH_MARKERS: string[]`, `PANTRY_MARKERS: string[]` — exported so Task 7 derives its categories from the same lists rather than a second copy.

- [ ] **Step 1: Write the failing tests**

```js
test.each([
  ['Peeled raw shrimp (1 lb)', 'perishable'],
  ['Cod fillets (about 1 1/4 lb)', 'perishable'],
  ['Fresh basil (2 cups)', 'perishable'],
  ['Baby spinach (2 containers, 10 oz each)', 'perishable'],
])('%s is perishable', (name, want) => { expect(classify(name)).toBe(want); });

test.each([
  ['Kosher salt', 'pantry'],
  ['Basmati rice, dry', 'pantry'],
  ['Low-sodium chickpeas (1 can)', 'pantry'],
  ['Paper towels', 'pantry'],
  ['Laundry pods', 'pantry'],
])('%s is pantry', (name, want) => { expect(classify(name)).toBe(want); });

test('a name matching nothing is unknown', () => { expect(classify('Zorbrix pouch')).toBe('unknown'); });

test('canned or dried forms of a fresh food read as pantry', () => {
  expect(classify('Canned tomatoes')).toBe('pantry');
  expect(classify('Dried basil')).toBe('pantry');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- perishable`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `classify` in `companion/src/grocery/perishable.js`**

Two keyword sets and an order: a pantry-form marker (`canned`, `can`, `dry`, `dried`, `jar`, `frozen`, `pods`, `towels`) wins over a fresh-food marker, so `Canned tomatoes` is pantry. Neither matching returns `unknown`. Keep the lists as exported arrays so Task 5's tests can extend them without editing logic.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- perishable`
Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/grocery/perishable.js companion/test/perishable.test.js
git commit -m "feat(companion): classify grocery items as perishable or pantry"
```

---

### Task 5: Provenance — which meal and day an item is for

**Files:**
- Create: `companion/src/grocery/provenance.js`
- Test: `companion/test/provenance.test.js`

**Interfaces:**
- Consumes: `classify` (Task 4); `Recipe.ingredients` (Task 2).
- Produces:
  - `readProvenance(description: string) -> Provenance|null` — the authoritative path: parses what the HomeHQ push script will write into the task description. Returns `null` when absent.
  - `inferProvenance(itemName: string, meals: Meal[]) -> Provenance` — the fallback path.
  - `Provenance = { source: 'declared'|'inferred'|'none', perishable: boolean, needs: [{ mealId, title, date }] }`
  - `provenanceFor(task, meals) -> Provenance` — `readProvenance` first, `inferProvenance` second.
  - `normaliseItemName(name: string) -> string` — strips a trailing parenthesised quantity and lower-cases. Exported because Task 10 matches step text against ingredient names with the same rule.

- [ ] **Step 1: Write the failing tests**

```js
test('declared provenance in the description wins', () => {
  const p = provenanceFor({ content: 'Flat beans (12 oz)', description: 'for: m3 | perishable: true' }, MEALS);
  expect(p.source).toBe('declared');
  expect(p.needs[0].mealId).toBe('m3');
});

test('an item with no description is inferred from ingredient lines', () => {
  const p = provenanceFor({ content: 'Flat beans (12 oz)', description: '' }, MEALS);
  expect(p.source).toBe('inferred');
  expect(p.needs.map(n => n.mealId)).toEqual(['m3']);
});

test('quantity parentheses are ignored when matching', () => { /* 'Cod fillets (about 1 1/4 lb)' matches 'Cod fillets' */ });

test('an item needed by two meals lists both', () => {
  expect(provenanceFor({ content: 'Lemon', description: '' }, MEALS).needs).toHaveLength(2);
});

test('an item matching no ingredient line has source none and no needs', () => {
  const p = provenanceFor({ content: 'Laundry pods', description: '' }, MEALS);
  expect(p).toMatchObject({ source: 'none', perishable: false, needs: [] });
});

// Review Focus 2
test('a pantry staple is not given needs even when its name appears in an ingredient line', () => {
  // MEALS has an ingredient line "Kosher salt & black pepper — to taste"
  const p = provenanceFor({ content: 'Kosher salt', description: '' }, MEALS);
  expect(p.perishable).toBe(false);
  expect(p.needs).toEqual([]);
});

test('declared provenance is trusted even when the classifier disagrees', () => {
  const p = provenanceFor({ content: 'Kosher salt', description: 'for: m1 | perishable: true' }, MEALS);
  expect(p).toMatchObject({ source: 'declared', perishable: true });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- provenance`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the three functions in `companion/src/grocery/provenance.js`**

Normalise an item name for matching by stripping any trailing parenthesised quantity and lower-casing. Infer a need when the normalised name appears in an ingredient line's `name`. Gate inference on `classify` returning `perishable` or `unknown` — a `pantry` result yields `{ source: 'none', perishable: false, needs: [] }`, which is what makes Review Focus 2 pass. `readProvenance` parses the `for:`/`perishable:` form and ignores anything else in the description.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- provenance`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/grocery/provenance.js companion/test/provenance.test.js
git commit -m "feat(companion): resolve grocery item provenance, declared or inferred"
```

---

### Task 6: Cache and pending queue

**Files:**
- Create: `companion/src/store/cache.js`, `companion/src/store/queue.js`
- Test: `companion/test/cache.test.js`, `companion/test/queue.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `cache.read(key) -> { value, savedAt: number }|null` — `null` on absent, malformed, or unreadable storage.
  - `cache.write(key, value) -> boolean` — `false` when storage refuses, never throws.
  - `queue.add({ taskId, op: 'check'|'uncheck' }) -> void`
  - `queue.list() -> [{ taskId, op, at: number }]`
  - `queue.has(taskId) -> boolean`
  - `queue.remove(taskId) -> void`
  - `queue.ageMs(now) -> number|null` — age of the oldest entry, `null` when empty.
  - Neither module performs network calls. `queue` has no drain function in this plan.

- [ ] **Step 1: Write the failing tests**

```js
// cache
test('a written value round-trips with a savedAt', () => { /* read().value deep-equals */ });
test('a malformed stored value reads as null', () => { localStorage.setItem('k', '{not json'); expect(cache.read('k')).toBeNull(); });
test('write returns false and does not throw when storage throws', () => { /* stub setItem to throw QuotaExceededError */ });
test('read returns null and does not throw when storage throws', () => { /* stub getItem to throw */ });

// queue
test('adding then listing returns the op with a timestamp', () => { /* [{ taskId:'t1', op:'check', at: expect.any(Number) }] */ });
test('adding the same task twice keeps one entry with the latest op', () => {
  queue.add({ taskId: 't1', op: 'check' }); queue.add({ taskId: 't1', op: 'uncheck' });
  expect(queue.list()).toHaveLength(1);
  expect(queue.list()[0].op).toBe('uncheck');
});
test('has reports membership', () => { /* true then false after remove */ });

// Review Focus 4
test('ageMs reports the oldest entry so the UI can warn about unsynced checks', () => {
  queue.add({ taskId: 't1', op: 'check' });
  expect(queue.ageMs(Date.now() + 60000)).toBeGreaterThanOrEqual(60000);
});
test('ageMs is null on an empty queue', () => { expect(queue.ageMs(Date.now())).toBeNull(); });
test('an evicted queue reads as empty rather than throwing', () => { localStorage.clear(); expect(queue.list()).toEqual([]); });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- cache queue`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement both modules**

Every `localStorage` access sits inside `try`/`catch`; a failure is a miss, never an exception. `queue` persists through `cache` so it inherits that behaviour, and keys itself under one storage key holding an array.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- cache queue`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/store/ companion/test/cache.test.js companion/test/queue.test.js
git commit -m "feat(companion): eviction-tolerant cache and local pending queue"
```

---

### Task 7: Grocery grouping

**Files:**
- Create: `companion/src/grocery/group.js`
- Test: `companion/test/group.test.js`

**Interfaces:**
- Consumes: `provenanceFor` (Task 5).
- Produces: `groupList({ tasks, meals, today, horizonDays = 2, store = 'all' }) -> { buyNow: [{ category, items }], buyLater: [Item], counts: { now, later } }` where `Item = { id, name, store, provenance, label: string|null }` and `label` is the display string for a dated fresh item.

- [ ] **Step 1: Write the failing tests**

```js
test('a perishable needed beyond the horizon goes to buyLater', () => {
  const g = groupList({ tasks: TASKS, meals: MEALS, today: D('2026-12-01'), horizonDays: 2 });
  expect(g.buyLater.map(i => i.name)).toContain('Peeled raw shrimp (1 lb)');
});

test('a perishable needed inside the horizon stays in buyNow', () => { /* cauliflower for today */ });

test('a pantry item always stays in buyNow', () => { /* 'Kosher salt' in a buyNow category */ });

test('a dated fresh item carries a day-and-meal label', () => {
  const later = groupList({ tasks: TASKS, meals: MEALS, today: D('2026-12-01') }).buyLater;
  expect(later.find(i => i.name.startsWith('Peeled raw shrimp')).label).toBe('Sun · Harbour Prawn Rice');
});

test('a pantry item carries no label', () => { /* label === null */ });

test('buyNow groups are ordered by the category order and omit empty ones', () => {
  expect(groupList({ tasks: TASKS, meals: MEALS, today: D('2026-12-01') }).buyNow.map(g => g.category))
    .toEqual(['Produce', 'Meat', 'Pantry', 'Household']);
});

test('a store filter narrows both sections', () => {
  const g = groupList({ tasks: TASKS, meals: MEALS, today: D('2026-12-01'), store: 'costco' });
  expect(g.buyNow.every(c => c.items.every(i => i.store === 'costco'))).toBe(true);
});

test('counts match the items returned', () => { /* counts.now and counts.later */ });

test('two items with the same name stay as two items', () => {
  expect(groupList({ tasks: DUPLICATE_LEMONS, meals: MEALS, today: D('2026-12-01') }).counts.now).toBe(2);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- group`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `groupList` in `companion/src/grocery/group.js`**

An item goes to `buyLater` when its provenance is perishable and its earliest need is more than `horizonDays` after `today`. Category comes from the Todoist section name where there is one, else from the perishability classifier's keyword set; export the category order as a constant. Items are keyed by task id throughout, never by name.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- group`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/grocery/group.js companion/test/group.test.js
git commit -m "feat(companion): split the grocery list into buy-now and buy-later"
```

---

### Task 8: App shell, week model, week view

**Files:**
- Create: `companion/src/app/shell.js`, `companion/src/app/setup.js`, `companion/src/model/week.js`, `companion/src/views/week.js`
- Create: `companion/src/css/tokens.css`, `companion/src/css/base.css`, `companion/src/css/week.css`
- Create: `companion/src/main.js`
- Test: `companion/test/week-model.test.js`, `companion/test/shell.test.js`

**Interfaces:**
- Consumes: `createClient` (1), `parseRecipe` (2), `chainEdges` (3), `cache` (6).
- Produces:
  - `loadWeek({ client, cache, today }) -> Promise<{ days: [{ date, meals }], edges, stale: boolean, problems }>` — serves cache first, then replaces from Todoist; `stale` is true when the network leg failed.
  - `mountShell(root, { onRoute }) -> { go(route) }` with routes `week`, `meal/:id`, `shop`, `setup`.
  - `renderWeek(container, week) -> void`

- [ ] **Step 1: Write the failing tests**

```js
// week model
test('loadWeek groups dated meals into seven days from Monday', () => {
  const w = await loadWeek({ client: fakeClient(TASKS), cache: memCache(), today: D('2026-12-01') });
  expect(w.days).toHaveLength(7);
  expect(w.days[0].date.getDay()).toBe(1);
});

test('loadWeek attaches parsed recipes and chain edges', () => { /* edges.length === 2 */ });

test('a network failure serves the cache and marks the week stale', () => {
  // cache primed, client throws
  expect(w.stale).toBe(true);
  expect(w.days.some(d => d.meals.length)).toBe(true);
});

test('a network failure with an empty cache yields seven empty days, not a throw', () => { /* stale true, no meals */ });

// Review Focus 5
test('a week with no dated meals renders an empty state', () => {
  const el = document.createElement('div');
  renderWeek(el, { days: sevenEmptyDays(), edges: [], stale: false, problems: [] });
  expect(el.textContent).toMatch(/no meals planned/i);
  expect(el.querySelectorAll('[data-meal]')).toHaveLength(0);
});

test('renderWeek draws a chain note between dependent nights', () => {
  renderWeek(el, WEEK_WITH_EDGE);
  expect(el.querySelector('[data-chain]').textContent).toMatch(/needs this/i);
});

// shell
test('an unknown route falls back to week', () => { /* go('nonsense') -> route 'week' */ });
test('with no stored token the shell routes to setup', () => { /* route 'setup' */ });

// Review Focus 3
test('a TodoistAuthError routes to setup with a re-enter message, not an empty list', () => {
  // client throws TodoistAuthError
  expect(route()).toBe('setup');
  expect(root.textContent).toMatch(/sign in again/i);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- week-model shell`
Expected: FAIL — modules not found.

- [ ] **Step 3: Write the stylesheet tokens**

`tokens.css` carries the palette and type agreed in the mockups: paper `#F7F6F4`, card `#FFFFFF`, ink `#17161A`, secondary ink `#56534D`, rule `#E3E0DA`, primary `#0F5E55`, deferred-item accent `#B4500F`, cooking-mode ground `#17161A` with primary `#7FD4BD`. Type: Inter for UI, Space Grotesk for headings and numerals. These are the companion's own tokens; `dashboard/css/tokens.css` is untouched. Minimum tap target 44px as a token.

- [ ] **Step 4: Implement the model, shell, setup screen and week view**

`setup.js` takes a Todoist API token, stores it through `cache`, and is the only place a token is entered; it never logs the value. The shell is a hash router with a three-item tab bar (Week, Cook, Shop). Views render HTML strings into their container, matching the repo's existing view style.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd companion && npm test -- week-model shell`
Expected: PASS, 9 tests.

- [ ] **Step 6: Commit**

```bash
git add companion/src companion/test
git commit -m "feat(companion): app shell, week model and week view"
```

---

### Task 9: Meal reading view

**Files:**
- Create: `companion/src/views/meal.js`, `companion/src/css/meal.css`
- Test: `companion/test/meal-reading.test.js`

**Interfaces:**
- Consumes: `loadWeek` (8), `Recipe` (2), `queue` (6).
- Produces: `renderReading(container, { meal, onStartCooking }) -> void`

- [ ] **Step 1: Write the failing tests**

```js
test('shows title, nutrition and timing', () => { /* textContent matches 640 kcal and 35 min */ });
test('lists every ingredient with its quantity', () => { expect(el.querySelectorAll('[data-ing]')).toHaveLength(9); });
test('ticking an ingredient marks it gathered and updates the counter', () => {
  el.querySelector('[data-ing]').click();
  expect(el.querySelector('[data-gathered]').textContent).toMatch(/1 of 9/);
});
test('lists every step in order', () => { /* 4 [data-step] nodes, first starts with the first step text */ });
test('renders each recipe-level variant as its own block', () => { expect(el.querySelectorAll('[data-variant]')).toHaveLength(2); });
test('start cooking calls the callback', () => { /* spy called once */ });
test('a chain source shows what depends on it', () => { /* matches /Thursday/ */ });

// pairs with Review Focus 1
test('an unparseable recipe shows its raw text and no ingredient list', () => {
  renderReading(el, { meal: { recipe: parseRecipe(FIXTURES.urlFirst) } });
  expect(el.querySelector('[data-raw]').textContent).toContain('Serves 2');
  expect(el.querySelectorAll('[data-ing]')).toHaveLength(0);
});
test('an unparseable recipe hides the start-cooking control', () => { expect(el.querySelector('[data-start]')).toBeNull(); });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- meal-reading`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `renderReading` in `companion/src/views/meal.js`**

Gathered ingredients are view state only — they are not groceries and never touch the queue. Use real `<button>` elements for tickable rows so they are keyboard reachable.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- meal-reading`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/views/meal.js companion/src/css/meal.css companion/test/meal-reading.test.js
git commit -m "feat(companion): recipe reading view"
```

---

### Task 10: Cooking step mode

**Files:**
- Modify: `companion/src/views/meal.js`, `companion/src/css/meal.css`
- Test: `companion/test/meal-step.test.js`

**Interfaces:**
- Consumes: `Recipe.steps` (2).
- Produces: `renderStep(container, { meal, index, onIndex, onExit }) -> void`

- [ ] **Step 1: Write the failing tests**

```js
test('shows the current step number, total and text', () => { /* "STEP 3 OF 4" and the step text */ });
test('next advances the index through the callback', () => { /* onIndex called with 3 */ });
test('back at the first step is disabled', () => { expect(el.querySelector('[data-back]').disabled).toBe(true); });
test('the last step labels its control as finishing', () => { expect(el.querySelector('[data-next]').textContent).toMatch(/done/i); });
test('shows only the ingredients that step names', () => { expect(el.querySelectorAll('[data-need]')).toHaveLength(2); });
test('shows a per-eater note when the step carries one', () => { expect(el.querySelector('[data-eater]').textContent).toMatch(/plain portion/i); });
test('falls back to the recipe-level variant when the step carries none', () => { /* matches the SECOND variant text */ });
test('a step with no eater note and no variant shows neither', () => { expect(el.querySelector('[data-eater]')).toBeNull(); });
test('an index past the end clamps to the last step', () => { /* "STEP 4 OF 4" */ });
test('exit calls the callback', () => { /* spy called once */ });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- meal-step`
Expected: FAIL — `renderStep` is not exported.

- [ ] **Step 3: Implement `renderStep`**

A step's ingredients are those whose normalised name appears in the step text, reusing Task 5's normaliser rather than a second copy. Step mode uses the dark ground from `tokens.css`; body type no smaller than 22px.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- meal-step`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/views/meal.js companion/src/css/meal.css companion/test/meal-step.test.js
git commit -m "feat(companion): one-step-at-a-time cooking mode"
```

---

### Task 11: Shop view

**Files:**
- Create: `companion/src/views/shop.js`, `companion/src/css/shop.css`
- Test: `companion/test/shop-view.test.js`

**Interfaces:**
- Consumes: `groupList` (7), `queue` (6).
- Produces: `renderShop(container, { list, queue, now, onToggle, onStoreChange }) -> void`

- [ ] **Step 1: Write the failing tests**

```js
test('renders buy-now categories and the buy-later section', () => { /* 4 [data-category], 1 [data-later] */ });
test('a buy-later item shows its day-and-meal label', () => { /* matches 'Sun · Harbour Prawn Rice' */ });
test('a pantry item shows no label', () => { /* [data-label] absent within that row */ });
test('tapping an item calls onToggle with its id', () => { /* spy called with 't3' */ });
test('an item in the queue renders as checked', () => { /* aria-pressed === 'true' */ });
test('a costco item shows its store badge when the filter is all', () => { /* [data-store] present */ });
test('the store badge is hidden when filtered to that store', () => { /* absent */ });
test('an empty list shows an all-done state', () => { expect(el.textContent).toMatch(/nothing left/i); });

// Review Focus 4
test('a pending queue shows an unsynced warning naming the count', () => {
  renderShop(el, { list: LIST, queue: queueWith(3), now: Date.now(), onToggle() {} });
  expect(el.querySelector('[data-unsynced]').textContent).toMatch(/3 .*not .*synced/i);
});
test('an empty queue shows no unsynced warning', () => { expect(el.querySelector('[data-unsynced]')).toBeNull(); });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- shop-view`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `renderShop`**

Rows are `<button aria-pressed>`, at least 56px tall. The unsynced warning is permanent while the queue is non-empty, because in this plan the queue never drains — its copy must say the checks live only on this phone.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- shop-view`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add companion/src/views/shop.js companion/src/css/shop.css companion/test/shop-view.test.js
git commit -m "feat(companion): grocery list view with buy-now and buy-later"
```

---

### Task 12: Installable on iOS, offline assets

**Files:**
- Create: `companion/public/manifest.webmanifest`, `companion/public/icon-192.png`, `companion/public/icon-512.png`, `companion/src/sw.js`
- Modify: `companion/index.html`, `companion/src/main.js`
- Test: `companion/test/sw-cache.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `assetStrategy(request, cacheApi) -> Promise<Response>` — the service worker's handler, exported so it is testable without a worker environment.

- [ ] **Step 1: Write the failing tests**

```js
test('an app-shell request is served from cache when present', async () => { /* returns the cached response */ });
test('an app-shell request falls through to network on a cache miss and stores the result', async () => { /* cache.put called */ });
test('an api.todoist.com request is never cached', async () => {
  await assetStrategy(new Request('https://api.todoist.com/rest/v2/tasks'), cacheApi);
  expect(cacheApi.put).not.toHaveBeenCalled();
});
test('a failed network request for an uncached asset rejects rather than returning an empty 200', async () => { /* rejects */ });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd companion && npm test -- sw-cache`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the manifest, icons, service worker and onboarding**

`index.html` gets `viewport` with `width=device-width` and `viewport-fit=cover` (not the dashboard's fixed 1280), `apple-mobile-web-app-capable`, and `theme-color` matching `--paper`. Icons are generated, not copied from `dashboard/public`, so the two apps are distinguishable on a home screen. `main.js` registers the worker and, on iOS Safari when not already standalone, shows a one-time Add-to-Home-Screen prompt — there is no `beforeinstallprompt` on iOS, so this is a static instruction, dismissible and remembered through `cache`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd companion && npm test -- sw-cache`
Expected: PASS, 4 tests.

- [ ] **Step 5: Run the whole suite and build**

Run: `cd companion && npm test && npm run build`
Expected: all tests pass; `dist/` written.

- [ ] **Step 6: Commit**

```bash
git add companion/
git commit -m "feat(companion): installable PWA shell with offline assets"
```

---

## What this plan deliberately leaves out

- **Any Todoist write.** The queue is built and surfaced, never drained. Draining it is subsystem 2, behind the owner's explicit go-ahead.
- **Adding or amending a grocery item.** The spec puts an add control one tap from the list, but an add that reaches no further than this phone is a phantom item. The control arrives with subsystem 2, wired to a real write.
- **Moving a meal to another day, and marking a night eaten out.** Both are writes. Chain detection warns about the consequences already; performing them is subsystem 2.
- **The grocery delta for a substitution.** Mechanical, but it only has a consumer once repair exists.
- **Repair.** Chain *detection* ships here (Task 3) because it is mechanical and offline; repair needs the Worker and HomeHQ.
- **The Worker API.** `companion/wrangler.jsonc` deploys static assets only, exactly as `dashboard/` does today. A server script arrives with subsystem 3.
- **Authoritative provenance.** `readProvenance` exists and is tested, but nothing writes that form until subsystem 4.

---

## Amendment, 2026-12-02 — Todoist REST v2 is gone

Task 1 pinned `https://api.todoist.com/rest/v2`. Verified during execution:
`/rest/v2/tasks` and `/rest/v2/projects` both return **HTTP 410 Gone**. The
API was removed. Every test in the suite mocks `fetch`, so nine green tasks
did not catch it.

The current API is `https://api.todoist.com/api/v1`, and it differs in ways
that reach the client's contract:

- List endpoints return `{ results: [...], next_cursor: string|null }`, not a
  bare array. `limit` and `cursor` drive pagination, default page size 50, so
  a caller must follow cursors.
- `due` is an object; `due.date` is a date-only string, which the local-date
  convention applies to.
- `checked` is the completion flag.

A task is inserted before Task 8 to port `companion/src/todoist/client.js`,
keeping its exported interface unchanged so no later task is affected. Task 8
is held until it lands, because `loadWeek` depends on the response shape.

**CORS is confirmed working**, so the phone calls Todoist directly and this
plan's static-asset-only deployment stands — no Worker read proxy. A preflight
`OPTIONS` with an `Origin` header returns that origin in
`access-control-allow-origin` and permits `Authorization`. The browser probe
that failed earlier was a container artifact, not a CORS rejection.

## Amendment, 2026-12-02 — superseded task text

Three pieces of task text were superseded by rulings during execution and are
recorded here so a later reader does not reinstate them:

- **Task 10's `falls back to the recipe-level variant when the step carries
  none`** is reversed: step mode shows a note only when the step itself
  carries one. See the spec's Amendments for why.
- **Task 6's `queue.add(...) -> void` and `queue.remove(taskId) -> void`**
  both return a boolean, so a refused storage write is visible.
- **Task 1's `RawTask is Todoist REST v2's task shape`** is superseded by the
  api/v1 Amendment above.
