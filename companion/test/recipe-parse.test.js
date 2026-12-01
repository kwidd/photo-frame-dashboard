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
