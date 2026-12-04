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

// The only thing taken from the writer's module is the name of its refusal, so that "the guard is
// off" is spelled the same in both places. Still no HTTP of any kind known here.
import { DISABLED } from '../todoist/write.js';

// The Worker endpoint for the revised plan does not exist yet. That is the spec's own defined state,
// not a silent gap: the Todoist change stands and the app says the planner has not been told.
const noEndpoint = async () => ({ ok: false, reason: 'no-endpoint' });

// The second write happens after every Todoist write has landed, so a hung one hangs the whole run
// with the shared list already changed and nothing on screen to say so. It gets a deadline too.
// A race, not an abort: see the note in src/todoist/write.js.
export const PLAN_TIMEOUT_MS = 15000;
const DEADLINE = Symbol('deadline');
const withDeadline = async (promise, ms) => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(DEADLINE), ms); })]);
  } finally {
    clearTimeout(timer);
  }
};

const list = (v) => (Array.isArray(v) ? v : []);
const dated = (d) => d instanceof Date && !Number.isNaN(d.getTime());
// `date` is the date this write was for: the new date for a move, null for a hold. The second write
// is handed the applied entries, and a list of ids could not say what the week now is.
const outcome = (w) => ({ mealId: w.entry.mealId, title: w.entry.title, date: w.date });

// `unknown` is a fourth outcome, disjoint from the other three: a write that was sent and never
// answered for. It is not `applied` (it may not have landed) and not `failed` (it may have), and
// routing it through either would put a false claim on the outcome screen.
const result = (fields) => ({
  blocked: false, applied: [], failed: [], collisions: [], unknown: [], refused: false, planPublished: false, planReason: null, ...fields,
});

// `allowedIds` is the set of task ids this run may name -- the week's dinners, from the shell. Only
// the shell calls this in the app, and it always passes them (pinned in test/replan-route.test.js);
// omitting them skips the check, so a second caller must not forget them.
export async function applyRepair({ repair, writer, publishRevisedPlan = noEndpoint, planTimeoutMs = PLAN_TIMEOUT_MS, allowedIds } = {}) {
  // The last thing between a broken repair and a shared household list. Task 4 hides Approve when
  // `ok` is false, but that is a UI gate: the engine's `problems` exist because the engine can know
  // a repair is wrong, and writing one anyway is the worst outcome this feature can produce.
  if (!repair || typeof repair !== 'object' || repair.ok !== true) {
    return result({ refused: true, planReason: 'repair-not-ok' });
  }

  // Built before anything is written, so a repair carrying an entry that is not an object throws
  // here, with nothing sent. There is no mealId or title on such an entry to report night by night,
  // so the caller says only what it knows rather than naming undefined dishes.
  const writes = [
    ...list(repair.moves).map((m) => ({ entry: m, date: m.to, kind: 'move' })),
    ...list(repair.holds).map((h) => ({ entry: h, date: null, kind: 'hold' })),
  ];
  // Which ids this run may name at all. A Set of nothing is not the same as no list: `undefined`
  // means the caller stated no expectation, exactly as `expectedDate` does in write.js.
  const permittedIds = allowedIds === undefined || allowedIds === null ? null : new Set(allowedIds);

  const applied = [];
  const failed = [];
  const collisions = [];
  const unknown = [];
  let blocked = false;
  let attempted = 0;

  for (const w of writes) {
    // `from` is the date the preview showed, and the only thing that makes this write conditional:
    // write.js skips its collision check entirely when `expectedDate` is undefined, so an entry
    // without a usable `from` would overwrite whatever Todoist now holds. Refuse it here instead,
    // and fail closed on null too — a repair that means "expect no date" should say so loudly
    // rather than quietly write unguarded. `mealId` needs no check: write.js already rejects an
    // empty or non-string taskId before it issues any request.
    if (!dated(w.entry.from)) { failed.push({ ...outcome(w), reason: 'bad-entry' }); continue; }
    // The date this write would SET, which `from` says nothing about. write.js reads date === null
    // as "clear this task's date", so a move carrying `to: null` would take a dish's night away --
    // the one irreversible-ish operation here -- through a field nothing checked, and the outcome
    // screen would report it as a move applied. A move must name a day; a hold must name none. The
    // hold half cannot fire while this function builds the list above, and is kept as the guard on
    // whoever edits that line next.
    if (w.kind === 'move' ? !dated(w.date) : w.date !== null) { failed.push({ ...outcome(w), reason: 'bad-entry' }); continue; }
    // The id itself. The README promises that the only task ids this app is ever handed are this
    // week's dinners, so nothing in the grocery project is written to by any path; proposeRepair is
    // a seam, so that promise holds only if it is enforced rather than assumed.
    if (permittedIds && !permittedIds.has(w.entry.mealId)) { failed.push({ ...outcome(w), reason: 'bad-entry' }); continue; }
    attempted += 1;
    // `expectedDate` is that date, holds included: a night moved in Todoist since the preview
    // collides rather than being overwritten. Todoist state wins.
    let r;
    try {
      r = await writer.setDueDate({ taskId: w.entry.mealId, date: w.date, expectedDate: w.entry.from });
    } catch {
      // write.js never throws, but `writer` is a seam. Give this entry a verdict and carry on, so
      // the run still names everything that landed; stopping would leave the rest reported as
      // neither attempted nor failed.
      failed.push({ ...outcome(w), reason: 'threw' });
      continue;
    }
    if (r && r.ok === true) applied.push(outcome(w));
    else if (r && r.reason === 'collision') collisions.push(outcome(w));
    // Sent, no answer in time. Whether the date changed is genuinely unknown, and the only honest
    // report is that: see `unknown` above.
    else if (r && r.reason === 'timeout') unknown.push(outcome(w));
    else if (r && r.reason === DISABLED && attempted === 1) {
      // The capability guard is off, so write.js made no request at all. That is not a failure of
      // the repair and must not be reported as one. Stop rather than issuing writes that cannot
      // happen. Counted in writes actually issued, so an entry refused above does not consume this.
      blocked = true;
      break;
    } else failed.push({ ...outcome(w), reason: (r && r.reason) || 'rejected' });
  }

  // Nothing reached Todoist, so there is no change for the planner to record. Publishing one would
  // corrupt the planner's history input in the other direction: it would believe a repair happened
  // that did not.
  if (blocked) return result({ blocked, applied, failed, collisions, unknown, planReason: 'blocked' });
  // Nothing is KNOWN to have landed. An unknown write may well have, but recording it as a repair
  // that happened would corrupt the planner's history input on a guess, so the second write waits
  // for something certain and the screen says the planner was not told about the unknowns.
  if (applied.length === 0) return result({ applied, failed, collisions, unknown, planReason: 'nothing-applied' });

  // The second write reports what actually landed, not what was proposed. Publishing the proposal
  // after a partial run would record nights Todoist never accepted — the same corruption of the
  // planner's history input by another route. A partial run still publishes.
  let published;
  try {
    published = await withDeadline(publishRevisedPlan({ applied }), planTimeoutMs);
  } catch (err) {
    published = { ok: false, reason: err === DEADLINE ? 'timeout' : 'publish-failed' };
  }
  const ok = Boolean(published && published.ok === true);
  return result({
    applied,
    failed,
    collisions,
    unknown,
    planPublished: ok,
    planReason: ok ? null : ((published && published.reason) || 'publish-failed'),
  });
}
