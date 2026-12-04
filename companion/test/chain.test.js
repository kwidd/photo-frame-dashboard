import { describe, expect, test } from 'vitest';
import { chainEdges, brokenBy, unresolvedChainLines } from '../src/recipe/chain.js';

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

// Shapes of real chain lines: Makes is prose with a day reference, not a dish name; Uses carries
// the source dish's long title. Every dish AND every line here is invented. This repository is
// public and the recipes are one household's, so these reproduce the grammar the parser has to
// cope with -- a multi-clause count line carrying a day reference and a trailing clause that names
// no night, and a line that is nothing but a count of helpings -- and never the household's own
// words. The difficulty is in the shape, not in the vocabulary.
describe('chainEdges: real sentence shapes', () => {
  const WEEK = [
    meal('r1', 'Saffron lamb', '2026-12-01T12:00:00', recipe({ makes: '2 dinners tonight + extra for Thursday\'s lunch + two small servings' })),
    meal('r2', 'Plain rice', '2026-12-02T12:00:00', recipe({ makes: '2 dinners + one small serving' })),
    meal('r3', 'Leftovers: Lamb Barley Hash', '2026-12-03T12:00:00', recipe({ usesLeftoversFrom: 'Saffron Lamb with Herbed Barley & Roast Carrots' })),
    meal('r4', 'Fish tacos', '2026-12-04T12:00:00', recipe({ makes: '2 dinners tonight + fish for tomorrow' })),
    meal('r5', 'Leftovers: Fish bowl', '2026-12-05T12:00:00', recipe()),
  ];

  test('a prose Makes line with a weekday reference resolves to that day\'s meal', () => {
    expect(chainEdges(WEEK)).toContainEqual(
      { fromId: 'r1', toId: 'r3', kind: 'cooks-double', note: expect.stringContaining('Thursday') });
  });

  test('"tonight" is not a target: the weekday in the same line is, even when another meal overlaps by words', () => {
    const meals = [
      meal('n1', 'Saffron lamb', '2026-12-01T12:00:00', recipe({ makes: '2 dinners tonight + extra for Friday\'s lunch' })),
      meal('n2', 'Saffron lamb hash', '2026-12-02T12:00:00', recipe()),
      meal('n3', 'Plain rice', '2026-12-04T12:00:00', recipe()),
    ];
    expect(chainEdges(meals)).toEqual([{ fromId: 'n1', toId: 'n3', kind: 'cooks-double', note: expect.any(String) }]);
  });

  test('a named day with no meal in the week is authoritative: no fuzzy guess from word overlap', () => {
    const meals = [
      meal('f1', 'Garlic chicken potatoes', '2026-12-01T12:00:00', recipe()),
      meal('f2', 'Wraps', '2026-12-02T12:00:00', recipe({ usesLeftoversFrom: 'Sunday roast chicken with garlic potatoes' })),
    ];
    expect(chainEdges(meals)).toEqual([]);
  });

  test('a tonight-only line is not an explicit target, so it still falls through to word overlap', () => {
    const meals = [
      meal('g1', 'Saffron lamb', '2026-12-01T12:00:00', recipe({ makes: 'Saffron lamb hash, 2 dinners tonight' })),
      meal('g2', 'Saffron lamb hash', '2026-12-03T12:00:00', recipe()),
    ];
    expect(chainEdges(meals)).toEqual([{ fromId: 'g1', toId: 'g2', kind: 'cooks-double', note: expect.any(String) }]);
  });

  test('"tomorrow" resolves to the day after the source', () => {
    expect(chainEdges(WEEK)).toContainEqual({ fromId: 'r4', toId: 'r5', kind: 'cooks-double', note: expect.any(String) });
  });

  test('a Uses line carrying the source long title matches by title prefix', () => {
    const meals = [
      meal('p1', 'Saffron lamb', '2026-12-01T12:00:00', recipe()),
      meal('p2', 'Leftovers: Lamb Barley Hash', '2026-12-03T12:00:00', recipe({ usesLeftoversFrom: 'Saffron Lamb with Herbed Barley & Roast Carrots' })),
    ];
    expect(chainEdges(meals)).toEqual([{ fromId: 'p1', toId: 'p2', kind: 'remix', note: expect.any(String) }]);
  });

  test('a Uses line with a weekday resolves to an earlier meal on that day', () => {
    const meals = [
      meal('u1', 'Soup', '2026-12-01T12:00:00', recipe()),
      meal('u2', 'Toast', '2026-12-02T12:00:00', recipe()),
      meal('u3', 'Pie', '2026-12-04T12:00:00', recipe({ usesLeftoversFrom: 'leftover from the Tuesday dinner' })),
    ];
    expect(chainEdges(meals)).toEqual([{ fromId: 'u1', toId: 'u3', kind: 'remix', note: expect.any(String) }]);
  });

  test('a weekday that is not later than the source yields no edge, silently', () => {
    const meals = [
      meal('v1', 'Soup', '2026-12-03T12:00:00', recipe({ makes: 'extra for Tuesday\'s lunch' })),
      meal('v2', 'Toast', '2026-12-01T12:00:00', recipe()),
    ];
    expect(chainEdges(meals)).toEqual([]);
  });

  test('a weekday with no meal that day yields no edge', () => {
    const meals = [meal('w1', 'Soup', '2026-12-01T12:00:00', recipe({ makes: 'extra for Saturday\'s lunch' }))];
    expect(chainEdges(meals)).toEqual([]);
  });

  test('never throws on non-string chain fields or a non-array', () => {
    const odd = [{ id: 'o', title: 't', date: new Date(2026, 11, 1), recipe: { makes: 5, usesLeftoversFrom: {} } }];
    expect(chainEdges(odd)).toEqual([]);
    expect(chainEdges('nope')).toEqual([]);
    expect(brokenBy({}, 'x', 'moved')).toEqual([]);
  });
});

