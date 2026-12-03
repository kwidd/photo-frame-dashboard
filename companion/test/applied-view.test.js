import { describe, expect, test } from 'vitest';
import { renderApplied } from '../src/views/applied.js';

const D = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const entry = (mealId, title, date = null) => ({ mealId, title, date });
// Shaped like applyRepair's result, so a change to that shape shows up here.
const outcome = (fields) => ({ blocked: false, refused: false, applied: [], failed: [], collisions: [], planPublished: false, planReason: null, ...fields });

const draw = (result, said = 'Harbour Bean Tray is not happening') => {
  const el = document.createElement('div');
  renderApplied(el, { said, result });
  return el;
};

describe('the applied-repair screen', () => {
  test('names what landed, and says the planner has not been told', () => {
    const el = draw(outcome({ applied: [entry('tue', 'Harbour Bean Tray', D('2026-12-02')), entry('wed', 'Flatbread Night')], planReason: 'no-endpoint' }));
    expect(el.querySelector('[data-said]').textContent).toBe('Harbour Bean Tray is not happening');
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night/);
    expect(el.querySelector('[data-plan-unpublished]').textContent).toMatch(/planner has not been updated/i);
  });

  test('a published plan says nothing about the planner at all', () => {
    const el = draw(outcome({ applied: [entry('tue', 'Harbour Bean Tray')], planPublished: true }));
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
  });

  // The screen's only job is to report truthfully what happened to a shared list, so it must never
  // say a Todoist change stands when none does.
  test('a run where every write collided claims no Todoist change and no planner write', () => {
    const el = draw(outcome({ collisions: [entry('tue', 'Harbour Bean Tray'), entry('wed', 'Flatbread Night')], planReason: 'nothing-applied' }));
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(el.querySelector('[data-collisions]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night/);
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
    expect(el.textContent).not.toMatch(/Todoist change stands/i);
  });

  test('a run where every write failed claims no Todoist change and no planner write', () => {
    const el = draw(outcome({ failed: [{ ...entry('tue', 'Harbour Bean Tray'), reason: 'rejected' }], planReason: 'nothing-applied' }));
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
    expect(el.querySelector('[data-failed]').textContent).toMatch(/Harbour Bean Tray/);
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
    expect(el.textContent).not.toMatch(/Todoist change stands/i);
  });

  test('a partial run names both sides and, when the plan went out, mentions no planner problem', () => {
    const el = draw(outcome({
      applied: [entry('tue', 'Harbour Bean Tray', D('2026-12-02'))],
      failed: [{ ...entry('wed', 'Flatbread Night'), reason: 'rejected' }],
      planPublished: true,
    }));
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray/);
    expect(el.querySelector('[data-failed]').textContent).toMatch(/Flatbread Night/);
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
  });

  test('a blocked run says nothing was changed, and claims no outcome in Todoist', () => {
    const el = draw(outcome({ blocked: true, planReason: 'blocked' }));
    expect(el.querySelector('[data-nothing-changed]').textContent).toMatch(/not allowed to change/i);
    expect(el.querySelector('[data-applied-list]')).toBeNull();
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
  });

  // A malformed entry is refused locally before any request, so it can be the one thing to report
  // even on a run the guard stopped.
  test('a blocked run still names an entry it refused on its own', () => {
    const el = draw(outcome({ blocked: true, failed: [{ ...entry('tue', 'Harbour Bean Tray'), reason: 'bad-entry' }], planReason: 'blocked' }));
    expect(el.querySelector('[data-nothing-changed]')).not.toBeNull();
    expect(el.querySelector('[data-failed]').textContent).toMatch(/Harbour Bean Tray/);
  });

  test('a refused repair says it cannot be applied and nothing changed', () => {
    const el = draw(outcome({ refused: true, planReason: 'repair-not-ok' }));
    expect(el.querySelector('[data-nothing-changed]').textContent).toMatch(/cannot be applied/i);
    expect(el.querySelector('[data-plan-unpublished]')).toBeNull();
  });

  test('a title carrying markup is shown as text, not as markup', () => {
    const el = draw(outcome({ applied: [entry('tue', '<img src=x onerror=alert(1)>')] }));
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/<img src=x/);
  });

  test('the way back is a reported choice, not a navigation the view makes', () => {
    const el = document.createElement('div');
    let backs = 0;
    renderApplied(el, { said: 'x', result: outcome({ applied: [entry('tue', 'T')] }), onBack: () => { backs += 1; } });
    el.querySelector('[data-back]').click();
    expect(backs).toBe(1);
  });

  test('an entry with no title is described, never printed as "undefined"', () => {
    const el = draw(outcome({ failed: [{ mealId: 'tue', date: null, reason: 'bad-entry' }] }));
    expect(el.querySelector('[data-failed]').textContent).not.toMatch(/undefined/);
    expect(el.querySelector('[data-failed]').textContent).toMatch(/unnamed dinner/i);
  });

  test('a junk result renders a screen rather than throwing', () => {
    for (const result of [undefined, null, 'nope', {}]) {
      const el = document.createElement('div');
      expect(() => renderApplied(el, { said: 'x', result })).not.toThrow();
      expect(el.querySelector('[data-back]')).not.toBeNull();
    }
  });
});
