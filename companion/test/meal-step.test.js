import { describe, expect, test, vi } from 'vitest';
import { renderStep } from '../src/views/meal.js';
import { parseRecipe } from '../src/recipe/parse.js';
import { FIXTURES } from './fixtures/recipes.js';

const mealOf = (text, over = {}) => ({ id: 'm1', content: 'Bean Tray Night', recipe: parseRecipe(text), ...over });
const draw = (index, text = FIXTURES.full, cb = {}) => {
  const el = document.createElement('div');
  renderStep(el, { meal: mealOf(text), index, onIndex: () => {}, onExit: () => {}, ...cb });
  return el;
};

const TWO_NEEDS = `Synthetic Pan Dish
Coastal · 500 kcal · 30 g protein · 10 g fat · 60 g carbs
Active 10 min · Total 20 min

INGREDIENTS
• Flat beans, trimmed — 12 oz
• Pearl couscous — 1 cup
• Flake salt

STEPS
1. Boil the couscous, then add the beans.
2. Season to taste.`;

describe('step mode', () => {
  test('shows the current step number, total and text', () => {
    const el = draw(2);
    expect(el.querySelector('[data-progress]').textContent).toBe('STEP 3 OF 4');
    expect(el.querySelector('[data-text]').textContent).toContain('Toss the beans with oil');
  });

  test('next advances the index through the callback', () => {
    const onIndex = vi.fn();
    const el = draw(2, FIXTURES.full, { onIndex });
    el.querySelector('[data-next]').click();
    expect(onIndex).toHaveBeenCalledWith(3);
  });

  test('back goes one step back, and is disabled at the first step', () => {
    const onIndex = vi.fn();
    const el = draw(2, FIXTURES.full, { onIndex });
    el.querySelector('[data-back]').click();
    expect(onIndex).toHaveBeenCalledWith(1);
    expect(draw(0).querySelector('[data-back]').disabled).toBe(true);
  });

  test('the last step labels its control as finishing and exits instead of advancing', () => {
    const onIndex = vi.fn();
    const onExit = vi.fn();
    const el = draw(3, FIXTURES.full, { onIndex, onExit });
    expect(el.querySelector('[data-next]').textContent).toMatch(/done/i);
    el.querySelector('[data-next]').click();
    expect(onIndex).not.toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  test('a middle step does not read as finishing', () => {
    expect(draw(1).querySelector('[data-next]').textContent).toMatch(/next/i);
  });

  test('shows only the ingredients that step names', () => {
    const el = draw(0, TWO_NEEDS);
    expect(el.querySelectorAll('[data-need]')).toHaveLength(2);
    expect(el.querySelector('[data-need]').textContent).toContain('Flat beans');
    expect(draw(1, TWO_NEEDS).querySelectorAll('[data-need]')).toHaveLength(0);
  });

  test('matches an ingredient by its main word, tolerant of plurals and descriptors', () => {
    const el = draw(2); // "the beans" names "Flat beans, trimmed"
    expect(el.querySelectorAll('[data-need]')).toHaveLength(1);
    expect(el.querySelector('[data-need]').textContent).toContain('12 oz');
    expect(draw(0).querySelector('[data-need]').textContent).toContain('Pearl couscous');
  });

  test('shows a per-eater note when the step carries one', () => {
    const el = draw(2);
    expect(el.querySelector('[data-eater]').textContent).toMatch(/smaller serving aside/i);
    expect(el.querySelector('[data-eater]').textContent).toContain('SMALL');
  });

  test('a step with no notes shows no note block, even when the recipe has variants', () => {
    const el = draw(0); // FIXTURES.full has SECOND and SMALL variants but step 1 carries no note
    expect(el.querySelector('[data-eater]')).toBeNull();
    expect(el.textContent).not.toMatch(/half the couscous/i);
  });

  test('a step with notes shows only its own, not the recipe-level variants', () => {
    const el = draw(2);
    expect(el.querySelectorAll('[data-eater]')).toHaveLength(1);
    expect(el.textContent).not.toMatch(/half the couscous/i);
  });

  test('a step with no eater note and no variant shows neither', () => {
    expect(draw(0, TWO_NEEDS).querySelector('[data-eater]')).toBeNull();
  });

  test('an index past the end clamps to the last step; below zero to the first', () => {
    expect(draw(99).querySelector('[data-progress]').textContent).toBe('STEP 4 OF 4');
    expect(draw(-5).querySelector('[data-progress]').textContent).toBe('STEP 1 OF 4');
    expect(draw(Number.NaN).querySelector('[data-progress]').textContent).toBe('STEP 1 OF 4');
  });

  test('exit calls the callback', () => {
    const onExit = vi.fn();
    draw(1, FIXTURES.full, { onExit }).querySelector('[data-exit]').click();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  test('markup in a step, note, variant or ingredient is not executed', () => {
    const evil = `<img src=x onerror=alert(1)>Dish
Coastal · 1 kcal · 1 g protein · 1 g fat · 1 g carbs
Active 1 min · Total 2 min

INGREDIENTS
• <script>alert(2)</script> — <b>1</b>

STEPS
1. Do <svg onload=alert(3)> it with the <script>alert(2)</script>. SECOND: <iframe src=x></iframe>

SECOND: <iframe src=x></iframe>
SMALL: <u>x</u>`;
    const el = draw(0, evil);
    expect(el.querySelector('img, script, svg, iframe, b, u')).toBeNull();
    expect(el.querySelector('[data-text]').textContent).toContain('<svg onload=alert(3)>');
    expect(el.querySelector('[data-need]').textContent).toContain('<script>alert(2)</script>');
    expect(el.querySelector('[data-eater]').textContent).toContain('<iframe');
  });

  test('an unparseable recipe renders nothing to step through', () => {
    const el = document.createElement('div');
    renderStep(el, { meal: mealOf('just some text'), index: 0, onIndex: () => {}, onExit: () => {} });
    expect(el.querySelector('[data-next]')).toBeNull();
  });
});

// D1: the aria-live progress region and the clicked button are both destroyed and recreated on every
// step, so screen readers announced nothing and focus dropped to <body> mid-recipe.
describe('focus survives a step change', () => {
  const mounted = (index, cb = {}) => {
    const el = document.createElement('div');
    document.body.replaceChildren(el);
    renderStep(el, { meal: mealOf(FIXTURES.full), index, onIndex: () => {}, onExit: () => {}, ...cb });
    return el;
  };

  test('the forward control holds focus after each render', () => {
    const el = mounted(1);
    expect(document.activeElement).toBe(el.querySelector('[data-next]'));
  });

  test('advancing a step puts focus on the new forward control, not on the body', () => {
    const el = document.createElement('div');
    document.body.replaceChildren(el);
    let at = 0;
    const show = () => renderStep(el, { meal: mealOf(FIXTURES.full), index: at, onIndex: (i) => { at = i; show(); }, onExit: () => {} });
    show();
    el.querySelector('[data-next]').click();
    expect(el.querySelector('[data-progress]').textContent).toBe('STEP 2 OF 4');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(el.querySelector('[data-next]'));
  });

  test('the last step focuses its Done control', () => {
    const el = mounted(3);
    expect(document.activeElement.textContent).toMatch(/done/i);
  });
});
