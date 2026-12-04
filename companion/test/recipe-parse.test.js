import { describe, expect, test } from 'vitest';
import { parseRecipe } from '../src/recipe/parse.js';
import { FIXTURES } from './fixtures/recipes.js';

describe('parseRecipe', () => {
  test('parses the nutrition line into numbers', () => {
    const r = parseRecipe(FIXTURES.full);
    expect(r.meta).toEqual({ cuisine: 'Coastal', kcal: 640, protein: 58, fat: 16, carbs: 70 });
  });

  test('parses timing', () => {
    expect(parseRecipe(FIXTURES.full).timing).toEqual({ activeMin: 20, totalMin: 35 });
  });

  test('splits ingredients on the em dash into name and quantity', () => {
    const r = parseRecipe(FIXTURES.full);
    expect(r.ingredients).toContainEqual({ name: 'Flat beans, trimmed', qty: '12 oz' });
  });

  test('an ingredient with no dash keeps a null quantity, and a hyphen does not split', () => {
    const r = parseRecipe(FIXTURES.full);
    expect(r.ingredients).toContainEqual({ name: 'Flake salt', qty: null });
    expect(r.ingredients).toContainEqual({ name: 'Oil-packed anchovies, minced', qty: '4' });
  });

  test('numbers the steps from one and keeps their text', () => {
    const r = parseRecipe(FIXTURES.full);
    expect(r.steps.map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(r.steps[1].text).toMatch(/^Heat the oven/);
  });

  test('lifts a per-eater sentence out of the step that carries it', () => {
    const r = parseRecipe(FIXTURES.full);
    expect(r.steps[2].eaterNotes).toEqual([{ eater: 'SMALL', text: 'Set a smaller serving aside before adding the sauce.' }]);
    expect(r.steps[2].text).toBe('Toss the beans with oil. Sauce the rest.');
  });

  test('collects recipe-level variant paragraphs', () => {
    expect(parseRecipe(FIXTURES.full).variants.map((v) => v.eater)).toEqual(['SECOND', 'SMALL']);
  });

  test('captures the chain lines verbatim', () => {
    expect(parseRecipe(FIXTURES.cooksDouble).makes).toBe('2 dinners tonight plus beans for Thursday’s pie');
    expect(parseRecipe(FIXTURES.remix).usesLeftoversFrom).toBe('Harbour Bean Tray');
  });

  test('a description in a foreign format is not ok and keeps its raw text', () => {
    const r = parseRecipe(FIXTURES.urlFirst);
    expect(r.ok).toBe(false);
    expect(r.steps).toEqual([]);
    expect(r.raw).toBe(FIXTURES.urlFirst);
    expect(r.problems).toContain('no INGREDIENTS block');
  });

  test('a web-sourced recipe with headings but no nutrition line is ok, with no URL title', () => {
    const r = parseRecipe('https://example.com/x\nServes 2\n\nINGREDIENTS\n• 1 pear\n\nSTEPS\n1. Slice.');
    expect(r.ok).toBe(true);
    expect(r.title).toBeNull();
    expect(r.problems).toEqual(expect.arrayContaining(['no title line', 'no nutrition line']));
  });

  test('blank lines inside INGREDIENTS and STEPS do not truncate the blocks', () => {
    const r = parseRecipe(FIXTURES.spaced);
    expect(r.ok).toBe(true);
    expect(r.ingredients.map((i) => i.name)).toEqual(['Pears', 'Sourdough', 'Honey']);
    expect(r.steps.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(r.variants.map((v) => v.eater)).toEqual(['SMALL']);
  });

  test('lifts mixed-case step notes that match a keyword the recipe declares', () => {
    const r = parseRecipe(FIXTURES.mixedCase);
    expect(r.steps[0].eaterNotes).toEqual([{ eater: 'SMALL', text: 'spoon out a smaller serving before the sauce.' }]);
    expect(r.steps[0].text).toBe('Cook the rice. Sauce the rest.');
    expect(r.steps[1].eaterNotes).toEqual([{ eater: 'SECOND', text: 'add extra greens.' }]);
  });

  test('an empty description is not ok and does not throw', () => {
    const r = parseRecipe(FIXTURES.empty);
    expect(r.ok).toBe(false);
    expect(r.raw).toBe('');
  });
});

// A1: nothing after the STEPS block may vanish. A closing note about textures or allergens is the
// worst thing this app can lose, so every tail line is either a variant, a variant's continuation,
// or a closing note the reading view renders -- and anything the format does not describe is
// reported as a problem.
describe('the tail after the steps', () => {
  test('closing prose is kept as closing notes, not discarded', () => {
    const r = parseRecipe(FIXTURES.full + '\nServe with the sauce on the side.');
    expect(r.closingNotes).toEqual([
      '(Check textures and allergens before serving.)',
      'Serve with the sauce on the side.',
    ]);
    expect(r.variants.map((v) => v.eater)).toEqual(['SECOND', 'SMALL']);
    expect(r.problems.join(' ')).toMatch(/closing notes/i);
  });

  test('a step continuation after a blank line is kept, not dropped', () => {
    const text = `Dish
Coastal · 1 kcal · 1 g protein · 1 g fat · 1 g carbs
Active 1 min · Total 2 min

INGREDIENTS
• Rice — 1 cup

STEPS
1. Cook the rice.

until the water has gone.`;
    const r = parseRecipe(text);
    expect(r.closingNotes).toEqual(['until the water has gone.']);
    expect(r.problems.join(' ')).toMatch(/closing notes/i);
  });

  test('a wrapped variant paragraph keeps its continuation', () => {
    const text = `Dish
Coastal · 1 kcal · 1 g protein · 1 g fat · 1 g carbs
Active 1 min · Total 2 min

INGREDIENTS
• Rice — 1 cup

STEPS
1. Cook the rice.

SECOND: Use half the rice
and add a handful of extra greens.
SMALL: A smaller serving.`;
    const r = parseRecipe(text);
    expect(r.variants).toEqual([
      { eater: 'SECOND', text: 'Use half the rice and add a handful of extra greens.' },
      { eater: 'SMALL', text: 'A smaller serving.' },
    ]);
    expect(r.closingNotes).toEqual([]);
  });

  test('a recipe whose tail is variants only reports no closing-note problem', () => {
    const r = parseRecipe(FIXTURES.mixedCase);
    expect(r.closingNotes).toEqual([]);
    expect(r.problems.join(' ')).not.toMatch(/closing notes/i);
  });
});

// B4: the empty-block problem used to be suppressed whenever any other problem existed.
test('an empty INGREDIENTS block is reported even alongside other problems', () => {
  const r = parseRecipe('INGREDIENTS\n\nSTEPS\n1. Cook.');
  expect(r.problems).toContain('empty INGREDIENTS or STEPS block');
  expect(r.problems).toContain('no title line');
});
