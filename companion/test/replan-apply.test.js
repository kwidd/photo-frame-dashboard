import { describe, expect, test } from 'vitest';
import { applyRepair } from '../src/replan/apply.js';

// Shared fixture calendar: today is Tuesday 2026-12-01, so the week runs Mon 2026-11-30 .. Sun 2026-12-06.
const D = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayKey = (d) => (d instanceof Date
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  : String(d));

// Two nights slide and a third loses its date: the shape that makes move-before-hold observable.
const R = {
  ok: true,
  out: { date: D('2026-12-01'), wasTitle: 'Harbour Bean Tray' },
  moves: [
    { mealId: 'tue', title: 'Harbour Bean Tray', from: D('2026-12-01'), to: D('2026-12-02') },
    { mealId: 'wed', title: 'Flatbread Night', from: D('2026-12-02'), to: D('2026-12-03') },
  ],
  holds: [{ mealId: 'thu', title: 'Thursday Bean Pie', from: D('2026-12-03'), reason: 'It would land after the last day of the week.' }],
  checks: [{ label: 'No night has two dinners', passed: true }],
  problems: [],
};

// Stands in for the one write verb, with Todoist's rule as write.js implements it: the write lands
// only if the task's due date is still the one the caller said it expected.
const fakeTodoist = (seed) => {
  const dates = new Map(Object.entries(seed).map(([id, iso]) => [id, iso === null ? null : D(iso)]));
  return {
    dates,
    setDueDate: async ({ taskId, date, expectedDate }) => {
      const current = dates.has(taskId) ? dates.get(taskId) : null;
      if (dayKey(current) !== dayKey(expectedDate ?? null)) return { ok: false, reason: 'collision' };
      dates.set(taskId, date);
      return { ok: true };
    },
  };
};

const alwaysOk = () => ({ setDueDate: async () => ({ ok: true }) });

