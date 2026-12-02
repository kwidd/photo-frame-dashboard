import { beforeEach, describe, expect, test, vi } from 'vitest';
import { renderReading, resetGathered } from '../src/views/meal.js';
import { parseRecipe } from '../src/recipe/parse.js';
import { FIXTURES } from './fixtures/recipes.js';

const mealOf = (text, over = {}) => ({ id: 'm1', content: 'Bean Tray Night', title: 'Bean Tray Night', date: new Date(2026, 11, 1), sectionName: 'Dinner', recipe: parseRecipe(text), ...over });
let el;
beforeEach(() => { resetGathered(); el = document.createElement('div'); });

describe('reading view', () => {
  test('shows title, nutrition and timing', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    expect(el.querySelector('h1').textContent).toBe('Harbour Bean Tray with Lemon Couscous');
    expect(el.textContent).toMatch(/640 kcal/);
    expect(el.textContent).toMatch(/35 min/);
  });

  test('lists every ingredient with its quantity', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    const rows = el.querySelectorAll('[data-ing]');
    expect(rows).toHaveLength(5);
    expect(rows[0].textContent).toContain('12 oz');
    expect(rows[0].tagName).toBe('BUTTON');
  });

  test('ticking an ingredient marks it gathered and updates the counter', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    expect(el.querySelector('[data-gathered]').textContent).toMatch(/0 of 5/);
    const first = el.querySelector('[data-ing]');
    expect(first.getAttribute('aria-pressed')).toBe('false');
    first.click();
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-gathered]').textContent).toMatch(/1 of 5/);
    first.click();
    expect(el.querySelector('[data-gathered]').textContent).toMatch(/0 of 5/);
  });

  test('ticks never touch storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    el.querySelector('[data-ing]').click();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('lists every step in order, with per-eater notes', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    const steps = el.querySelectorAll('[data-step]');
    expect(steps).toHaveLength(4);
    expect(steps[0].textContent).toContain('Rinse the couscous');
    expect(steps[3].textContent).toContain('Roast 15 minutes');
    expect(steps[2].textContent).toContain('smaller serving aside');
  });

  test('renders each recipe-level variant as its own block', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    const v = el.querySelectorAll('[data-variant]');
    expect(v).toHaveLength(2);
    expect(v[0].textContent).toContain('SECOND');
  });

  test('start cooking calls the callback', () => {
    const onStartCooking = vi.fn();
    renderReading(el, { meal: mealOf(FIXTURES.full), onStartCooking });
    el.querySelector('[data-start]').click();
    expect(onStartCooking).toHaveBeenCalledTimes(1);
  });

  test('a chain source shows what depends on it', () => {
    const dep = { id: 'm2', title: 'Thursday Bean Pie', date: new Date(2026, 11, 3) };
    renderReading(el, { meal: mealOf(FIXTURES.cooksDouble), dependents: [dep] });
    expect(el.querySelector('[data-chain]').textContent).toMatch(/Thursday/);
  });

  test('a leftovers recipe says where it draws from', () => {
    renderReading(el, { meal: mealOf(FIXTURES.remix) });
    expect(el.textContent).toContain('Harbour Bean Tray');
  });
});

describe('gathered ticks across repaints', () => {
  test('survive a re-render of the same meal but not a different meal', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full, { id: 'keep' }) });
    el.querySelectorAll('[data-ing]')[1].click();
    renderReading(el, { meal: mealOf(FIXTURES.full, { id: 'keep' }) });
    expect(el.querySelectorAll('[data-ing]')[1].getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-gathered]').textContent).toMatch(/1 of 5/);
    renderReading(el, { meal: mealOf(FIXTURES.full, { id: 'other' }) });
    expect(el.querySelector('[data-gathered]').textContent).toMatch(/0 of 5/);
  });
});

describe('bad dates', () => {
  test('a missing or invalid dependent date does not blank the view', () => {
    const deps = [{ title: 'A', date: undefined }, { title: 'B', date: new Date('x') }];
    renderReading(el, { meal: mealOf(FIXTURES.cooksDouble), dependents: deps });
    expect(el.querySelector('h1')).not.toBeNull();
    expect(el.querySelectorAll('[data-chain]')).toHaveLength(2);
  });
});

describe('title', () => {
  test('falls back to the task name when the recipe has no title (web-sourced)', () => {
    const meal = mealOf(FIXTURES.urlFirst);
    expect(meal.recipe.title).toBeNull();
    renderReading(el, { meal });
    expect(el.querySelector('h1').textContent).toBe('Bean Tray Night');
    expect(el.querySelector('h1').textContent).not.toMatch(/https?:/);
  });

  test('never renders a URL as the heading even if one is supplied as the title', () => {
    const meal = mealOf(FIXTURES.full);
    meal.recipe = { ...meal.recipe, title: 'https://example.com/x' };
    renderReading(el, { meal });
    expect(el.querySelector('h1').textContent).toBe('Bean Tray Night');
  });
});

