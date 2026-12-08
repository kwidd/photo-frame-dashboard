import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderReplan } from '../src/views/replan.js';

const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = 'America/Los_Angeles';
afterAll(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });
const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

// today = Tue 2026-12-01; the Tuesday dinner is off, so the dinners from Tuesday on shift a night and
// the last one loses its night.
const R = {
  ok: true,
  out: { date: D('2026-12-01'), wasTitle: 'Tikka cook' },
  moves: [
    { mealId: 'a', title: 'Tikka cook', from: D('2026-12-01'), to: D('2026-12-02') },
    { mealId: 'b', title: 'Tikka leftovers bowl', from: D('2026-12-02'), to: D('2026-12-03') },
  ],
  holds: [{ mealId: 'h', title: 'Soup night', from: D('2026-12-03'), reason: 'No cooking night is left for it this week.' }],
  // `verified` is the provenance: the app re-derived this check itself. Only the in-process
  // engine's checks carry it (the shell stamps it; see test/replan-route.test.js), and only those
  // may be shown under "Checked by the app".
  checks: [{ label: 'No night has two dinners', passed: true, verified: true }],
  problems: [],
};
const DELTA = {
  stillNeeded: [{ id: 't1', name: 'Rice', mealTitle: 'Tikka cook' }],
  strandedBought: [{ id: 't2', name: 'Kale', mealTitle: 'Soup night' }],
  movedLater: [{ id: 't3', name: 'Lentils', mealTitle: 'Soup night' }],
};
let el;
beforeEach(() => { el = document.createElement('div'); document.body.replaceChildren(el); });

