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
    expect(classify('Cantaloupe')).not.toBe('pantry');
  });
});