describe('unparseable recipe', () => {
  test('shows its raw text and no ingredient list', () => {
    renderReading(el, { meal: mealOf(FIXTURES.urlFirst) });
    expect(el.querySelector('[data-raw]').textContent).toContain('Serves 2');
    expect(el.querySelectorAll('[data-ing]')).toHaveLength(0);
    expect(el.querySelectorAll('[data-step]')).toHaveLength(0);
  });

  test('hides the start-cooking control even when a callback is given', () => {
    renderReading(el, { meal: mealOf(FIXTURES.urlFirst), onStartCooking: () => {} });
    expect(el.querySelector('[data-start]')).toBeNull();
  });
});

describe('safety and accessibility', () => {
  test('markup in a recipe is not executed', () => {
    const evil = `<img src=x onerror=alert(1)>Dish
Coastal · 1 kcal · 1 g protein · 1 g fat · 1 g carbs
Active 1 min · Total 2 min

INGREDIENTS
• <script>alert(2)</script> — <b>1</b>

STEPS
1. Do <svg onload=alert(3)> it.

SECOND: <iframe src=x></iframe>`;
    renderReading(el, { meal: mealOf(evil, { content: '<u>name</u>' }) });
    expect(el.querySelector('img, script, iframe, b, u, svg[onload]')).toBeNull();
    expect(el.textContent).toContain('<script>alert(2)</script>');
    // the unparseable branch shows raw text and must escape too
    renderReading(el, { meal: mealOf('<img src=x onerror=alert(4)>\nnot a recipe', { content: '<u>name</u>' }) });
    expect(el.querySelector('img, u')).toBeNull();
    expect(el.querySelector('[data-raw]').textContent).toContain('<img src=x');
  });

  test('ticks are pressable buttons, icon-only controls are labelled, decorative svg is hidden', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full), onStartCooking: () => {} });
    for (const b of el.querySelectorAll('[data-ing]')) {
      expect(b.tagName).toBe('BUTTON');
      expect(b.getAttribute('type')).toBe('button');
      expect(b.hasAttribute('aria-pressed')).toBe(true);
    }
    for (const svg of el.querySelectorAll('svg')) expect(svg.getAttribute('aria-hidden')).toBe('true');
    for (const b of el.querySelectorAll('button, a')) expect(b.textContent.trim() || b.getAttribute('aria-label')).toBeTruthy();
  });

  test('meal.css applies --tap to the controls', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${process.cwd()}/src/css/meal.css`, 'utf8');
    for (const sel of ['.ing', '.start', '.back']) {
      const rule = css.split('}').find((r) => r.includes(sel + ' ') || r.includes(sel + ','));
      expect(rule, sel).toMatch(/min-height:\s*var\(--tap\)/);
    }
  });
});

// A1: a closing note about textures or allergens must reach the screen.
describe('closing notes', () => {
  test('trailing prose after the variants is rendered', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full) });
    const notes = el.querySelectorAll('[data-closing] p');
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe('(Check textures and allergens before serving.)');
  });

  test('a recipe with no closing notes renders no closing section', () => {
    renderReading(el, { meal: mealOf(FIXTURES.mixedCase) });
    expect(el.querySelector('[data-closing]')).toBeNull();
  });

  test('markup in a closing note is escaped', () => {
    renderReading(el, { meal: mealOf(FIXTURES.full + '\n<img src=x onerror=alert(1)>') });
    expect(el.querySelector('[data-closing] img')).toBeNull();
    expect(el.querySelector('[data-closing]').textContent).toContain('<img src=x');
  });

  test('a meal object with no closingNotes field does not break the view', () => {
    const meal = mealOf(FIXTURES.full);
    delete meal.recipe.closingNotes;
    expect(() => renderReading(el, { meal })).not.toThrow();
    expect(el.querySelector('[data-closing]')).toBeNull();
  });
});

// B4: the raw fallback has to say why it looks different and that step mode is gone.
describe('the raw fallback explains itself', () => {
  test('says the recipe is not in the usual format and that step mode is unavailable', () => {
    renderReading(el, { meal: mealOf(FIXTURES.urlFirst), onStartCooking: () => {} });
    const why = el.querySelector('[data-raw-why]');
    expect(why).not.toBeNull();
    expect(why.textContent).toMatch(/format/i);
    expect(why.textContent).toMatch(/step/i);
  });
});