describe('renderReplan', () => {
  test('each change is shown as a before and an after', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: "Tuesday, we're eating out" });
    const rows = [...el.querySelectorAll('[data-change]')].map((n) => n.textContent);
    expect(rows[0]).toMatch(/Tikka cook/);
    expect(rows[0]).toMatch(/Tue/);
    expect(rows[0]).toMatch(/Wed/);
  });

  test('what the person said is shown', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: "Tuesday, we're eating out" });
    expect(el.querySelector('[data-said]').textContent).toBe("Tuesday, we're eating out");
  });

  test('the reason the nights moved is stated', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-reason]').textContent).toMatch(/next cooking night, in the same order/i);
  });

  test('a hold with nothing moving does not claim a shift', () => {
    renderReplan(el, { repair: { ...R, moves: [] }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-reason]').textContent).not.toMatch(/next cooking night/i);
    expect(el.querySelector('[data-reason]').textContent).toMatch(/taken off that night/i);
  });

  describe('fridge reminders', () => {
    const W = ['Chicken traybake now cooks on Friday, 2 nights later. If its meat or fish is raw in the fridge, check whether it needs freezing tonight.'];

    test('are shown with the changes', () => {
      renderReplan(el, { repair: { ...R, warnings: W }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-warnings]').textContent).toMatch(/Chicken traybake now cooks on Friday/);
    });

    test('are not shown for a repair that cannot be applied', () => {
      renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'], warnings: W }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-warnings]')).toBeNull();
    });

    test('nothing is said when there are none, or they are malformed', () => {
      for (const warnings of [undefined, [], null, 'x', [null, 5, '']]) {
        renderReplan(el, { repair: { ...R, warnings }, delta: DELTA, said: 'x' });
        expect(el.querySelector('[data-warnings]')).toBeNull();
      }
    });

    test('are escaped, like everything else from Todoist', () => {
      renderReplan(el, { repair: { ...R, warnings: ['<img src=x onerror=alert(1)> now cooks later'] }, delta: DELTA, said: 'x' });
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('[data-warnings]').textContent).toMatch(/<img src=x/);
    });
  });

  test('the checks panel says these were machine-verified, and claims nothing else', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    const panel = el.querySelector('[data-checks]').textContent;
    expect(panel).toMatch(/checked by the app/i);
    expect(panel).not.toMatch(/macro|allergen|repeat/i);
    expect(panel).toMatch(/No night has two dinners/);
  });

  test('a failed check is shown as failed', () => {
    renderReplan(el, { repair: { ...R, ok: false, checks: [{ label: 'No night has two dinners', passed: false, verified: true }], problems: ['p'] }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-checks]').textContent).toMatch(/failed/);
  });

  test('an emptied night is stated plainly, since no replacement is created', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    expect(el.textContent).toMatch(/no dinner/i);
  });

  test('no emptied-night claim is made when the night is not empty', () => {
    renderReplan(el, { repair: { ...R, out: null }, delta: DELTA, said: 'x' });
    expect(el.textContent).not.toMatch(/no dinner/i);
  });

  test('the three grocery buckets are labelled distinctly', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-bucket="now"]').textContent).toMatch(/buy/i);
    expect(el.querySelector('[data-bucket="stranded"]').textContent).toMatch(/already bought/i);
    expect(el.querySelector('[data-bucket="later"]').textContent).toMatch(/later week/i);
    expect(el.querySelector('[data-bucket="later"]').textContent).toMatch(/Lentils/);
  });

  test('both controls are present, and discard is offered even when approve is not', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-approve]')).not.toBeNull();
    expect(el.querySelector('[data-discard]')).not.toBeNull();
    renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'] }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-discard]')).not.toBeNull();
  });

  test('an un-repairable proposal offers no approve control', () => {
    renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'] }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-approve]')).toBeNull();
    expect(el.textContent).toMatch(/nope/);
  });

  test('Todoist text is escaped', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const r = { ...R, out: { date: D('2026-12-01'), wasTitle: bad }, moves: [{ mealId: 'm', title: bad, from: D('2026-12-01'), to: D('2026-12-02') }], holds: [{ mealId: 'h', title: bad, from: D('2026-12-03'), reason: bad }], problems: [bad] };
    const d = { stillNeeded: [{ id: 'x', name: bad, mealTitle: bad }], strandedBought: [], movedLater: [] };
    renderReplan(el, { repair: r, delta: d, said: bad });
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain(bad);
  });

  test('while applying, the approve control is disabled so it cannot be sent twice', () => {
    const onApprove = vi.fn();
    renderReplan(el, { repair: R, delta: DELTA, said: 'x', applying: true, onApprove });
    expect(el.querySelector('[data-approve]').disabled).toBe(true);
    el.querySelector('[data-approve]').click();
    expect(onApprove).not.toHaveBeenCalled();
  });

  // Discard mirrors approve exactly while a run is in flight. "Discard, change nothing" is a
  // promise the README makes in those words, and a tap on it mid-run changes nothing on screen
  // while both writes land: the owner is told their plan was discarded and the shared list is
  // edited anyway. A slow or hung write is the realistic trigger, because then Approve is disabled
  // and this is the only live control on the screen.
  test('while applying, the discard control is disabled so it cannot claim nothing changed', () => {
    const onDiscard = vi.fn();
    renderReplan(el, { repair: R, delta: DELTA, said: 'x', applying: true, onDiscard });
    expect(el.querySelector('[data-discard]').disabled).toBe(true);
    el.querySelector('[data-discard]').click();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  test('discard is live again once the run is over', () => {
    const onDiscard = vi.fn();
    renderReplan(el, { repair: R, delta: DELTA, said: 'x', applying: false, onDiscard });
    expect(el.querySelector('[data-discard]').disabled).toBe(false);
    el.querySelector('[data-discard]').click();
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  // The spec: the preview "states plainly which rules were machine-verified and which are the
  // model's judgment; it must not imply the latter were checked." "Checked by the app" was printed
  // over whatever checks the repair carried, and proposeRepair is a seam a Worker-supplied repair
  // arrives through.
  describe('where a check came from', () => {
    const unchecked = [{ label: 'Nobody eats the same thing twice this week', passed: true }];

    test('a check the app did not re-derive is not printed under "Checked by the app"', () => {
      renderReplan(el, { repair: { ...R, checks: unchecked }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-checks]')).toBeNull();
      const panel = el.querySelector('[data-checks-unverified]');
      expect(panel.textContent).toMatch(/Nobody eats the same thing twice/);
      // Not merely absent from the verified panel: its own heading has to deny the claim.
      expect(panel.querySelector('h2').textContent).toBe('Not checked by the app');
    });

    test('and its section says the app did not check it', () => {
      renderReplan(el, { repair: { ...R, checks: unchecked }, delta: DELTA, said: 'x' });
      const panel = el.querySelector('[data-checks-unverified]').textContent;
      expect(panel).toMatch(/not checked by the app/i);
      expect(panel).toMatch(/cannot say/i);
    });

    test('a verified check keeps its own section, in the words the plan fixed', () => {
      renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-checks]').textContent).toMatch(/Checked by the app/);
      expect(el.querySelector('[data-checks-unverified]')).toBeNull();
    });

    test('a mixed set is split, and neither section claims the other\u2019s rules', () => {
      renderReplan(el, { repair: { ...R, checks: [...R.checks, ...unchecked] }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-checks]').textContent).toMatch(/No night has two dinners/);
      expect(el.querySelector('[data-checks]').textContent).not.toMatch(/Nobody eats the same thing/);
      expect(el.querySelector('[data-checks-unverified]').textContent).toMatch(/Nobody eats the same thing/);
      expect(el.querySelector('[data-checks-unverified]').textContent).not.toMatch(/No night has two dinners/);
      // A tick is this app saying so, so an unverified check does not get one.
      expect(el.querySelector('[data-checks]').textContent).toContain('\u2713');
      expect(el.querySelector('[data-checks-unverified]').textContent).not.toContain('\u2713');
    });

    test('a repair that claims its own checks were verified is not believed', () => {
      // `verified` is stamped by the shell from which function it called, never read from the data.
      renderReplan(el, { repair: { ...R, checks: [{ label: 'Allergen pacing holds', passed: true, verified: 'yes' }] }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-checks]')).toBeNull();
      expect(el.querySelector('[data-checks-unverified]').textContent).toMatch(/Allergen pacing holds/);
    });

    test('an unverified check that failed still shows as failed', () => {
      renderReplan(el, { repair: { ...R, ok: false, problems: ['p'], checks: [{ label: 'Allergen pacing holds', passed: false }] }, delta: DELTA, said: 'x' });
      expect(el.querySelector('[data-checks-unverified]').textContent).toMatch(/failed/);
    });

    test('an unverified check is escaped like everything else from Todoist', () => {
      renderReplan(el, { repair: { ...R, checks: [{ label: '<img src=x onerror=alert(1)>', passed: true }] }, delta: DELTA, said: 'x' });
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('[data-checks-unverified]').textContent).toMatch(/<img src=x/);
    });
  });

  // A chain line the app could not place contributes no edge, so the repair never follows it and
  // the source-first check ticks because it has nothing to look at. The preview has to say so, or
  // it implies it understood a chain it did not.
  describe('chain lines the app could not follow', () => {
    const UNRESOLVED = [
      { mealId: 'u1', title: 'Lentil stew', kind: 'cooks-double', line: 'Stew pasties on Friday' },
      { mealId: 'u2', title: 'Tuna salad', kind: 'remix', line: 'Beef goulash' },
    ];

    test('each one is named, with what its recipe claims', () => {
      renderReplan(el, { repair: R, delta: DELTA, said: 'x', unresolved: UNRESOLVED });
      const panel = el.querySelector('[data-unresolved]').textContent;
      expect(panel).toMatch(/Lentil stew/);
      expect(panel).toMatch(/cooks double/i);
      expect(panel).toMatch(/Tuna salad/);
      expect(panel).toMatch(/leftovers/i);
      expect(panel).toMatch(/not followed|could not/i);
    });

    test('and the consequence is stated, not just the fact', () => {
      renderReplan(el, { repair: R, delta: DELTA, said: 'x', unresolved: UNRESOLVED });
      expect(el.querySelector('[data-unresolved]').textContent).toMatch(/depend/i);
    });

    test('nothing is said when every line resolved', () => {
      for (const unresolved of [undefined, [], null, 'x', [null]]) {
        renderReplan(el, { repair: R, delta: DELTA, said: 'x', unresolved });
        expect(el.querySelector('[data-unresolved]')).toBeNull();
      }
    });

    test('a repair that cannot be applied still says which lines were not followed', () => {
      renderReplan(el, { repair: { ...R, ok: false, problems: ['nope'] }, delta: DELTA, said: 'x', unresolved: UNRESOLVED });
      expect(el.querySelector('[data-unresolved]')).not.toBeNull();
    });

    test('the recipe text is escaped, like everything else from Todoist', () => {
      renderReplan(el, { repair: R, delta: DELTA, said: 'x', unresolved: [{ mealId: 'u', title: '<img src=x onerror=alert(1)>', kind: 'cooks-double', line: '<b>x</b>' }] });
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('[data-unresolved] b')).toBeNull();
      expect(el.querySelector('[data-unresolved]').textContent).toMatch(/<img src=x/);
    });
  });

  test('the controls call their handlers', () => {
    const onApprove = vi.fn(); const onDiscard = vi.fn();
    renderReplan(el, { repair: R, delta: DELTA, said: 'x', onApprove, onDiscard });
    el.querySelector('[data-approve]').click();
    el.querySelector('[data-discard]').click();
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  test('a malformed repair and delta render without throwing, still with a way off', () => {
    for (const bad of [undefined, null, {}, { repair: 5, delta: 'x' }, { repair: { moves: [null, 3], holds: 'x', checks: [null], out: 7 }, delta: { stillNeeded: [null] } }]) {
      expect(() => renderReplan(el, bad)).not.toThrow();
      expect(el.querySelector('[data-discard]')).not.toBeNull();
      expect(el.querySelector('[data-approve]')).toBeNull();
    }
  });

  test('a repair that cannot be applied renders no outcome at all, only why and the way off', () => {
    const repair = { ...R, ok: false, problems: ['Check failed: ordering'], checks: [{ label: 'No night has two dinners', passed: false, verified: true }] };
    renderReplan(el, { repair, delta: DELTA, said: 'Tuesday, off' });
    const text = el.textContent;
    for (const outcome of [/loses its night/i, /no longer needed/i, /no longer on it/i, /no dates would change/i, /no dinner/i, /depend/i, /Already bought/i, /later week/i, /Still to buy/i,
      /Tikka cook/, /Tikka leftovers bowl/, /Soup night/, /Rice/, /Kale/, /Lentils/]) expect(text).not.toMatch(outcome);
    expect(el.querySelector('[data-change],[data-hold],[data-out],[data-bucket]')).toBeNull();
    expect(el.querySelector('[data-problems]').textContent).toMatch(/Check failed: ordering/);
    expect(el.querySelector('[data-checks]').textContent).toMatch(/Checked by the app/);
    expect(el.querySelector('[data-checks]').textContent).toMatch(/failed/);
    expect(el.querySelector('[data-reason]').textContent).toMatch(/cannot be applied/i);
    expect(el.querySelector('[data-discard]')).not.toBeNull();
  });

  test('an empty or malformed repair does not claim that no dates change', () => {
    for (const bad of [undefined, {}, { repair: {} }, { repair: { ok: false, moves: [], holds: [] } }]) {
      renderReplan(el, bad);
      expect(el.textContent).not.toMatch(/no dates would change|no dinner/i);
    }
  });

  test('dependency is not claimed when no night was emptied, even with several moves', () => {
    renderReplan(el, { repair: { ...R, out: null }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-reason]').textContent).not.toMatch(/depend/i);
  });

  test('a single move with an emptied night still says why', () => {
    renderReplan(el, { repair: { ...R, moves: R.moves.slice(0, 1) }, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-reason]').textContent).toMatch(/did not happen/i);
  });

  test('the emptied night says the dish is no longer on it, which holds whether it moved or was held', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x' });
    expect(el.querySelector('[data-out]').textContent).toMatch(/no longer on it/);
  });

  test('an empty bucket shows no explanatory note', () => {
    renderReplan(el, { repair: R, delta: { ...DELTA, movedLater: [] }, said: 'x' });
    const b = el.querySelector('[data-bucket="later"]');
    expect(b.querySelector('.replan-note')).toBeNull();
    expect(b.textContent).toMatch(/None/);
    expect(el.querySelector('[data-bucket="now"] .replan-note')).not.toBeNull();
  });

  test('result is accepted and ignored', () => {
    renderReplan(el, { repair: R, delta: DELTA, said: 'x', result: { ok: true } });
    expect(el.querySelector('[data-approve]')).not.toBeNull();
  });
});
