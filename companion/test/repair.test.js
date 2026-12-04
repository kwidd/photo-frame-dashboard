import { describe, expect, test } from 'vitest';
import { repairFor } from '../src/replan/repair.js';

// Local dates built from parts: a date-only string would parse as UTC and can shift the weekday.
const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dinner = (id, title, date, makes = null, usesLeftoversFrom = null, sectionName = 'Dinner') =>
  ({ id, title, content: title, date: D(date), recipe: { makes, usesLeftoversFrom }, sectionName });

// today = Tue 2026-12-01; the week runs Mon 2026-11-30 to Sun 2026-12-06. All dishes are invented.
const WEEK = [
  dinner('mon', 'Bean chili', '2026-11-30'),
  dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
  dinner('wed', 'Tikka stew', '2026-12-02', null, 'Tikka cook'),
  dinner('thu', 'Sheet pan salmon', '2026-12-03'),
  dinner('fri', 'Mushroom pasta', '2026-12-04'),
];

// Sat cooks double for Sun, so Sun's dish slides past the end of the week.
const LATE_WEEK = [
  dinner('fri', 'Mushroom pasta', '2026-12-04'),
  dinner('sat', 'Lentil bake', '2026-12-05', 'Makes two dinners: tonight plus Sunday'),
  dinner('sun', 'Lentil wraps', '2026-12-06', null, 'Lentil bake'),
];

