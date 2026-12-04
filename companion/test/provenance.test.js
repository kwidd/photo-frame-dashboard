import { describe, expect, test } from 'vitest';
import {
  inferProvenance, normaliseItemName, provenanceFor, readProvenance,
} from '../src/grocery/provenance.js';

const recipe = (names) => ({ ok: true, ingredients: names.map((name) => ({ name, qty: null })) });
const MEALS = [
  { id: 'm1', title: 'Lemon cod bake', date: new Date(2026, 11, 4),
    recipe: recipe(['Cod fillets, patted dry', 'Lemon, sliced', 'Kosher salt & black pepper']) },
  { id: 'm2', title: 'Lemon rice bowls', date: new Date(2026, 11, 5),
    recipe: recipe(['Lemon, juiced', 'Basmati rice']) },
  { id: 'm3', title: 'Bean skillet', date: new Date(2026, 11, 2),
    recipe: recipe(['Flat beans, trimmed', 'Olive oil']) },
];

test('declared provenance in the description wins', () => {
  const p = provenanceFor({ content: 'Flat beans (12 oz)', description: 'for: m3 | perishable: true' }, MEALS);
  expect(p.source).toBe('declared');
  expect(p.needs[0].mealId).toBe('m3');
  expect(p.needs[0]).toEqual({ mealId: 'm3', title: 'Bean skillet', date: MEALS[2].date });
});

test('an item with no description is inferred from ingredient lines', () => {
  const p = provenanceFor({ content: 'Flat beans (12 oz)', description: '' }, MEALS);
  expect(p.source).toBe('inferred');
  expect(p.needs.map((n) => n.mealId)).toEqual(['m3']);
});

test('quantity parentheses are ignored when matching', () => {
  const p = provenanceFor({ content: 'Cod fillets (about 1 1/4 lb)', description: '' }, MEALS);
  expect(p.needs.map((n) => n.mealId)).toEqual(['m1']);
  expect(p.perishable).toBe(true);
});

test('an item needed by two meals lists both', () => {
  expect(provenanceFor({ content: 'Lemon', description: '' }, MEALS).needs).toHaveLength(2);
});

test('an item matching no ingredient line has source none and no needs', () => {
  const p = provenanceFor({ content: 'Laundry pods', description: '' }, MEALS);
  expect(p).toMatchObject({ source: 'none', perishable: false, needs: [] });
});

// Review Focus 2
test('a pantry staple is not given needs even when its name appears in an ingredient line', () => {
  const p = provenanceFor({ content: 'Kosher salt', description: '' }, MEALS);
  expect(p.perishable).toBe(false);
  expect(p.needs).toEqual([]);
});

test('declared provenance is trusted even when the classifier disagrees', () => {
  const p = provenanceFor({ content: 'Kosher salt', description: 'for: m1 | perishable: true' }, MEALS);
  expect(p).toMatchObject({ source: 'declared', perishable: true });
});

describe('readProvenance', () => {
  test('returns null when absent', () => {
    expect(readProvenance('')).toBeNull();
    expect(readProvenance('just a note')).toBeNull();
  });
  test('parses several meals and ignores other lines', () => {
    expect(readProvenance('note\nfor: m1, m2 | perishable: false\nmore')).toEqual({
      source: 'declared', perishable: false, ids: ['m1', 'm2'],
    });
  });
});

test('normaliseItemName strips a trailing quantity and lower-cases', () => {
  expect(normaliseItemName('Cod Fillets (about 1 1/4 lb)')).toBe('cod fillets');
  expect(normaliseItemName('  Lemon ')).toBe('lemon');
  expect(normaliseItemName(null)).toBe('');
});

test('declared ids with no meal are dropped, keeping the existing one', () => {
  const p = provenanceFor({ content: 'X', description: 'for: m3, zz | perishable: true' }, MEALS);
  expect(p.source).toBe('declared');
  expect(p.perishable).toBe(true);
  expect(p.needs).toEqual([{ mealId: 'm3', title: 'Bean skillet', date: MEALS[2].date }]);
});

test('a declared id naming only a missing meal gives no needs but keeps the declaration', () => {
  const p = provenanceFor({ content: 'X', description: 'for: zz | perishable: true' }, MEALS);
  expect(p).toEqual({ source: 'declared', perishable: true, needs: [] });
});

test('nothing throws on hostile input', () => {
  for (const task of [null, undefined, {}, { content: 5, description: 7 }]) {
    for (const meals of [null, undefined, 'x', [null, { id: 'a' }, { recipe: null }], MEALS]) {
      expect(() => provenanceFor(task, meals)).not.toThrow();
    }
  }
  expect(provenanceFor(null, null)).toMatchObject({ source: 'none', needs: [] });
  expect(inferProvenance('Lemon', 'nope')).toMatchObject({ source: 'none' });
});

