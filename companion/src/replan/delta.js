// Answers "what does this repair mean for the shopping?" as three buckets, each keyed by Todoist
// task id: still needed (a meal that is still cooked this week), bought but now stranded, and not
// yet bought so it can wait for a later week. The delta is scoped to what the repair changes:
// an item tied to no meal the repair touches belongs in no bucket, because nothing about it
// changed and the preview must not imply otherwise. Never throws.
import { provenanceFor } from '../grocery/provenance.js';

const EMPTY = () => ({ stillNeeded: [], strandedBought: [], movedLater: [] });
const list = (v) => (Array.isArray(v) ? v : []);

export function deltaFor({ repair, tasks, meals, queue } = {}) {
  const out = EMPTY();
  try {
    const moved = new Set(list(repair && repair.moves).map((m) => m && m.mealId));
    const held = new Set(list(repair && repair.holds).map((h) => h && h.mealId));
    const bought = (id) => !!queue && typeof queue.has === 'function' && queue.has(id) === true;
    const seen = new Set();

    for (const task of list(tasks)) {
      if (!task || typeof task !== 'object' || task.id == null || seen.has(task.id)) continue;
      seen.add(task.id);
      const needs = provenanceFor(task, meals).needs;
      const viaMove = needs.find((n) => moved.has(n.mealId));
      const viaHold = needs.find((n) => held.has(n.mealId));
      const name = typeof task.content === 'string' ? task.content : '';
      const entry = (n) => ({ id: task.id, name, mealTitle: n.title });

      // A moved meal is still cooked this week, so whether the item is ticked is beside the point.
      if (viaMove) out.stillNeeded.push(entry(viaMove));
      // A held meal only strands or defers the item when nothing else wants it. If an untouched
      // meal still does, the shopper still buys it, and saying so answers "what changes?". The label names
      // that surviving meal, never the skipped one, or the line would contradict its own bucket.
      else if (viaHold) {
        if (needs.every((n) => held.has(n.mealId))) {
          (bought(task.id) ? out.strandedBought : out.movedLater).push(entry(viaHold));
        } else out.stillNeeded.push(entry(needs.find((n) => !held.has(n.mealId))));
      }
    }
    return out;
  } catch {
    return EMPTY();
  }
}
