# Meal Companion — design

**Date:** 2026-12-01
**Status:** design complete, reviewed, awaiting approval to plan
**Size:** project

> This repo is public. This document describes shapes, contracts and
> behaviour only. Household specifics — targets, exclusions, allergens,
> store names, recipe text, people's names, project IDs, tokens — live in
> the private HomeHQ repo and never belong here.

## Intent and why

A phone app for the two adults in a household that already runs a HomeHQ
meal planner. The planner produces a week of meals and a merged grocery
list, and pushes both into Todoist. Todoist is a fine store and a poor
reader: a recipe arrives as one ~60-line plain-text task description, and
the grocery list is a flat set of bare strings. Reading a recipe at the
stove and working the list in a store are both unpleasant.

The app exists to make those two moments good, and to let the week be
repaired from the phone when real life breaks the plan.

It is not a second copy of the meal plan. Todoist stays the thing that
holds the data, because the planner writes there and other surfaces (the
Todoist apps, the kitchen frame dashboard) read it.

## Goals

1. **Read a recipe well while cooking.** Hybrid: the whole recipe for
   reading through before starting, a one-step-at-a-time mode once
   actually cooking.
2. **Work the grocery list well while shopping.** Grouped, big targets,
   instant check-off, store filter, usable with no signal.
3. **Don't buy perishables too early.** The list separates what to buy
   now from what to buy closer to the day it is needed, and tags fresh
   items with the day and meal they are for.
4. **Repair the week from the phone**, including healing the nights that
   depended on a night that didn't happen.
5. **Both adults use it**, each acting as themselves in Todoist.
6. **Nothing existing breaks**: the planner's weekly run, its push
   script, the Todoist apps and the frame dashboard all keep working.

## Non-goals

- Replacing the weekly planning run. That stays where it is.
- Becoming the system of record for meal *state*. Todoist remains the
  referee for what is due when and what is done.
- Re-reading the CSA email. The app reasons from what the latest plan
  recorded about the box.
- Shipping household data or credentials in this repo.
- Meal planning for anyone outside the household; no multi-tenant model.

## Anti-goals

Things that would make this a failure even if it technically worked:

- **A silent write.** Any change to shared Todoist projects that the
  person did not see and approve first. The other adult is using the same
  projects; one surprise edit ends trust in the app.
- **A plausible-but-wrong repair.** Shuffling a night without noticing
  that a later night depended on it, leaving a recipe pointing at food
  that was never cooked. Worse than no repair button.
- **A list that stalls in a store.** If check-off waits on the network,
  the app gets abandoned mid-aisle.
- **A second planner that drifts.** Two sets of rules disagreeing about
  what a valid week is, or a repaired week that the weekly run never
  learns about.
- **A rules engine making food judgments.** Substitutions that ignore
  targets, exclusions or allergen pacing.

## Constraints

- **Two data shapes, two owners.** The plan is already structured JSON,
  one file per ISO week, holding meals by day, per-day totals, a prep
  plan, a merged grocery list with a store per item, and what the CSA box
  contained. Todoist holds the *state* of those same meals and items.
  The app needs both and must not confuse them.
- **The recipe text format is a contract.** Each meal task's description
  carries, in order: a title line, a cuisine and nutrition line, timing,
  a `Makes:` or `Uses leftovers from:` line where the meal is part of a
  chain, a prose summary, an `INGREDIENTS` block of
  `• name — quantity` lines (em dash), a numbered `STEPS` block, and
  per-eater variant paragraphs introduced by an upper-case keyword and a
  colon. Some steps carry their own per-eater note as a sentence prefixed
  the same way. Nothing enforces any of this today; it must be pinned in
  the planner's spec, because the app parses it.
- **Todoist holds no provenance.** Grocery tasks are bare content strings
  with an optional store section and label. Which meal and day an item is
  for, and whether it is perishable, do not exist and have to be created.
- **Meals are chained.** Some nights cook double for a later night, and
  some nights are remixes of an earlier cook. A repair must follow those
  edges. The chain is currently stated only in description prose, which
  is a second reason to pin the format.
- **The weekly run reads its own history.** It uses the three most recent
  plan files to avoid repeating dinners, and on a mid-week replan it keeps
  already-eaten days as they were. Anything that changes the week must
  therefore reach the plan files too, not just Todoist.
- **The planner's rule files live on a Mac** that is often asleep. The
  phone cannot reach them.
