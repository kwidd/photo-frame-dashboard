# App skips become planner revisions

**Date:** 2026-12-08
**Status:** step 1 in review; steps 2 to 4 not started

## Why

The planner already has a rule for a night that does not happen (its spec's "not cooking
tonight": shift forward), and a way to record it: a revision file of the week's plan, loaded
with a preview and a confirm code. The app's replan path, merged 2026-12-04, used a different
rule (only dinners linked by leftovers moved; anything they bumped lost its date), and nothing
it did ever reached the plan files. So the planner's next run reasoned from a week that did not
happen, and the two systems disagreed about what a skipped night means.

## Decision

The phone fixes tonight at once; the Mac makes it official later. Todoist is the only link,
because the phone cannot reach the planner's files and no Worker endpoint exists.

1. The app applies the planner's own rule to the dinner dates in Todoist, behind the existing
   preview, approval and write capability. Its one write verb (set or clear a due date) is
   unchanged.
2. On the Mac, a new `/meal-change sync` compares this week's Todoist dinners with the newest
   loaded version of the plan and writes the difference up as a normal revision: skipped night,
   groceries, carry-over, freeze or thaw jobs. It previews and loads like any revision. Since the
   dates already match, the load mostly completes groceries no longer needed and updates notes.
3. The weekly planning run refuses to plan a new week while an app change is unsynced.

Swaps ("use X instead of Y") stay with the planner on the Mac. A cloud repair remains possible
later behind the existing `proposeRepair` seam.

## Steps

1. **App (this repository).** `companion/src/replan/repair.js` follows the shift-forward rule:
   every dinner from the skipped night on keeps its order and moves to the next night that has a
   dinner; nights with none are nights out and are skipped over; the last that no longer fits
   loses its night. A new check refuses leftovers eaten more than 4 days after cooking (2 for
   seafood). A moved fresh cook of poultry, mince or fish two or more nights later carries a
   reminder to check whether it needs freezing. The outcome screen points at `/meal-change sync`.
2. **Planner (outside this repository).** `/meal-change sync`; the push script's revise path
   completes a dinner task the app left undated when the revision no longer schedules it; the
   weekly run's unsynced-change check.
3. **Supervised first run** with the owner watching: one hold, then a shift of two or more
   nights, then a sync and its preview.
4. **One ordinary weekly run** that picks up the synced revision.

## Defaults taken

- Any night from today to Sunday can be skipped, with that night as the revision's `from`.
- The freezing reminder says "check", because the app cannot know when anything was bought.
- The Mac syncs when asked, and as a check before the weekly run; no daily background check.