describe('chainEdges: word-overlap fallback', () => {
  test('a Uses line sharing several words with an earlier title, without containing it, matches', () => {
    const meals = [
      meal('q1', 'Smoky paprika pork', '2026-12-04T12:00:00', recipe()),
      meal('q2', 'Green salad', '2026-12-03T12:00:00', recipe()),
      meal('q3', 'Pork wraps', '2026-12-05T12:00:00', recipe({ usesLeftoversFrom: 'Paprika-rubbed Pork Shoulder with Smoky Slaw' })),
    ];
    expect(chainEdges(meals)).toEqual([{ fromId: 'q1', toId: 'q3', kind: 'remix', note: expect.any(String) }]);
  });

  test('a single shared word is not enough', () => {
    const meals = [
      meal('s1', 'Pork chops', '2026-12-02T12:00:00', recipe()),
      meal('s2', 'Wraps', '2026-12-05T12:00:00', recipe({ usesLeftoversFrom: 'Braised Beef Cheeks with Creamy Polenta and Pork Crackling' })),
    ];
    expect(chainEdges(meals)).toEqual([]);
  });

  test('a tie between candidates yields no edge', () => {
    const meals = [
      meal('t1', 'Smoky paprika pork', '2026-12-02T12:00:00', recipe()),
      meal('t2', 'Smoky paprika beef', '2026-12-03T12:00:00', recipe()),
      meal('t3', 'Wraps', '2026-12-05T12:00:00', recipe({ usesLeftoversFrom: 'Smoky Paprika Roast with Slaw' })),
    ];
    expect(chainEdges(meals)).toEqual([]);
  });

  test('a later meal is never matched by a Uses line', () => {
    const meals = [
      meal('l1', 'Wraps', '2026-12-02T12:00:00', recipe({ usesLeftoversFrom: 'Smoky Paprika Pork Shoulder' })),
      meal('l2', 'Smoky paprika pork', '2026-12-05T12:00:00', recipe()),
    ];
    expect(chainEdges(meals)).toEqual([]);
  });
});

describe('brokenBy', () => {
  test('removing the source night reports the dependent edge as broken', () => {
    expect(brokenBy(MEALS, 'm1', 'removed').map((e) => e.toId)).toEqual(['m3']);
  });

  // No date is passed, so this pins only that 'moved' is accepted as a change kind alongside
  // 'removed' -- not anything about where the night moved to.
  test("'moved' counts as a change, so the dependent edge is reported", () => {
    expect(brokenBy(MEALS, 'm1', 'moved').map((e) => e.toId)).toEqual(['m3']);
  });

  test('removing a night nothing depends on reports nothing broken', () => {
    expect(brokenBy(MEALS, 'm2', 'removed')).toEqual([]);
  });
});