- **The planner's own norm is preview-then-apply.** Its push script
  previews by default and writes only with an explicit flag. The app must
  not be looser than the thing it extends.
- **Existing stack:** `dashboard/` is a Vite app deployed to Cloudflare
  Workers as a static asset deployment with no server script today, plain
  ES modules and hand-rolled views. The companion should not drag in a
  different toolchain without reason.
- **Two humans, one shared dataset**, edited concurrently from the app,
  the Todoist apps and the planner.
- **iOS Safari is the platform floor** (see Platform).

## Approaches

Three were considered.

### 1. The Mac stays the brain; the phone is a remote control

The app reads and writes Todoist for everything mechanical. A repair
request is filed somewhere the Mac polls; the Mac runs the existing
planner, validator and push script when it next wakes.

*For:* cheapest by far. The planner, validator, history and approval flow
are reused untouched. One set of rules. No credential leaves the Mac.

*Against:* fails the core use case. The need arises at dinner time; a
repair that lands whenever the Mac next wakes is not a repair. Wake-on-LAN
and a polling agent narrow the gap without closing it.

### 2. A cloud brain in the Worker — **chosen**

The Worker that already serves the dashboard gains a small API. It holds
a snapshot of the planner's spec, config and recent plans, published by
the weekly run. To repair a week it calls the Claude API with that
snapshot plus the recipe library and the current week, runs the spec's
machine-checkable rules over the result, and returns a preview. On
approval the device writes to Todoist and the revised plan goes back to
the Worker for the Mac to collect.

*For:* works at dinner time, works for both people, works with the Mac
shut. Phone-first. Fits the existing stack. The same API could later give
the frame dashboard real data instead of mock.

*Against:* two planners now exist and could drift. Mitigated by making
the snapshot a published copy of the private repo's files rather than a
second source — the weekly run publishes it as its last step, so the
cloud is always downstream. Costs a few cents per repair.

### 3. Phone-only, rules written into the app

Encode chain-healing as deterministic logic on-device.

*For:* instant, offline, free.

*Against:* rejected as the brain. The judgment is real — targets,
exclusions, allergen pacing, no-repeat windows, leftover arithmetic — and
a rules engine will produce one bad substitution and lose the user. It is
also the worst drift case: the spec reimplemented in a second language
with nothing keeping the two honest.

**Chosen: 2, with 3's mechanical layer kept on-device** so the common
cases are instant and only genuine replanning goes to the cloud.

## Decided design

### Structure versus state

This is the spine of the client, and the two sources must not be mixed up.

- **Structure** comes from the week's plan JSON: which meal is on which
  day, the chain edges between meals, per-item provenance and
  perishability, per-day totals, the prep plan, what the CSA box held.
  The Worker serves the current week's plan to the device over an
  authenticated read endpoint; the device caches it. This is what makes
  chain detection work with no signal.
- **State** comes from Todoist and Todoist alone: what is checked off,
  what is due when, what was added by hand. Todoist is authoritative here
  and its state wins on refresh.
- **Recipe bodies** come from the Todoist task descriptions, parsed
  against the format contract, because that is where the planner already
  puts them and where the Todoist apps and the frame read them from.

The device therefore holds a cached plan plus a cached Todoist view plus a
queue of pending writes.

### Division of labour

**On-device, instant, no network required:**

- Render a recipe (both reading and cooking modes).
- Check off, uncheck, add and amend grocery items, queued locally.
- Move a meal to another day; mark a night as eaten out.
- Detect from the cached plan that a change breaks a chain, and say so.
- Compute the grocery delta for a substitution already chosen.

**In the Worker, on request:**

- Repair the week: produce a replacement for the affected nights that
  satisfies the planner's rules, plus the grocery delta.
- Validate a proposed week against the spec's machine-checkable rules.
- Serve the current plan to the device; accept a revised plan after a
  repair.

**On the Mac, unchanged in spirit, extended in four places:**

- The weekly planning run, its validator and its push script.
- New: pin the recipe format in the spec.
- New: emit chain edges as structured fields rather than prose only.
- New: emit per-item perishability and needed-day/meal, and have the push
  script carry provenance onto the Todoist task.
- New: publish the snapshot as the run's final step, and collect any
  app-revised plan as its first step.

### Writes are always previewed

No write to a shared project happens without the person seeing it first.
For a single check-off the preview is the optimistic UI itself. For
anything the Worker proposes — a repair, a batch of grocery changes — the
app shows what will change and writes only on approval. Discard leaves
everything untouched.

