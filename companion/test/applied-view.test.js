import { describe, expect, test } from 'vitest';
import { renderApplied } from '../src/views/applied.js';

const D = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const entry = (mealId, title, date = null) => ({ mealId, title, date });
// Shaped like applyRepair's result, so a change to that shape shows up here.
const outcome = (fields) => ({ blocked: false, refused: false, applied: [], failed: [], collisions: [], unknown: [], planPublished: false, planReason: null, ...fields });

const draw = (result, said = 'Harbour Bean Tray is not happening') => {
  const el = document.createElement('div');
  renderApplied(el, { said, result });
  return el;
};

describe('the applied-repair screen', () => {
  test('names what landed, and says to run the Mac sync to record it', () => {
    const el = draw(outcome({ applied: [entry('tue', 'Harbour Bean Tray', D('2026-12-02')), entry('wed', 'Flatbread Night')], planReason: 'no-endpoint' }));
    expect(el.querySelector('[data-said]').textContent).toBe('Harbour Bean Tray is not happening');
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Harbour Bean Tray, Flatbread Night/);
    expect(el.querySelector('[data-plan-unpublished]').textContent).toMatch(/run \/meal-change sync on the Mac/i);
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

  // A write that was sent and never answered for. The screen may not claim it landed and may not
  // claim it did not: either is a false statement about a shared household list.
  describe('a write we did not hear back about', () => {
    test('is reported as may-or-may-not, and sends the owner to look', () => {
      const el = draw(outcome({ unknown: [entry('tue', 'Harbour Bean Tray', D('2026-12-02'))], planReason: 'nothing-applied' }));
      const note = el.querySelector('[data-unknown]').textContent;
      expect(note).toMatch(/Harbour Bean Tray/);
      expect(note).toMatch(/may or may not/i);
      expect(note).toMatch(/Todoist/);
      expect(el.querySelector('[data-failed]')).toBeNull();
      expect(el.querySelector('[data-collisions]')).toBeNull();
    });

    test('is never counted as nothing having changed', () => {
      const el = draw(outcome({ unknown: [entry('tue', 'Harbour Bean Tray')], planReason: 'nothing-applied' }));
      expect(el.querySelector('[data-applied-list]').textContent).not.toMatch(/Nothing was changed in Todoist/i);
    });

    test('is never counted as having changed either', () => {
      const el = draw(outcome({ unknown: [entry('tue', 'Harbour Bean Tray')], planReason: 'nothing-applied' }));
      expect(el.querySelector('[data-applied-list]').textContent).not.toMatch(/^Changed in Todoist/);
    });

    test('a run with no unknowns still says plainly that nothing was changed', () => {
      const el = draw(outcome({ collisions: [entry('tue', 'T')], planReason: 'nothing-applied' }));
      expect(el.querySelector('[data-applied-list]').textContent).toMatch(/Nothing was changed in Todoist/i);
      expect(el.querySelector('[data-unknown]')).toBeNull();
    });

    test('a planner write we did not hear back about does not claim the planner was not told', () => {
      const el = draw(outcome({ applied: [entry('tue', 'T', D('2026-12-02'))], planReason: 'timeout' }));
      const note = el.querySelector('[data-plan-unpublished]').textContent;
      expect(note).toMatch(/may or may not/i);
      expect(note).not.toMatch(/has not been updated/i);
    });
  });

  // write.js answers 'invalid' for input it refused itself and 'rejected' for a write Todoist
  // refused, and applyRepair answers 'bad-entry' for an entry it would not send. Telling the owner
  // to "check these in Todoist" is false for the ones Todoist never saw.
  describe('a write that failed', () => {
    test('one Todoist refused sends the owner to check it there', () => {
      const el = draw(outcome({ failed: [{ ...entry('tue', 'Harbour Bean Tray'), reason: 'rejected' }] }));
      const note = el.querySelector('[data-failed]').textContent;
      expect(note).toMatch(/Harbour Bean Tray/);
      expect(note).toMatch(/check these in Todoist/i);
    });

    test('one this app refused before sending says nothing reached Todoist', () => {
      for (const reason of ['bad-entry', 'invalid']) {
        const el = draw(outcome({ failed: [{ ...entry('tue', 'Harbour Bean Tray'), reason }] }));
        const note = el.querySelector('[data-failed]').textContent;
        expect(note, reason).toMatch(/Harbour Bean Tray/);
        expect(note, reason).toMatch(/nothing about it reached Todoist/i);
        expect(note, reason).not.toMatch(/check these in Todoist/i);
      }
    });

    test('a run with both names each on the right side of the line', () => {
      const el = draw(outcome({ failed: [
        { ...entry('tue', 'Harbour Bean Tray'), reason: 'rejected' },
        { ...entry('wed', 'Flatbread Night'), reason: 'bad-entry' },
      ] }));
      const note = el.querySelector('[data-failed]').textContent;
      expect(note).toMatch(/Harbour Bean Tray\. Nothing was tried again; check these in Todoist\./);
      expect(note).toMatch(/nothing about it reached Todoist: Flatbread Night/i);
    });
  });

  test('a title carrying markup is shown as text, not as markup', () => {
    const el = draw(outcome({ applied: [entry('tue', '<img src=x onerror=alert(1)>')] }));
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('[data-applied-list]').textContent).toMatch(/<img src=x/);
  });

  // The only control on the screen that reports a real write to a shared list. It had no class, and
  // base.css has no generic `button` rule, so it rendered at the browser default -- well under the
  // app's --tap target, which every other control in the app meets.
  test('the way back is styled like a control of this app, not a browser default', () => {
    const el = draw(outcome({ applied: [entry('tue', 'T')] }));
    expect(el.querySelector('[data-back]').className).toBe('replan-back');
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