describe('applying an approved repair', () => {
  test('moves are sent before holds, so a half-finished run leaves dishes dated', async () => {
    const order = [];
    await applyRepair({
      repair: R,
      writer: { setDueDate: async ({ taskId, date }) => { order.push([taskId, date === null ? 'clear' : 'set']); return { ok: true }; } },
    });
    expect(order).toEqual([['tue', 'set'], ['wed', 'set'], ['thu', 'clear']]);
  });

  test('every write names the date the preview saw, holds included', async () => {
    const seen = [];
    await applyRepair({ repair: R, writer: { setDueDate: async (arg) => { seen.push(arg); return { ok: true }; } } });
    expect(seen.map((s) => dayKey(s.expectedDate))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(seen.map((s) => dayKey(s.date))).toEqual(['2026-12-02', '2026-12-03', 'null']);
  });

  test('a night already moved in Todoist collides instead of being overwritten', async () => {
    // Someone shifted the Wednesday dinner to Saturday after the preview was drawn.
    const todoist = fakeTodoist({ tue: '2026-12-01', wed: '2026-12-05', thu: '2026-12-03' });
    const r = await applyRepair({ repair: R, writer: todoist });
    expect(r.collisions.map((c) => c.mealId)).toEqual(['wed']);
    expect(r.applied.map((a) => a.mealId)).toEqual(['tue', 'thu']);
    expect(dayKey(todoist.dates.get('wed'))).toBe('2026-12-05'); // untouched
    expect(dayKey(todoist.dates.get('tue'))).toBe('2026-12-02');
    expect(todoist.dates.get('thu')).toBeNull();
  });

  // write.js skips its collision check entirely when `expectedDate` is undefined, so an entry
  // without a usable `from` would overwrite whatever Todoist now holds. The in-process engine always
  // sets `from`, but `proposeRepair` is a seam a Worker-supplied repair drops into.
  test('an entry with no usable date to expect is refused here, before any request', async () => {
    for (const from of [undefined, null, new Date(NaN), '2026-12-01', 0]) {
      const seen = [];
      const r = await applyRepair({
        repair: { ...R, moves: [{ mealId: 'tue', title: 'Harbour Bean Tray', from, to: D('2026-12-02') }], holds: [] },
        writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
      });
      expect(seen, String(from)).toEqual([]);
      expect(r.failed.map((f) => f.reason), String(from)).toEqual(['bad-entry']);
      expect(r.applied, String(from)).toEqual([]);
    }
  });

  test('a held entry with no usable date to expect is refused the same way', async () => {
    const seen = [];
    const r = await applyRepair({
      repair: { ...R, moves: [], holds: [{ mealId: 'thu', title: 'Thursday Bean Pie', reason: 'x' }] },
      writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
    });
    expect(seen).toEqual([]);
    expect(r.failed).toEqual([{ mealId: 'thu', title: 'Thursday Bean Pie', date: null, reason: 'bad-entry' }]);
  });

  // write.js treats date === null as "clear this task's date", which is the one operation in this
  // feature that takes a dish's night away. A move carrying `to: null` would therefore empty a
  // night through the field nothing validated, and the outcome screen would report it as "Changed
  // in Todoist" -- a date cleared, reported as a move applied. The in-process engine cannot produce
  // one, but proposeRepair is the seam a Worker-supplied repair arrives through, over the network,
  // which is the whole reason this validation exists.
  test('a move with no date to move to is refused here, before any request', async () => {
    for (const to of [null, undefined, new Date(NaN), '2026-12-02', 0]) {
      const seen = [];
      const r = await applyRepair({
        repair: { ...R, moves: [{ mealId: 'tue', title: 'Harbour Bean Tray', from: D('2026-12-01'), to }], holds: [] },
        writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
      });
      expect(seen, String(to)).toEqual([]);
      expect(r.failed.map((f) => f.reason), String(to)).toEqual(['bad-entry']);
      expect(r.applied, String(to)).toEqual([]);
    }
  });

  // README: "the only task ids it is ever handed are this week's dinners, so nothing in the
  // `Grocery List` project is written to by any path." That was an assertion about today's engine,
  // not an enforced invariant: nothing checked the id a repair named.
  describe('the ids a repair is allowed to name', () => {
    test('an id that is not one of this week’s dinners is refused, with no request', async () => {
      const seen = [];
      const r = await applyRepair({
        repair: { ...R, moves: [{ mealId: 'gMilk', title: 'Milk', from: D('2026-12-01'), to: D('2026-12-02') }], holds: [] },
        writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
        allowedIds: ['tue', 'wed', 'thu'],
      });
      expect(seen).toEqual([]);
      expect(r.failed.map((f) => [f.mealId, f.reason])).toEqual([['gMilk', 'bad-entry']]);
    });

    test('a held id outside the list is refused too, so no date is cleared', async () => {
      const seen = [];
      const r = await applyRepair({
        repair: { ...R, moves: [], holds: [{ mealId: 'gMilk', title: 'Milk', from: D('2026-12-03'), reason: 'x' }] },
        writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
        allowedIds: ['tue', 'wed', 'thu'],
      });
      expect(seen).toEqual([]);
      expect(r.failed.map((f) => f.reason)).toEqual(['bad-entry']);
    });

    test('the ids that are on the list are written as before', async () => {
      const seen = [];
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async (a) => { seen.push(a.taskId); return { ok: true }; } },
        allowedIds: new Set(['tue', 'wed', 'thu']),
      });
      expect(seen).toEqual(['tue', 'wed', 'thu']);
      expect(r.applied.length).toBe(3);
    });

    test('one refused id does not stop the entries around it', async () => {
      const seen = [];
      const r = await applyRepair({
        repair: { ...R, moves: [R.moves[0], { ...R.moves[1], mealId: 'gMilk' }] },
        writer: { setDueDate: async (a) => { seen.push(a.taskId); return { ok: true }; } },
        allowedIds: ['tue', 'thu'],
      });
      expect(seen).toEqual(['tue', 'thu']);
      expect(r.failed.map((f) => [f.mealId, f.reason])).toEqual([['gMilk', 'bad-entry']]);
    });
  });

  test('one bad entry does not stop the entries around it', async () => {
    const seen = [];
    const r = await applyRepair({
      repair: { ...R, moves: [R.moves[0], { ...R.moves[1], from: undefined }] },
      writer: { setDueDate: async (a) => { seen.push(a); return { ok: true }; } },
    });
    expect(seen.map((s) => s.taskId)).toEqual(['tue', 'thu']);
    expect(r.applied.map((a) => a.mealId)).toEqual(['tue', 'thu']);
    expect(r.failed.map((f) => [f.mealId, f.reason])).toEqual([['wed', 'bad-entry']]);
  });

  test('a writer that throws gives that entry a verdict and the run carries on', async () => {
    let n = 0;
    const r = await applyRepair({
      repair: R,
      writer: { setDueDate: async () => { if (++n === 2) throw new Error('boom'); return { ok: true }; } },
    });
    expect(n).toBe(3); // the third entry was still attempted
    expect(r.applied.map((a) => a.mealId)).toEqual(['tue', 'thu']);
    expect(r.failed.map((f) => [f.mealId, f.reason])).toEqual([['wed', 'threw']]);
  });

  test('the guard being off on the first write actually issued is still blocked', async () => {
    // The Tuesday move is refused locally, so the Wednesday hold is the first write attempted.
    let n = 0;
    const r = await applyRepair({
      repair: { ...R, moves: [{ ...R.moves[0], from: null }], holds: [R.moves[1]] },
      writer: { setDueDate: async () => { n++; return { ok: false, reason: 'disabled' }; } },
    });
    expect(n).toBe(1);
    expect(r.blocked).toBe(true);
    expect(r.failed.map((f) => f.reason)).toEqual(['bad-entry']);
    expect(r.planReason).toBe('blocked');
  });

  test('every outcome entry carries the date that write was for', async () => {
    let n = 0;
    const r = await applyRepair({
      repair: R,
      writer: { setDueDate: async () => { n += 1; if (n === 2) return { ok: false, reason: 'collision' }; if (n === 3) return { ok: false, reason: 'rejected' }; return { ok: true }; } },
    });
    expect(r.applied).toEqual([{ mealId: 'tue', title: 'Harbour Bean Tray', date: D('2026-12-02') }]);
    expect(r.collisions).toEqual([{ mealId: 'wed', title: 'Flatbread Night', date: D('2026-12-03') }]);
    expect(r.failed).toEqual([{ mealId: 'thu', title: 'Thursday Bean Pie', date: null, reason: 'rejected' }]);
  });

  test('a partial failure names what landed and what did not, and retries nothing', async () => {
    let n = 0;
    const r = await applyRepair({ repair: R, writer: { setDueDate: async () => (++n === 2 ? { ok: false, reason: 'rejected' } : { ok: true }) } });
    expect(r.applied.map((a) => a.mealId)).toEqual(['tue', 'thu']);
    expect(r.failed.map((f) => f.mealId)).toEqual(['wed']);
    expect(r.failed[0].reason).toBe('rejected');
    expect(r.failed[0].title).toBe('Flatbread Night');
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

  test('a guard that goes off mid-run is a failure of that write, not a blocked run', async () => {
    let n = 0;
    const r = await applyRepair({ repair: R, writer: { setDueDate: async () => (++n === 1 ? { ok: true } : { ok: false, reason: 'disabled' }) } });
    expect(r.blocked).toBe(false);
    expect(r.applied.map((a) => a.mealId)).toEqual(['tue']);
    expect(r.failed.map((f) => f.mealId)).toEqual(['wed', 'thu']);
    expect(n).toBe(3);
  });

  test('a collision is reported separately from a failure', async () => {
    const r = await applyRepair({ repair: R, writer: { setDueDate: async () => ({ ok: false, reason: 'collision' }) } });
    expect(r.collisions.length).toBe(3);
    expect(r.failed).toEqual([]);
    expect(r.applied).toEqual([]);
  });

  // A write we did not hear back about is neither applied nor failed, and it must not be reported as
  // either: "could not be changed, check these in Todoist" about a write that landed is the same
  // false claim as "changed in Todoist" about one that did not. It gets its own bucket and its own
  // sentence on the outcome screen.
  describe('a write we did not hear back about', () => {
    test('is its own bucket, not a failure and not a collision', async () => {
      const r = await applyRepair({ repair: R, writer: { setDueDate: async () => ({ ok: false, reason: 'timeout' }) } });
      expect(r.unknown.map((u) => u.mealId)).toEqual(['tue', 'wed', 'thu']);
      expect(r.failed).toEqual([]);
      expect(r.collisions).toEqual([]);
      expect(r.applied).toEqual([]);
    });

    test('carries the date that write was for, like every other outcome entry', async () => {
      const r = await applyRepair({
        repair: { ...R, moves: [R.moves[0]], holds: [] },
        writer: { setDueDate: async () => ({ ok: false, reason: 'timeout' }) },
      });
      expect(r.unknown).toEqual([{ mealId: 'tue', title: 'Harbour Bean Tray', date: D('2026-12-02') }]);
    });

    test('does not stop the run, and does not count as something landing', async () => {
      let n = 0;
      let published = 0;
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async () => (++n === 1 ? { ok: false, reason: 'timeout' } : { ok: true }) },
        publishRevisedPlan: async (arg) => { published += 1; return { ok: true, got: arg }; },
      });
      expect(n).toBe(3);
      expect(r.unknown.map((u) => u.mealId)).toEqual(['tue']);
      expect(r.applied.map((a) => a.mealId)).toEqual(['wed', 'thu']);
      expect(published).toBe(1); // the two that landed are still published
    });

    test('a run of nothing but unknowns publishes no revised plan', async () => {
      let published = 0;
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async () => ({ ok: false, reason: 'timeout' }) },
        publishRevisedPlan: async () => { published += 1; return { ok: true }; },
      });
      expect(published).toBe(0); // nothing is known to have landed, so nothing is recorded as having
      expect(r.planReason).toBe('nothing-applied');
    });
  });

  test('a repair the engine calls broken is refused, and nothing is written', async () => {
    let n = 0;
    const r = await applyRepair({
      repair: { ...R, ok: false, problems: ['Check failed: "No night has two dinners".'] },
      writer: { setDueDate: async () => { n++; return { ok: true }; } },
      publishRevisedPlan: async () => { n++; return { ok: true }; },
    });
    expect(n).toBe(0);
    expect(r.refused).toBe(true);
    expect(r.blocked).toBe(false);
    expect(r.applied).toEqual([]);
    expect(r.failed).toEqual([]);
    expect(r.collisions).toEqual([]);
    expect(r.planPublished).toBe(false);
    expect(r.planReason).toBe('repair-not-ok');
  });

  test('something that is not a repair at all is refused the same way', async () => {
    let n = 0;
    const writer = { setDueDate: async () => { n++; return { ok: true }; } };
    for (const repair of [undefined, null, 'ok', {}, { ok: 'yes' }]) {
      const r = await applyRepair({ repair, writer });
      expect(r.refused).toBe(true);
      expect(r.planReason).toBe('repair-not-ok');
    }
    expect(n).toBe(0);
  });

  test('an approvable repair with nothing to reschedule writes nothing and is not a refusal', async () => {
    let n = 0;
    const r = await applyRepair({ repair: { ok: true, out: null, moves: [], holds: [], checks: [], problems: [] }, writer: { setDueDate: async () => { n++; return { ok: true }; } } });
    expect(n).toBe(0);
    expect(r.refused).toBe(false);
    expect(r.planReason).toBe('nothing-applied');
  });

  describe('the revised plan', () => {
    test('is attempted only after the Todoist writes', async () => {
      const order = [];
      await applyRepair({
        repair: R,
        writer: { setDueDate: async () => { order.push('todoist'); return { ok: true }; } },
        publishRevisedPlan: async () => { order.push('plan'); return { ok: true }; },
      });
      expect(order).toEqual(['todoist', 'todoist', 'todoist', 'plan']);
    });

    test('with no Worker endpoint it is reported unpublished and the Todoist change stands', async () => {
      const r = await applyRepair({ repair: R, writer: alwaysOk() });
      expect(r.applied.length).toBe(3);
      expect(r.planPublished).toBe(false);
      expect(r.planReason).toBe('no-endpoint');
    });

    // A list of ids cannot express what the week now is, which is the whole reason this write
    // exists, so each entry carries the date it set: the new date for a move, null for a hold.
    test('reports what landed, with its dates, not what was proposed', async () => {
      let n = 0;
      let got = null;
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async () => (++n === 2 ? { ok: false, reason: 'rejected' } : { ok: true }) },
        publishRevisedPlan: async (arg) => { got = arg; return { ok: true }; },
      });
      expect(got.applied).toEqual([
        { mealId: 'tue', title: 'Harbour Bean Tray', date: D('2026-12-02') },
        { mealId: 'thu', title: 'Thursday Bean Pie', date: null },
      ]);
      expect(r.planPublished).toBe(true);
      expect(r.planReason).toBeNull();
    });

    test('is not published when a blocked run wrote nothing', async () => {
      let published = 0;
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async () => ({ ok: false, reason: 'disabled' }) },
        publishRevisedPlan: async () => { published++; return { ok: true }; },
      });
      expect(published).toBe(0);
      expect(r.planPublished).toBe(false);
      expect(r.planReason).toBe('blocked');
    });

    test('is not published when nothing landed at all', async () => {
      let published = 0;
      const r = await applyRepair({
        repair: R,
        writer: { setDueDate: async () => ({ ok: false, reason: 'collision' }) },
        publishRevisedPlan: async () => { published++; return { ok: true }; },
      });
      expect(published).toBe(0);
      expect(r.planReason).toBe('nothing-applied');
    });

    test('a failure of the second write leaves the Todoist change reported as it stands', async () => {
      const r = await applyRepair({ repair: R, writer: alwaysOk(), publishRevisedPlan: async () => ({ ok: false, reason: 'network' }) });
      expect(r.applied.length).toBe(3);
      expect(r.planPublished).toBe(false);
      expect(r.planReason).toBe('network');
    });

    test('a throw from the second write does not lose the report of what landed', async () => {
      const r = await applyRepair({ repair: R, writer: alwaysOk(), publishRevisedPlan: async () => { throw new Error('offline'); } });
      expect(r.applied.length).toBe(3);
      expect(r.planPublished).toBe(false);
      expect(r.planReason).toBe('publish-failed');
    });

    // This write happens after every Todoist write has landed, so a hung one hangs the whole run
    // with the shared list already changed and nothing on screen to say so.
    test('a second write that never comes back has a deadline of its own', async () => {
      const r = await applyRepair({
        repair: R,
        writer: alwaysOk(),
        publishRevisedPlan: () => new Promise(() => {}),
        planTimeoutMs: 5,
      });
      expect(r.applied.length).toBe(3);
      expect(r.planPublished).toBe(false);
      expect(r.planReason).toBe('timeout');
    });
  });
});