A repair preview shows: each affected day before and after, the reason
those nights changed, the grocery delta including anything already bought
that is no longer needed, and which rules were checked. The preview states
plainly which rules were machine-verified and which are the model's
judgment; it must not imply the latter were checked.

### Repair scope and failure behaviour

- A repair touches **the broken night and the nights that depend on it**,
  and nothing else. It does not reshuffle an untouched week.
- **Days already eaten are frozen**, matching the weekly run's own rule.
- A repair **may propose a dish outside the recipe library**, which is
  consistent with the weekly run, where the library supplies at least one
  dish rather than all of them. Library picks are preferred and shown as
  such.
- The grocery delta distinguishes *buy this now*, *no longer needed but
  already bought*, and *moved to a later week*.
- If validation rejects the proposal, the Worker retries **once**. If it
  fails again the app shows the failures and falls back to the manual
  path — move a night, mark it out, or pick a library dish by hand — all
  of which work on-device.

### What a repair writes back

An approved repair does two writes, in this order:

1. Todoist, from the device, as the signed-in person.
2. A revised plan JSON, to the Worker.

The weekly run collects the revised plan before it plans, so the
no-repeat window and the already-eaten rule stay correct. Without the
second write every app repair would quietly corrupt the planner's history
input. If the second write fails, the app says so and the Todoist change
stands; the plan is reconciled on the next successful sync.

### The recipe format contract

Pinned in the planner's spec and parsed by the app. The app parses
defensively: a description that does not match falls back to showing the
raw text rather than a broken cooking view, and reports the mismatch.

Step mode surfaces a per-eater note for a step when the step carries one
as a prefixed sentence, and otherwise falls back to the recipe-level
variant paragraph. Pinning may tighten the format but must stay readable
against descriptions already sitting in Todoist from earlier weeks.

Chain relationships become explicit structured fields in the plan, so
neither the app nor a repair has to infer them from wording.

### Grocery provenance

Stored **in the Todoist task description**, so the grocery list in the
Todoist apps looks exactly as it does today and the detail is there when
an item is opened. The app and the frame both read it from there.

Two sources, in order:

1. **Authoritative:** the plan records, per grocery item, which meals and
   days need it and whether it is perishable; the push script carries that
   onto the task. This covers everything the planner generates.
2. **Fallback:** for items added by hand, or written before this existed,
   the app matches the item against the week's ingredient lines to guess
   provenance, and classifies perishability by keyword.

Provenance is advisory. An item with none is shown without a tag and
treated as buy-now, which is correct for pantry and household goods.

### Grocery list behaviour

- Two sections: **buy now**, and **buy closer to the day**. Perishables
  not needed for several days fall into the second.
- Within buy-now, grouped by aisle-ish category; a store filter narrows
  to one store.
- Fresh items carry the day and the meal. Pantry and household items
  carry nothing.
- Check-off is optimistic and queued. Pending state is visible.
- Adding an item is one tap from the list.

### Cooking behaviour

Opening a meal lands on the **reading view**: the whole recipe,
scrollable — nutrition, ingredients that can be ticked off as they are
gathered, every step, and the per-eater variants. From there, **start
cooking** enters **step mode**: one step at a time, large type, legible at
arm's length, with that step's ingredients and any per-eater note for that
step, and movement forward and back. Either mode reaches the other
without losing place.

### Information architecture

Four places, one tab bar:

- **Week** — the seven days, each with its meal, chain edges drawn
  between dependent nights, and an entry point to repair.
- **Meal** — reading view, with step mode as a mode within it.
- **Shop** — the grocery list.
- **Repair** — reached from Week or from a chain warning; shows the
  preview and nothing else.

Mockups for all four were agreed in the design conversation. They settle
layout, hierarchy and the light/dark split between reading and cooking;
spacing, motion and dark mode elsewhere are the builder's.

### Credentials and endpoint protection

- **The Worker holds no Todoist credential.** A repair request carries the
  current week and the recipe library up from the device, and the device
  performs the Todoist writes itself after approval, as the signed-in
  person. This keeps attribution correct and keeps the blast radius on the
  device.
- Each person's Todoist credential lives on their own device.
- The repair, plan-read and plan-write endpoints are authenticated by a
  household secret established at app setup. They are not public: a repair
  spends API budget and the plan is household data.
- The frame dashboard's existing configuration token is **not** reused.
  The companion gets its own.

### Snapshot publication and versioning