// An unmatched target yields no edge, silently, so a dinner whose Makes or Uses line resolves to
// nothing contributes nothing to a repair: the dependent is never slid, and the source-first check
// passes with a tick because it has no edge to look at. That is the spec's named anti-goal --
// "leaving a recipe pointing at food that was never cooked" -- so the preview has to be able to
// name those dinners rather than imply the chain was fully understood.
describe('unresolvedChainLines', () => {
  test('names a Makes line that resolves to nothing', () => {
    const out = unresolvedChainLines(MEALS_MISSING_TARGET);
    expect(out.filter((u) => u.kind === 'cooks-double').map((u) => u.mealId)).toEqual(['a1']);
  });

  test('names a Uses-leftovers-from line that resolves to nothing', () => {
    const out = unresolvedChainLines(MEALS_MISSING_TARGET);
    expect(out.filter((u) => u.kind === 'remix').map((u) => u.mealId)).toEqual(['a2']);
  });

  test('carries the title and the line itself, for a preview to quote', () => {
    const [first] = unresolvedChainLines([MEALS_MISSING_TARGET[0]]);
    expect(first.title).toBe('Lentil stew');
    expect(first.line).toBe('Stew pasties on Friday');
  });

  test('says nothing about lines that did resolve', () => {
    expect(unresolvedChainLines(MEALS)).toEqual([]);
  });

  // The pair the real recipes produce: a Makes line on the source AND a Uses line on the dependent,
  // naming each other. chainEdges emits one edge for the pair, so a check that looked for an edge
  // of each kind would report the second line as unfollowed when it resolved perfectly.
  test('a mutually-named pair is resolved in both directions, not reported once', () => {
    const pair = [
      meal('p1', 'Bean tray', '2026-12-01T12:00:00', recipe({ makes: 'beans for Wednesday' })),
      meal('p2', 'Bean pie', '2026-12-02T12:00:00', recipe({ usesLeftoversFrom: 'Bean tray' })),
    ];
    expect(chainEdges(pair).length).toBe(1);
    expect(unresolvedChainLines(pair)).toEqual([]);
  });

  // Measured against the real recipe library, two of its six dinners carry a Makes line that is
  // nothing but a yield statement -- how many helpings the recipe makes -- and both were reported
  // here as unfollowed links. A line that names no night and no dish has no later night it could
  // have pointed at, so it is not a dangling link; on the one panel whose job is to flag a real gap
  // it was the panel's entire content, which is how an owner learns to skip it.
  test('a Makes line that only says how much it yields is not an unfollowed link', () => {
    const yielded = [
      meal('y1', 'Plain rice', '2026-12-01T12:00:00', recipe({ makes: '2 dinners + one small serving' })),
      meal('y2', 'Tuna salad', '2026-12-02T12:00:00', recipe()),
    ];
    expect(unresolvedChainLines(yielded)).toEqual([]);
  });

  // "tonight" is the dish's own night, which nearest() already treats as naming no target.
  test("a yield statement whose only day word is the dish's own night is still a yield statement", () => {
    const yielded = [
      meal('y3', 'Plain rice', '2026-12-01T12:00:00', recipe({ makes: '2 dinners tonight plus two small servings' })),
      meal('y4', 'Tuna salad', '2026-12-02T12:00:00', recipe()),
    ];
    expect(unresolvedChainLines(yielded)).toEqual([]);
  });

  // The other half: a yield clause must not buy silence for the rest of the line. A named night
  // with no dinner on it, and a named dish that is not in the week, are both genuinely dangling.
  test('a named night with no dinner is still reported, next to yield clauses', () => {
    const meals = [meal('z1', 'Plain rice', '2026-12-01T12:00:00', recipe({ makes: '2 dinners tonight + extra for Saturday\u2019s pie + two small servings' }))];
    expect(unresolvedChainLines(meals).map((u) => u.mealId)).toEqual(['z1']);
  });

  test('a named dish that is not in the week is still reported, next to yield clauses', () => {
    const meals = [meal('z2', 'Plain rice', '2026-12-01T12:00:00', recipe({ makes: '2 dinners + beef goulash pasties' }))];
    expect(unresolvedChainLines(meals).map((u) => u.mealId)).toEqual(['z2']);
  });

  test('a meal with no recipe, or no chain line, is not reported', () => {
    expect(unresolvedChainLines([MEALS[1], MEALS[3]])).toEqual([]);
  });

  test('nothing throws on hostile input', () => {
    for (const bad of [undefined, null, 'x', [null], [{}], [{ recipe: { makes: 5 } }], [{ id: 'a', date: new Date(NaN), recipe: { makes: 'x' } }]]) {
      expect(() => unresolvedChainLines(bad)).not.toThrow();
    }
  });
});
