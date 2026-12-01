# Meal Companion — design

**Date:** 2026-12-01
**Status:** approved design, not yet planned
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
- Becoming the system of record. Todoist remains the referee.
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
  what a valid week is.
- **A rules engine making food judgments.** Substitutions that ignore
  targets, exclusions or allergen pacing.

## Constraints

- **The recipe text format is a contract.** Each meal task's description
  carries, in order: a title line, a cuisine/nutrition line, timing, a
  prose summary, an `INGREDIENTS` block of `• name — quantity` lines, a
  numbered `STEPS` block, and per-eater variant paragraphs. Nothing
  enforces this today. It must be pinned in the planner's spec, because
  the app parses it.
- **Todoist holds no structure the app might want.** Grocery tasks are
  bare content strings with an optional store section/label. Provenance
  (which meal, which day, perishable or not) does not exist and has to
  be created.
- **Meals are chained.** Some nights cook double for a later night, and
  some nights are remixes of an earlier cook. A repair must follow those
  edges. The chain is currently only stated in prose inside the
  description (`Makes: … for <day>'s <dish>`, `Uses leftovers from: …`),
  which is a second reason to pin the format.
- **The planner's rule files live on a Mac** that is often asleep, in a
  private repo. The phone cannot reach them.
- **The planner's own norm is preview-then-apply.** Its push script
  previews by default and writes only with an explicit flag. The app
  must not be looser than the thing it extends.
- **Existing stack:** `dashboard/` is a Vite app deployed to Cloudflare
  Workers, plain ES modules and hand-rolled views, no framework. The
  companion should not drag in a different toolchain without reason.
- **Two humans, one shared dataset**, edited concurrently from the app,
  the Todoist apps and the planner.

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
approval it writes to Todoist.

*For:* works at dinner time, works for both people, works with the Mac
shut. Phone-first. Fits the existing stack. The same API could later give
the frame dashboard real data instead of mock.

*Against:* two planners now exist and could drift. Mitigated by making
the snapshot a published copy of the private repo's files rather than a
second source — the weekly run publishes it as its last step, so the
cloud is always downstream. Secrets move into Worker secrets. Costs a few
cents per repair.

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

### Division of labour

**On-device, instant, no network required:**

- Render a recipe (both reading and cooking modes).
- Check off, uncheck, add and amend grocery items, queued locally and
  synced when there is signal.
- Move a meal to another day; mark a night as eaten out.
- Detect that a change breaks a chain, and say so.
- Compute the grocery delta for a substitution the person has already
  chosen.

**In the Worker, on request:**

- Repair the week: produce a replacement for the affected nights that
  satisfies the planner's rules, plus the grocery delta.
- Validate a proposed week against the spec's machine-checkable rules.

**On the Mac, unchanged:**

- The weekly planning run, its validator and its push script.
- Publishing the snapshot, as a new final step of that run.

### Source of truth and sync

Todoist is authoritative. The app holds a local cache for rendering and
offline use, and a queue of pending writes. Conflicts are not merged by
the app: Todoist's state wins on refresh, and a queued write that no
longer applies is surfaced to the person rather than forced.

Each person authenticates as themselves, so a check-off is attributed to
whoever did it and lands in the shared projects the way a Todoist app's
would.

### Writes are always previewed

No write to a shared project happens without the person seeing it first.
For a single check-off the preview is the optimistic UI itself. For
anything the Worker proposes — a repair, a batch of grocery changes — the
app shows what will change and writes only on approval. Discard leaves
everything untouched.

A repair preview shows, at minimum: each affected day before and after,
the reason the affected nights changed, the grocery delta, and which spec
rules were checked.

### The recipe format contract

Pinned in the planner's spec and parsed by the app. The app parses
defensively: a description that does not match falls back to showing the
raw text rather than a broken cooking view, and reports the mismatch.

Chain relationships become explicit structured fields in the plan rather
than prose only, so neither the app nor a repair has to infer them from
wording.

### Grocery provenance

Two sources, in order:

1. **Authoritative:** the plan records, per grocery item, which meals and
   days need it and whether it is perishable. The push script carries
   that onto the Todoist task. This covers everything the planner
   generates.
2. **Fallback:** for items added by hand, or written before this existed,
   the app matches the item against the week's ingredient lines to guess
   provenance, and classifies perishability by keyword.

Provenance is advisory. An item with none is simply shown without a tag
and treated as buy-now, which is the correct default for pantry and
household goods.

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

Opening a meal lands on the **reading view**: the whole recipe, scrollable
— nutrition, ingredients that can be ticked off as they are gathered,
every step, and the per-eater variants. From there, **start cooking**
enters **step mode**: one step at a time, large type, legible at arm's
length, with that step's ingredients and any per-eater note for that
step, and movement forward and back. Either mode can be reached from the
other without losing place.

### Snapshot publication

The weekly run's last step publishes the spec, the config and the recent
plans to the Worker over an authenticated endpoint. The Worker stores the
latest snapshot and serves it to nothing but its own replanning path. The
private repo stays the single source; the snapshot is a copy that is
replaced wholesale each week.

## Left to the builder

- Which Todoist API surface to use for reads and writes, and how to batch
  them within rate limits.
- Where each person's credential lives on the device, and how it is
  entered and revoked.
- Whether provenance rides on the Todoist task as structured text, a
  label, or metadata held alongside; and the exact encoding.
- The local cache and queue implementation, and how a stale queued write
  is presented.
- The snapshot endpoint's authentication and storage choice.
- Whether to port the spec's machine-checkable rules to the Worker's
  language or run them another way; either is acceptable so long as a
  proposed week is checked before it is shown.
- PWA shell details: installability, icons, offline asset strategy. Keep
  the existing Vite + Workers toolchain and the repo's plain-module style
  unless there is a concrete reason not to.
- Visual design is settled in the accompanying mockups; spacing, motion
  and dark mode are the builder's.

## Risks

| Risk | Mitigation |
|---|---|
| Recipe description drifts from the contract | Pin it in the spec; app degrades to raw text and reports the mismatch |
| The two planners disagree about a valid week | Snapshot is downstream of the private repo, published by the weekly run; the cloud never authors rules |
| A repair writes something unwanted | Nothing writes without an explicit approval of a shown preview |
| Shared-project edit collisions | Todoist state wins; queued writes that no longer apply are surfaced, not forced |
| Replan cost or latency | Only genuine replanning goes to the cloud; mechanical edits stay local |
| No CSA email access from the cloud | Reason from what the latest plan recorded about the box |