The weekly run's last step publishes the spec, the config and the recent
plans to the Worker over an authenticated endpoint. The Worker stores the
latest snapshot and serves it only to its own replanning path. The private
repo stays the single source; the snapshot is replaced wholesale each
week.

The snapshot carries the spec's version. If the Worker or the app sees a
version it does not know, it refuses to repair and says why, rather than
reasoning against rules it may have misread.

Validation reuses the planner's existing validator where it can be run
beside the Worker; otherwise the machine-checkable rules are ported. Which
of the two is the builder's call, but a proposed week is always checked
before it is shown, and the preview only claims what was actually checked.

### Platform

**iPhone, both people.** That makes iOS Safari the floor and shapes the
offline design:

- The queue and cache must survive storage eviction after periods of
  disuse, and must rebuild gracefully from Todoist when they don't.
- Sync happens on foreground and on explicit action, not via background
  sync, which is unavailable.
- Install is Add to Home Screen, so onboarding has to walk through it
  rather than rely on an install prompt.

Nothing here prevents Android working; iOS is simply the stricter target.

### Development and testing

Writes are built against the live household data **read-only until
explicitly approved**. Concretely:

- Read paths are developed and verified against the real projects.
- Every write path is behind a guard that is off by default, so no code
  path can write to a shared project before the owner turns it on for a
  specific test.
- Write paths are exercised only after that explicit go-ahead, starting
  with the least destructive (adding an item), and never with a repair.
- The parser is tested against captured real descriptions held outside
  this repo.

This is the owner's chosen trade-off: fastest start, and the risk
concentrated at the moment writes are first enabled. The guard exists so
that moment is deliberate.

## Left to the builder

- Which Todoist API surface to use for reads and writes, and how to batch
  them within rate limits.
- How each person's credential is entered, stored on the device, and
  revoked.
- The exact encoding of provenance within the task description, and the
  parser for it.
- The local cache and queue implementation, and how a stale queued write
  is presented.
- The snapshot and plan endpoints' storage choice.
- Whether to run the existing validator beside the Worker or port its
  machine-checkable rules.
- PWA shell details: installability, icons, offline asset strategy. Keep
  the existing Vite + Workers toolchain and the repo's plain-module style
  unless there is a concrete reason not to.
- Spacing, motion and dark mode beyond what the mockups settle.

## Risks

| Risk | Mitigation |
|---|---|
| Recipe description drifts from the contract | Pin it in the spec; app degrades to raw text and reports the mismatch |
| The two planners disagree about a valid week | Snapshot is downstream of the private repo, published by the weekly run; the cloud never authors rules |
| App repairs corrupt the planner's history input | An approved repair writes a revised plan back; the weekly run collects it before planning |
| A repair writes something unwanted | Nothing writes without explicit approval of a shown preview |
| First enabling of write paths hits live shared data | Writes behind a default-off guard; enabled deliberately, least destructive first |
| Shared-project edit collisions | Todoist state wins; queued writes that no longer apply are surfaced, not forced |
| iOS evicts the cache or queue | Queue survives eviction or rebuilds from Todoist; sync on foreground, never background |
| Preview overclaims what was verified | Preview separates machine-checked rules from model judgment |
| Replan cost or latency | Only genuine replanning goes to the cloud; mechanical edits stay local |
| Unknown spec version reaches the cloud | Worker refuses to repair and says why |
| No CSA email access from the cloud | Reason from what the latest plan recorded about the box |

---

## Amendments made during execution

**Step mode shows an eater note only when the step itself carries one.** The
"recipe format contract" section above says step mode "falls back to the
recipe-level variant paragraph" when a step carries none. That was wrong and
the implementation deliberately does the opposite.

Rendering every live dinner showed the note block appearing on *every* step of
*every* recipe, because the recipe-level variant is the same text on all of
them. A block that appears on every screen becomes wallpaper, and the notes
that matter are the step-specific ones — "set a smaller serving aside now,
before the sauce" is time-critical and cannot be undone once the sauce is in.
Repetition is how that gets missed. No information is lost: the recipe-level
variants render in the reading view, one tap away.

**`queue.add` and `queue.remove` return a boolean**, not `void`. A refused
storage write must be visible: the queue is the only record a check-off
exists, so a silent refusal loses the owner's work in exactly the situation
the offline design protects.

**The Todoist API is `api/v1`, not REST v2.** See the plan's Amendment: v2
returns 410 Gone. List endpoints return `{results, next_cursor}`, `due.date`
is a date-only string *or* a floating datetime, and `checked` is the
completion flag.