// Tue -> Wed -> Thu, a chain three nights long, with Fri unrelated.
const THREE = [
  dinner('tue', 'Big roast', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
  dinner('wed', 'Roast hash', '2026-12-02', 'Makes two dinners: tonight plus Thursday', 'Big roast'),
  dinner('thu', 'Hash pie', '2026-12-03', null, 'Roast hash'),
  dinner('fri', 'Mushroom pasta', '2026-12-04'),
];

const ids = (list) => list.map((x) => x.mealId);

describe('repairFor', () => {
  test('a skipped night whose dependent follows it shifts the chain and holds what it displaces', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });
    expect(r.ok).toBe(true);
    expect(r.moves).toEqual([
      { mealId: 'tue', title: 'Tikka cook', from: D('2026-12-01'), to: D('2026-12-02') },
      { mealId: 'wed', title: 'Tikka stew', from: D('2026-12-02'), to: D('2026-12-03') },
    ]);
    expect(r.holds.map((h) => h.mealId)).toEqual(['thu']);
    expect(r.holds[0].from).toEqual(D('2026-12-03'));
    expect(r.out).toEqual({ date: D('2026-12-01'), wasTitle: 'Tikka cook' });
  });

  test('a skipped night with nothing depending on it is simply held, with no shuffle', () => {
    const r = repairFor({ meals: WEEK, changedId: 'thu', today: D('2026-12-01') });
    expect(r.moves).toEqual([]);
    expect(r.holds.map((h) => h.mealId)).toEqual(['thu']);
    expect(r.out).toEqual({ date: D('2026-12-03'), wasTitle: 'Sheet pan salmon' });
  });

  test('a chain three nights long slides whole, transitively', () => {
    const r = repairFor({ meals: THREE, changedId: 'tue', today: D('2026-12-01') });
    expect(ids(r.moves)).toEqual(['tue', 'wed', 'thu']);
    expect(r.moves.map((m) => m.to)).toEqual([D('2026-12-02'), D('2026-12-03'), D('2026-12-04')]);
    expect(r.holds.map((h) => h.mealId)).toEqual(['fri']);
    expect(r.checks.every((c) => c.passed)).toBe(true);
  });

  test('the slide starts at the changed night, so earlier sources are left alone', () => {
    const r = repairFor({ meals: THREE, changedId: 'wed', today: D('2026-12-01') });
    expect(ids(r.moves)).toEqual(['wed', 'thu']);
  });

  test('a chain member that would land past Sunday is held, not dated outside the week', () => {
    const r = repairFor({ meals: LATE_WEEK, changedId: 'sat', today: D('2026-12-01') });
    expect(r.moves).toEqual([{ mealId: 'sat', title: 'Lentil bake', from: D('2026-12-05'), to: D('2026-12-06') }]);
    expect(r.holds.map((h) => h.mealId)).toEqual(['sun']);
    expect(r.moves.every((m) => m.to <= D('2026-12-06'))).toBe(true);
  });

  test('moves, holds and out never name the same dish twice', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });
    const all = [...ids(r.moves), ...ids(r.holds)];
    expect(new Set(all).size).toBe(all.length);
  });

  test('a night already past is never moved', () => {
    const r = repairFor({ meals: WEEK, changedId: 'wed', today: D('2026-12-03') });
    expect(r.moves.some((m) => m.from < D('2026-12-03'))).toBe(false);
    expect(r.holds.some((h) => h.from < D('2026-12-03'))).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/already past/i);
  });

  // NOT a pin on the `e.day < t0` guard in the displacement loop: removing that guard leaves this
  // test green, because every landing night is the changed night + 1 or later and the changed night
  // is never past, so a past dinner can never be the one displaced. Kept as a statement of the
  // property, not as its guard's test. The guard stays: it is what keeps the property true if the
  // landing arithmetic ever changes.
  test('no past night appears in a repair (true of the arithmetic, not enforced by the loop)', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('mon');
  });

  test('lunches and notes are ignored entirely', () => {
    const meals = [...WEEK, dinner('lunch', 'Soup lunch', '2026-12-03', null, null, 'Lunch')];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('lunch');
    expect(repairFor({ meals, changedId: 'lunch', today: D('2026-12-01') }).ok).toBe(false);
  });

  test('a dinner outside the week is not in this week', () => {
    const meals = [...WEEK, dinner('next', 'Next Monday', '2026-12-07')];
    const r = repairFor({ meals, changedId: 'next', today: D('2026-12-01') });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/not in this week/i);
  });

  test('an unknown changedId is not ok and says so without throwing', () => {
    const r = repairFor({ meals: WEEK, changedId: 'nope', today: D('2026-12-01') });
    expect(r.ok).toBe(false);
    expect(r.out).toBeNull();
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

  test('a dependent that still falls after its source stays put and displaces nothing', () => {
    const meals = [
      dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Friday'),
      dinner('wed', 'Pumpkin soup', '2026-12-02'),
      dinner('fri', 'Tikka stew', '2026-12-04', null, 'Tikka cook'),
      dinner('sat', 'Fennel roast', '2026-12-05'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(r.moves).toEqual([{ mealId: 'tue', title: 'Tikka cook', from: D('2026-12-01'), to: D('2026-12-02') }]);
    expect(r.holds.map((h) => h.mealId)).toEqual(['wed']);
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('fri');
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('sat');
  });

  test('a gap chain whose source lands on the free night displaces nothing', () => {
    const meals = [
      dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Friday'),
      dinner('fri', 'Tikka stew', '2026-12-04', null, 'Tikka cook'),
      dinner('sat', 'Fennel roast', '2026-12-05'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(ids(r.moves)).toEqual(['tue']);
    expect(r.holds).toEqual([]);
    expect(r.ok).toBe(true);
  });

  test('a dependent caught up by its source cascades onto the night after it', () => {
    const meals = [
      dinner('tue', 'Big roast', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
      dinner('wed', 'Roast hash', '2026-12-02', null, 'Big roast'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(r.moves.map((m) => m.to)).toEqual([D('2026-12-02'), D('2026-12-03')]);
  });

  test('a failing check makes the repair not ok but keeps the plan', () => {
    const meals = [
      dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
      dinner('wed', 'Tikka stew', '2026-12-02', null, 'Tikka cook'),
      dinner('thu', 'Fennel roast', '2026-12-03', 'Makes two dinners: tonight plus Friday'),
      dinner('fri', 'Fennel salad', '2026-12-04', null, 'Fennel roast'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(r.ok).toBe(false);
    expect(r.moves.length).toBe(2);
    expect(r.holds.map((h) => h.mealId)).toEqual(['thu']);
    expect(r.out).not.toBeNull();
    expect(r.problems.join(' ')).toMatch(/Every chain still has its source cooked first/);
  });

  // NOT a pin on the `touched` narrowing in the source-first check, which is what it was named for:
  // this fixture produces NO EDGE AT ALL, because chainEdges resolves a Uses-leftovers-from line
  // only backwards and this remix's source is dated after it. So there is no untouched-but-broken
  // edge here for the narrowing to exclude, and removing the narrowing leaves this green. It is
  // also not constructible: every edge chainEdges emits is directionally resolved, so an untouched
  // edge satisfies source-first by construction. Retitled to what it does test -- that a chain line
  // resolving to nothing elsewhere in the week does not make an unrelated repair un-approvable --
  // and the narrowing is kept as the guard on that reasoning.
  test('a chain line that resolves to nothing elsewhere in the week does not block a repair', () => {
    const meals = [
      ...WEEK,
      // Remix dated before its own source, so the line resolves to nothing and yields no edge.
      dinner('sat', 'Fennel salad', '2026-12-05', null, 'Fennel roast'),
      dinner('sun', 'Fennel roast', '2026-12-06'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(r.ok).toBe(true);
  });

  test('a check that cannot pass says so instead of throwing', () => {
    // Holding Thursday's displaced dish strands Friday's remix, whose source is gone.
    const meals = [
      dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
      dinner('wed', 'Tikka stew', '2026-12-02', null, 'Tikka cook'),
      dinner('thu', 'Fennel roast', '2026-12-03', 'Makes two dinners: tonight plus Friday'),
      dinner('fri', 'Fennel salad', '2026-12-04', null, 'Fennel roast'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: D('2026-12-01') });
    expect(r.checks.find((c) => c.label.startsWith('Every chain')).passed).toBe(false);
  });

  // The last night of the week always takes the hold branch: a dependent would have to fall after
  // Sunday, so chainEdges can resolve nothing later and the chain is one meal long. Correct today
  // and unpinned, including the reason the preview gives for it.
  describe('the last dinner of the week', () => {
    const SUNDAY = [
      dinner('sat', 'Lentil bake', '2026-12-05'),
      dinner('sun', 'Sunday roast', '2026-12-06', 'Makes two dinners: tonight plus Monday'),
    ];

    test('is held with the nothing-depends-on-it reason, even when it claims to cook double', () => {
      const r = repairFor({ meals: SUNDAY, changedId: 'sun', today: D('2026-12-01') });
      expect(r.ok).toBe(true);
      expect(r.moves).toEqual([]);
      expect(r.holds.map((h) => h.mealId)).toEqual(['sun']);
      expect(r.holds[0].reason).toMatch(/Nothing depends on this dish/i);
    });

    test('empties its own night and touches nothing else', () => {
      const r = repairFor({ meals: SUNDAY, changedId: 'sun', today: D('2026-12-01') });
      expect(r.out).toEqual({ date: D('2026-12-06'), wasTitle: 'Sunday roast' });
      expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('sat');
    });
  });

  test('nothing throws on hostile input', () => {
    for (const bad of [undefined, null, {}, { meals: null, changedId: 1 }, { meals: [null], changedId: 'x' },
      { meals: WEEK, changedId: 'tue', today: 'soon' }, { meals: [{ id: 'a', sectionName: 'Dinner', date: 'x' }], changedId: 'a', today: D('2026-12-01') }]) {
      expect(() => repairFor(bad)).not.toThrow();
      const r = repairFor(bad);
      expect(r.ok).toBe(false);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
});