// A7: a freeform description line that happens to start "for:" is prose, not a declaration. Reading
// it as one suppressed inference entirely and invented ids out of sentence fragments.
describe('a declaration is ids, not prose', () => {
  test.each([
    ['for: Sunday dinner, ask Sam'],
    ['for: the lunchbox run'],
    ['for: whoever gets home first | perishable: true'],
  ])('%s falls through to inference', (line) => {
    expect(readProvenance(line)).toBeNull();
  });

  test('a freeform for: line still gets inferred provenance from the ingredient lines', () => {
    const p = provenanceFor({ content: 'Cod fillets (about 1 1/4 lb)', description: 'for: Sunday dinner, ask Sam' }, MEALS);
    expect(p.source).toBe('inferred');
    expect(p.needs.map((n) => n.mealId)).toEqual(['m1']);
  });

  test('real ids are still read, including a later line after a prose one', () => {
    expect(readProvenance('for: a note about Sunday\nfor: m1, m2')).toEqual({
      source: 'declared', perishable: null, ids: ['m1', 'm2'],
    });
    expect(readProvenance('for: 6cFfmQgXv9, task_2-b')).toMatchObject({ ids: ['6cFfmQgXv9', 'task_2-b'] });
  });
});

// D5: an omitted perishable flag is unknown, not false. Falling back to the classifier is strictly
// better than assuming the planner meant "not perishable".
describe('a declaration that omits perishable', () => {
  test('falls back to classifying the item name', () => {
    const fresh = provenanceFor({ content: 'Peeled raw shrimp (1 lb)', description: 'for: m1' }, MEALS);
    expect(fresh).toMatchObject({ source: 'declared', perishable: true });
    const pantry = provenanceFor({ content: 'Kosher salt', description: 'for: m1' }, MEALS);
    expect(pantry).toMatchObject({ source: 'declared', perishable: false });
    const unknown = provenanceFor({ content: 'Zorbrix pouch', description: 'for: m1' }, MEALS);
    expect(unknown).toMatchObject({ source: 'declared', perishable: false });
  });

  test('an explicit flag still wins over the classifier', () => {
    expect(provenanceFor({ content: 'Peeled raw shrimp', description: 'for: m1 | perishable: false' }, MEALS).perishable).toBe(false);
    expect(provenanceFor({ content: 'Kosher salt', description: 'for: m1 | perishable: true' }, MEALS).perishable).toBe(true);
  });
});

// --- Matching against the meal's own description text, not only a parsed INGREDIENTS block ---
// Live data drove these: of 19 dated meals, only the 4 Dinners carry an INGREDIENTS block. The
// Breakfast, Lunch and Snack meals name what is in them in a prose paragraph, so matching only
// parsed ingredient lines left 11 of 15 grocery items with no meal and no date.
const prose = (raw) => ({ ok: false, ingredients: [], raw });

const PROSE_MEALS = [
  {
    id: 'p1',
    title: 'Lemon Chicken Quinoa Bowls',
    date: new Date(2026, 11, 3),
    recipe: prose('Lemon-Herb Chicken Quinoa Bowls\n567 kcal\n\nAbout 6 oz cooked chicken breast, 3/4 cup cooked quinoa, sliced Persian cucumber and 1/2 cup halved cherry tomatoes, olive oil.'),
  },
  {
    id: 'p2',
    title: 'Orchard Basil Prawns',
    date: new Date(2026, 11, 6),
    recipe: { ok: true, raw: 'whatever', ingredients: [{ name: 'Lime', qty: null }, { name: 'Basil leaves, torn', qty: null }] },
  },
];

test('an item named only in the description prose is still tied to that meal', () => {
  const p = inferProvenance('Persian cucumbers (8)', PROSE_MEALS);
  expect(p.source).toBe('inferred');
  expect(p.needs.map((n) => n.mealId)).toEqual(['p1']);
});

test('a plural item name matches a singular ingredient', () => {
  const p = inferProvenance('Limes (3)', PROSE_MEALS);
  expect(p.needs.map((n) => n.mealId)).toEqual(['p2']);
});

test('a singular item name matches a plural mention', () => {
  const p = inferProvenance('Cherry tomato', PROSE_MEALS);
  expect(p.needs.map((n) => n.mealId)).toEqual(['p1']);
});

test('the pantry gate still wins over a prose mention', () => {
  // "olive oil" appears in p1's prose, but a staple is never tied to a dated meal.
  const p = inferProvenance('Olive oil (1 bottle)', PROSE_MEALS);
  expect(p.source).toBe('none');
  expect(p.needs).toEqual([]);
});

test('plural tolerance does not match a longer word that merely starts the same', () => {
  const meals = [{ id: 'x1', title: 'Oatmeal', date: new Date(2026, 11, 3), recipe: prose('A bowl of oatmeal with oatcakes.') }];
  expect(inferProvenance('Oats', meals).needs).toEqual([]);
});
