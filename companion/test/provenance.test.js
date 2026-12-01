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
