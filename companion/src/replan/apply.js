// Carries out a repair the person has approved, and reports truthfully what happened. Nothing here
// knows about Todoist's HTTP: the one write verb lives in src/todoist/write.js and arrives as
// `writer`. Nothing is retried, and nothing is written that the repair did not propose.
//
// The spec's order is two writes: every Todoist reschedule first, then the revised plan to the
// Worker. Within the reschedules, moves go before holds. Todoist does not mind two dinners on one
// night, so this is not a correctness constraint — it is about what a half-finished run leaves
// behind. A move keeps the dish findable with a date; a hold takes its date away. Least destructive
// first, so an interrupted run leaves dishes dated.
//
// `out` gets no write of its own. The changed night's dish is always in `moves` or in `holds`
// already (held when nothing depends on it, or when its slide would land past the last day of the
// week), and `out` is only the statement that the night is now empty.

// The Worker endpoint for the revised plan does not exist yet. That is the spec's own defined state,
// not a silent gap: the Todoist change stands and the app says the planner has not been told.
const noEndpoint = async () => ({ ok: false, reason: 'no-endpoint' });

const list = (v) => (Array.isArray(v) ? v : []);
const named = ({ mealId, title }) => ({ mealId, title });

const result = (fields) => ({
  blocked: false, applied: [], failed: [], collisions: [], refused: false, planPublished: false, planReason: null, ...fields,
});

export async function applyRepair({ repair, writer, publishRevisedPlan = noEndpoint } = {}) {
  // The last thing between a broken repair and a shared household list. Task 4 hides Approve when
  // `ok` is false, but that is a UI gate: the engine's `problems` exist because the engine can know
  // a repair is wrong, and writing one anyway is the worst outcome this feature can produce.
  if (!repair || typeof repair !== 'object' || repair.ok !== true) {
    return result({ refused: true, planReason: 'repair-not-ok' });
  }

  const writes = [
    ...list(repair.moves).map((m) => ({ entry: m, date: m.to })),
    ...list(repair.holds).map((h) => ({ entry: h, date: null })),
  ];

  const applied = [];
  const failed = [];
  const collisions = [];
  let blocked = false;

  for (const [i, w] of writes.entries()) {
    // `expectedDate` is the date the preview showed, holds included: a night moved in Todoist since
    // then collides rather than being overwritten. Todoist state wins.
    const r = await writer.setDueDate({ taskId: w.entry.mealId, date: w.date, expectedDate: w.entry.from });
    if (r && r.ok === true) applied.push(named(w.entry));
    else if (r && r.reason === 'collision') collisions.push(named(w.entry));
    else if (r && r.reason === 'disabled' && i === 0) {
      // The capability guard is off, so nothing was attempted. That is not a failure of the repair
      // and must not be reported as one. Stop here rather than issuing writes that cannot happen.
      blocked = true;
      break;
    } else failed.push({ ...named(w.entry), reason: (r && r.reason) || 'rejected' });
  }

  // Nothing reached Todoist, so there is no change for the planner to record. Publishing one would
  // corrupt the planner's history input in the other direction: it would believe a repair happened
  // that did not.
  if (blocked) return result({ blocked, applied, failed, collisions, planReason: 'blocked' });
  if (applied.length === 0) return result({ applied, failed, collisions, planReason: 'nothing-applied' });

  // The second write reports what actually landed, not what was proposed. Publishing the proposal
  // after a partial run would record nights Todoist never accepted — the same corruption of the
  // planner's history input by another route. A partial run still publishes.
  let published;
  try {
    published = await publishRevisedPlan({ applied });
  } catch {
    published = { ok: false, reason: 'publish-failed' };
  }
  const ok = Boolean(published && published.ok === true);
  return result({
    applied,
    failed,
    collisions,
    planPublished: ok,
    planReason: ok ? null : ((published && published.reason) || 'publish-failed'),
  });
}
