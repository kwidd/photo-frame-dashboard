import { describe, expect, test } from 'vitest';
import { repairFor } from '../src/replan/repair.js';

// Local dates built from parts: a date-only string would parse as UTC and can shift the weekday.
const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dinner = (id, title, date, makes = null, usesLeftoversFrom = null, sectionName = 'Dinner', ingredients = []) =>
  ({ id, title, content: title, date: D(date), recipe: { makes, usesLeftoversFrom, ingredients }, sectionName });

// today = Tue 2026-12-01; the week runs Mon 2026-11-30 to Sun 2026-12-06. All dishes are invented.
const TODAY = D('2026-12-01');
const WEEK = [
  dinner('mon', 'Bean chili', '2026-11-30'),
  dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
  dinner('wed', 'Tikka stew', '2026-12-02', null, 'Tikka cook'),
  dinner('thu', 'Lentil bake', '2026-12-03'),
  dinner('fri', 'Mushroom pasta', '2026-12-04'),
];

const ids = (list) => list.map((x) => x.mealId);
const move = (mealId, title, from, to) => ({ mealId, title, from: D(from), to: D(to) });

// The rule (the planner spec's "not cooking tonight", shift forward): the skipped night becomes a
// night off; every dinner from that night on keeps its order and moves to the next night that has a
// dinner; the one that no longer fits loses its night. Nights before the skipped one never change.
describe('repairFor: shift forward', () => {
  test('every dinner from the skipped night moves to the next cooking night, and the last loses its night', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.moves).toEqual([
      move('tue', 'Tikka cook', '2026-12-01', '2026-12-02'),
      move('wed', 'Tikka stew', '2026-12-02', '2026-12-03'),
      move('thu', 'Lentil bake', '2026-12-03', '2026-12-04'),
    ]);
    expect(ids(r.holds)).toEqual(['fri']);
    expect(r.holds[0].from).toEqual(D('2026-12-04'));
    expect(r.holds[0].reason).toMatch(/no cooking night is left/i);
    expect(r.out).toEqual({ date: D('2026-12-01'), wasTitle: 'Tikka cook' });
  });

  test('a dish with nothing linked to it still shifts everything after it, not just itself', () => {
    const r = repairFor({ meals: WEEK, changedId: 'thu', today: TODAY });
    expect(r.moves).toEqual([move('thu', 'Lentil bake', '2026-12-03', '2026-12-04')]);
    expect(ids(r.holds)).toEqual(['fri']);
    expect(r.out).toEqual({ date: D('2026-12-03'), wasTitle: 'Lentil bake' });
  });

  test('nights out are skipped over and stay empty', () => {
    // No dinner on Thursday: a night out.
    const meals = [
      dinner('tue', 'Pumpkin soup', '2026-12-01'),
      dinner('wed', 'Fennel roast', '2026-12-02'),
      dinner('fri', 'Mushroom pasta', '2026-12-04'),
      dinner('sat', 'Bean tacos', '2026-12-05'),
    ];
    const r = repairFor({ meals, changedId: 'wed', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.moves).toEqual([
      move('wed', 'Fennel roast', '2026-12-02', '2026-12-04'),
      move('fri', 'Mushroom pasta', '2026-12-04', '2026-12-05'),
    ]);
    expect(ids(r.holds)).toEqual(['sat']);
    expect(r.moves.some((m) => m.to.getTime() === D('2026-12-03').getTime())).toBe(false);
  });

  test('dinners before the skipped night are left exactly as they were', () => {
    const r = repairFor({ meals: WEEK, changedId: 'thu', today: TODAY });
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('tue');
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('wed');
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('mon');
  });

  test('skipping the last dinner of the week takes its night away and moves nothing', () => {
    const r = repairFor({ meals: WEEK, changedId: 'fri', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.moves).toEqual([]);
    expect(ids(r.holds)).toEqual(['fri']);
    expect(r.out).toEqual({ date: D('2026-12-04'), wasTitle: 'Mushroom pasta' });
  });

  test('a later night can be skipped ahead of time', () => {
    const r = repairFor({ meals: WEEK, changedId: 'wed', today: TODAY });
    expect(ids(r.moves)).toEqual(['wed', 'thu']);
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('tue');
  });

  test('a chain keeps its source first, because order never changes', () => {
    const meals = [
      dinner('tue', 'Big roast', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
      dinner('wed', 'Roast hash', '2026-12-02', 'Makes two dinners: tonight plus Thursday', 'Big roast'),
      dinner('thu', 'Hash pie', '2026-12-03', null, 'Roast hash'),
      dinner('fri', 'Mushroom pasta', '2026-12-04'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: TODAY });
    expect(ids(r.moves)).toEqual(['tue', 'wed', 'thu']);
    expect(r.moves.map((m) => m.to)).toEqual([D('2026-12-02'), D('2026-12-03'), D('2026-12-04')]);
    expect(ids(r.holds)).toEqual(['fri']);
    expect(r.checks.every((c) => c.passed)).toBe(true);
  });

  test('moves, holds and out never name the same dish twice', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: TODAY });
    const all = [...ids(r.moves), ...ids(r.holds)];
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('repairFor: leftovers window', () => {
  test('a remix pushed past four days after its cook makes the repair not ok', () => {
    // Monday cooks double for Friday (4 days, fine). Skipping Wednesday pushes Friday's remix to
    // Saturday, 5 days after the cook.
    const meals = [
      dinner('mon', 'Big roast', '2026-11-30', 'Makes two dinners: tonight plus Friday'),
      dinner('wed', 'Pumpkin soup', '2026-12-02'),
      dinner('fri', 'Roast hash', '2026-12-04', null, 'Big roast'),
      dinner('sat', 'Bean tacos', '2026-12-05'),
    ];
    const r = repairFor({ meals, changedId: 'wed', today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => /leftovers/i.test(c.label)).passed).toBe(false);
    expect(r.problems.join(' ')).toMatch(/later than is safe/i);
    // The plan is still shown, so the person can see why.
    expect(ids(r.moves)).toEqual(['wed', 'fri']);
  });

  test('a remix that stays within four days passes', () => {
    const meals = [
      dinner('tue', 'Big roast', '2026-12-01', 'Makes two dinners: tonight plus Thursday'),
      dinner('thu', 'Roast hash', '2026-12-03', null, 'Big roast'),
      dinner('fri', 'Bean tacos', '2026-12-04'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.checks.find((c) => /leftovers/i.test(c.label)).passed).toBe(true);
  });

  test('seafood leftovers get two days, not four', () => {
    const meals = [
      dinner('mon', 'Salmon traybake', '2026-11-30', 'Makes two dinners: tonight plus Wednesday'),
      dinner('tue', 'Pumpkin soup', '2026-12-01'),
      dinner('wed', 'Salmon rice bowls', '2026-12-02', null, 'Salmon traybake'),
      dinner('thu', 'Bean tacos', '2026-12-03'),
    ];
    const r = repairFor({ meals, changedId: 'tue', today: TODAY });
    // Wednesday's bowls move to Thursday: 3 days after the salmon was cooked.
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/later than is safe/i);
  });

  test('seafood is recognised from the ingredients, not only the title', () => {
    const fish = ['Cod fillets', 'Lemons'];
    const meals = [
      dinner('mon', 'Tray dinner', '2026-11-30', 'Makes two dinners: tonight plus Wednesday', null, 'Dinner', fish.map((name) => ({ name }))),
      dinner('tue', 'Pumpkin soup', '2026-12-01'),
      dinner('wed', 'Rice bowls', '2026-12-02', null, 'Tray dinner'),
      dinner('thu', 'Bean tacos', '2026-12-03'),
    ];
    expect(repairFor({ meals, changedId: 'tue', today: TODAY }).ok).toBe(false);
  });
});

describe('repairFor: freezing reminder', () => {
  test('a fresh poultry cook moved two or more nights later carries a reminder to check the freezer', () => {
    // No dinner on Thursday, so Wednesday's chicken lands on Friday.
    const meals = [
      dinner('wed', 'Chicken traybake', '2026-12-02'),
      dinner('fri', 'Pumpkin soup', '2026-12-04'),
    ];
    const r = repairFor({ meals, changedId: 'wed', today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/Chicken traybake/);
    expect(r.warnings[0]).toMatch(/freez/i);
  });

  test('a one-night move gets no reminder', () => {
    const meals = [dinner('tue', 'Chicken traybake', '2026-12-01'), dinner('wed', 'Pumpkin soup', '2026-12-02')];
    expect(repairFor({ meals, changedId: 'tue', today: TODAY }).warnings).toEqual([]);
  });

  test('a remix gets no reminder, because its meat is already cooked', () => {
    const meals = [
      dinner('mon', 'Chicken roast', '2026-11-30', 'Makes two dinners: tonight plus Wednesday'),
      dinner('wed', 'Chicken rice bowls', '2026-12-02', null, 'Chicken roast'),
      dinner('fri', 'Pumpkin soup', '2026-12-04'),
    ];
    const r = repairFor({ meals, changedId: 'wed', today: TODAY });
    expect(r.warnings.some((w) => /Chicken rice bowls/.test(w))).toBe(false);
  });

  test('beef moved two nights gets no reminder, since it keeps longer raw', () => {
    const meals = [dinner('wed', 'Beef stir fry', '2026-12-02'), dinner('fri', 'Pumpkin soup', '2026-12-04')];
    expect(repairFor({ meals, changedId: 'wed', today: TODAY }).warnings).toEqual([]);
  });
});

describe('repairFor: refusals and checks', () => {
  test('a night already past cannot be repaired', () => {
    const r = repairFor({ meals: WEEK, changedId: 'mon', today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/already past/i);
  });

  test('lunches and notes are ignored entirely', () => {
    const meals = [...WEEK, dinner('lunch', 'Soup lunch', '2026-12-03', null, null, 'Lunch')];
    const r = repairFor({ meals, changedId: 'tue', today: TODAY });
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('lunch');
    expect(repairFor({ meals, changedId: 'lunch', today: TODAY }).ok).toBe(false);
  });

  test('a dinner outside the week is not in this week', () => {
    const meals = [...WEEK, dinner('next', 'Next Monday', '2026-12-07')];
    const r = repairFor({ meals, changedId: 'next', today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/not in this week/i);
  });

  test('a dinner next week is never moved into or out of', () => {
    const meals = [...WEEK, dinner('next', 'Next Monday', '2026-12-07')];
    const r = repairFor({ meals, changedId: 'tue', today: TODAY });
    expect([...ids(r.moves), ...ids(r.holds)]).not.toContain('next');
    expect(r.moves.every((m) => m.to <= D('2026-12-06'))).toBe(true);
  });

  test('an unknown changedId is not ok and says so without throwing', () => {
    const r = repairFor({ meals: WEEK, changedId: 'nope', today: TODAY });
    expect(r.ok).toBe(false);
    expect(r.out).toBeNull();
    expect(r.problems.join(' ')).toMatch(/not in this week/i);
  });

  test('checks report only what was machine-verified', () => {
    const r = repairFor({ meals: WEEK, changedId: 'tue', today: TODAY });
    expect(r.checks.map((c) => c.label)).toEqual([
      'Every chain still has its source cooked first',
      'No night has two dinners',
      'No night already past was moved',
      'Leftovers are eaten within their safe window',
    ]);
    expect(r.checks.every((c) => c.passed)).toBe(true);
  });

  test('nothing throws on hostile input', () => {
    for (const bad of [undefined, null, {}, { meals: null, changedId: 1 }, { meals: [null], changedId: 'x' },
      { meals: WEEK, changedId: 'tue', today: 'soon' }, { meals: [{ id: 'a', sectionName: 'Dinner', date: 'x' }], changedId: 'a', today: TODAY }]) {
      expect(() => repairFor(bad)).not.toThrow();
      const r = repairFor(bad);
      expect(r.ok).toBe(false);
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.warnings).toEqual([]);
    }
  });
});
