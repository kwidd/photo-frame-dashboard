import { describe, expect, test } from 'vitest';
import { classify } from '../src/grocery/perishable.js';

test.each([
  ['Peeled raw shrimp (1 lb)', 'perishable'],
  ['Cod fillets (about 1 1/4 lb)', 'perishable'],
  ['Fresh basil (2 cups)', 'perishable'],
  ['Baby spinach (2 containers, 10 oz each)', 'perishable'],
])('%s is perishable', (name, want) => { expect(classify(name)).toBe(want); });

test.each([
  ['Kosher salt', 'pantry'],
  ['Basmati rice, dry', 'pantry'],
  ['Low-sodium chickpeas (1 can)', 'pantry'],
  ['Paper towels', 'pantry'],
  ['Laundry pods', 'pantry'],
])('%s is pantry', (name, want) => { expect(classify(name)).toBe(want); });

test('a name matching nothing is unknown', () => { expect(classify('Zorbrix pouch')).toBe('unknown'); });

test('canned or dried forms of a fresh food read as pantry', () => {
  expect(classify('Canned tomatoes')).toBe('pantry');
  expect(classify('Dried basil')).toBe('pantry');
});

describe('robustness', () => {
  test.each([[''], [null], [undefined], [42], [{}], [['Fresh basil']]])('%j is unknown, never a throw', (input) => {
    expect(() => classify(input)).not.toThrow();
    expect(classify(input)).toBe('unknown');
  });

  test('a short word inside a longer one does not match (no "can" in "cantaloupe")', () => {
    expect(classify('Cantaloupe')).toBe('unknown');
  });
});

// A5: these three used to classify perishable, which defers an item that must be bought now --
// the unsafe direction. The form of a food outranks the food.
test.each([
  ['Tomato sauce'],
  ['Raw honey'],
  ['Raw almonds'],
  ['Fish sauce'],
  ['Tomato paste'],
  ['Chicken stock'],
  ['Peanut butter'],
])('%s is pantry: a pantry form beats a fresh food', (name) => {
  expect(classify(name)).toBe('pantry');
});

// A5: the fresh vocabulary was test-sized, so the buy-later bucket was nearly inert on real data.
test.each([
  ['Whole milk'], ['Plain yogurt'], ['Sourdough loaf'], ['Heavy cream'],
  ['Romaine lettuce'], ['Baby kale'], ['Fresh cilantro'], ['Mushrooms'],
  ['Cherry tomatoes'], ['Broccoli florets'], ['Avocados'], ['Strawberries'],
  ['Ground beef'], ['Chicken thighs'], ['Pork chops'], ['Sea scallops'],
])('%s is perishable', (name) => {
  expect(classify(name)).toBe('perishable');
});

// A5: buy-now is the safe bucket, so a food that keeps a week is never deferred, however fresh the
// aisle it sits in.
test.each([
  ['Yellow onions'], ['Garlic'], ['Carrots'], ['Russet potatoes'], ['Green cabbage'],
  ['Granny Smith apples'], ['Lemons'], ['Bacon'], ['Prosciutto'],
])('%s keeps, so it is not deferred', (name) => {
  expect(classify(name)).not.toBe('perishable');
});

describe('one vocabulary, two questions', () => {
  test('the aisle words and the freshness words are the same list', async () => {
    const { MEAT_WORDS, PRODUCE_WORDS, HOUSEHOLD_WORDS, GROUPS } = await import('../src/grocery/food.js');
    const { categoryFor } = await import('../src/grocery/group.js');
    const { FRESH_MARKERS, PANTRY_MARKERS } = await import('../src/grocery/perishable.js');
    // Every word either places an item in an aisle or judges its freshness, and both readings come
    // from GROUPS, so neither module can drift from the other.
    for (const w of MEAT_WORDS) expect(categoryFor({ content: w })).toBe('Meat');
    for (const w of PRODUCE_WORDS) expect(categoryFor({ content: w })).toBe('Produce');
    for (const w of HOUSEHOLD_WORDS) expect(categoryFor({ content: w })).toBe('Household');
    for (const w of FRESH_MARKERS) expect(classify(w)).toBe('perishable');
    for (const w of PANTRY_MARKERS) expect(classify(w)).toBe('pantry');
    expect(GROUPS.every((g) => Array.isArray(g.words) && g.words.length)).toBe(true);
    // No word says two contradictory things.
    expect(FRESH_MARKERS.filter((w) => PANTRY_MARKERS.includes(w))).toEqual([]);
  });
});

// --- Two vocabulary errors the live list exposed ---

test('green beans are perishable even though beans keep', () => {
  // `beans` sits in the keeps-a-week group (dried and canned beans), which made the green beans
  // bought for Sunday classify as "no need to defer" and stay in buy-now.
  expect(classify('Green beans (12 oz)')).toBe('perishable');
});

test('a quantity in cans is a pantry form, like a single can', () => {
  // Only the singular `can` was a pantry marker, so "(3 cans, 14.5 oz each)" was not recognised
  // and the item classified off `tomatoes` -- fresh produce, and filed under Produce.
  expect(classify('Low-sodium diced tomatoes (3 cans, 14.5 oz each)')).toBe('pantry');
});

test('other plural container words are pantry forms too', () => {
  // Same defect class as `cans`: the vocabulary had only the singular container word, so a
  // quantity written in the plural fell through to whatever food word came next.
  expect(classify('Pickles (2 jars)')).toBe('pantry');
  expect(classify('Passata (3 bottles)')).toBe('pantry');
});

test('a phrase matches whole words only', () => {
  // Guards the padded compare in freshnessOf: a plain substring test would read "green beans"
  // inside "green beansprouts".
  expect(classify('Green beansprouts (1 bag)')).not.toBe('perishable');
  expect(classify('Canned green beans (2 cans)')).toBe('pantry');
});
