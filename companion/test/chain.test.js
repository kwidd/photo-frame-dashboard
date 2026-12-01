import { describe, expect, test } from 'vitest';
import { chainEdges, brokenBy } from '../src/recipe/chain.js';

const meal = (id, title, date, recipe) => ({ id, title, date: new Date(date), recipe });
const recipe = (fields) => ({ makes: null, usesLeftoversFrom: null, ...fields });

// 2026-12-01 is a Tuesday; noon local time avoids day-boundary drift.
const MEALS = [
  meal('m1', 'Lemon roast chicken', '2026-12-01T12:00:00', recipe({ makes: 'Chicken pie on Thursday' })),
  meal('m2', 'Pumpkin soup', '2026-12-02T12:00:00', recipe()),
  meal('m3', 'Chicken pie', '2026-12-03T12:00:00', recipe({ usesLeftoversFrom: 'lemon ROAST chicken' })),
  meal('m4', 'Veggie curry', '2026-12-04T12:00:00', null),
];

const MEALS_MISSING_TARGET = [
  meal('a1', 'Lentil stew', '2026-12-01T12:00:00', recipe({ makes: 'Stew pasties on Friday' })),
  meal('a2', 'Tuna salad', '2026-12-02T12:00:00', recipe({ usesLeftoversFrom: 'Beef goulash' })),
];

describe('chainEdges', () => {
  test('a Makes line pointing at a later dish produces a cooks-double edge', () => {
    expect(chainEdges(MEALS)).toContainEqual(
      { fromId: 'm1', toId: 'm3', kind: 'cooks-double', note: expect.stringContaining('Thursday') });
  });

  test('a Uses-leftovers-from line matches the earlier dish by title', () => {
    const edges = chainEdges([{ ...MEALS[0], recipe: recipe() }, MEALS[1], { ...MEALS[2], recipe: recipe({ usesLeftoversFrom: 'Lemon roast chicken' }) }]);
    expect(edges).toEqual([{ fromId: 'm1', toId: 'm3', kind: 'remix', note: expect.any(String) }]);
  });

  test('a chain line naming a dish that is not in the week yields no edge', () => {
    expect(chainEdges(MEALS_MISSING_TARGET)).toEqual([]);
  });

  test('an ambiguous title picks the nearest later date for Makes and nearest earlier for Uses', () => {
    const meals = [
      meal('x1', 'Rice bowl', '2026-12-01T12:00:00', recipe()),
      meal('x2', 'Rice bowl', '2026-12-02T12:00:00', recipe()),
      meal('x3', 'Bean chili', '2026-12-03T12:00:00', recipe({ makes: 'Rice bowl' })),
      meal('x4', 'Rice bowl', '2026-12-04T12:00:00', recipe()),
      meal('x5', 'Rice bowl', '2026-12-05T12:00:00', recipe()),
      meal('x6', 'Fried leftovers', '2026-12-06T12:00:00', recipe({ usesLeftoversFrom: 'Rice bowl' })),
    ];
    const edges = chainEdges(meals).map((e) => `${e.fromId}>${e.toId}:${e.kind}`);
    expect(edges).toEqual(['x3>x4:cooks-double', 'x5>x6:remix']);
  });

  test('never throws on null recipes, null fields or junk input', () => {
    expect(chainEdges([{ id: 'n', title: 't', date: new Date(), recipe: null }, null, undefined, {}])).toEqual([]);
    expect(chainEdges(null)).toEqual([]);
    expect(brokenBy(null, 'm1', 'removed')).toEqual([]);
  });
});

describe('brokenBy', () => {
  test('removing the source night reports the dependent edge as broken', () => {
    expect(brokenBy(MEALS, 'm1', 'removed').map((e) => e.toId)).toEqual(['m3']);
  });

  test('moving a source night after its dependent reports the edge as broken', () => {
    expect(brokenBy(MEALS, 'm1', 'moved').map((e) => e.toId)).toEqual(['m3']);
  });

  test('removing a night nothing depends on reports nothing broken', () => {
    expect(brokenBy(MEALS, 'm2', 'removed')).toEqual([]);
  });
});
