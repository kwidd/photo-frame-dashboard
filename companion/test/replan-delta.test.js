import { describe, expect, test } from 'vitest';
import { deltaFor } from '../src/replan/delta.js';
import { repairFor } from '../src/replan/repair.js';

const D = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dinner = (id, title, date, makes = null, usesLeftoversFrom = null) =>
  ({ id, title, content: title, date: D(date), recipe: { makes, usesLeftoversFrom }, sectionName: 'Dinner' });

// today = Tue 2026-12-01. Skipping Tuesday shifts Tuesday and Wednesday a night later, and Thursday,
// the last dinner, loses its night. Monday is already past, so it is untouched.
const WEEK = [
  dinner('mon', 'Mushroom pasta', '2026-11-30'),
  dinner('tue', 'Tikka cook', '2026-12-01', 'Makes two dinners: tonight plus Wednesday'),
  dinner('wed', 'Tikka stew', '2026-12-02', null, 'Tikka cook'),
  dinner('thu', 'Sheet pan salmon', '2026-12-03'),
];
const R = repairFor({ meals: WEEK, changedId: 'tue', today: D('2026-12-01') });

const task = (id, content, forIds) => ({ id, content, description: forIds ? `for: ${forIds}` : '' });
const TASKS = [
  task('gChicken', 'Chicken thighs', 'tue'),
  task('gBeef', 'Salmon fillets', 'thu'),
  task('gPasta', 'Mushrooms', 'mon'),
  task('gBoth', 'Yoghurt', 'thu, mon'),
];
const none = { has: () => false };
const all = (d) => [...d.stillNeeded, ...d.strandedBought, ...d.movedLater].map((i) => i.id);

describe('deltaFor', () => {
  test('an item for a held meal that was already ticked is reported as stranded', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: (id) => id === 'gBeef' } });
    expect(d.strandedBought).toEqual([{ id: 'gBeef', name: 'Salmon fillets', mealTitle: 'Sheet pan salmon' }]);
    expect(d.movedLater.map((i) => i.id)).not.toContain('gBeef');
  });

  test('an item for a held meal that was not ticked moves to a later week', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: none });
    expect(d.movedLater.map((i) => i.id)).toEqual(['gBeef']);
  });

  test('an item for a merely moved meal is still needed, not moved later', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: none });
    expect(d.stillNeeded).toContainEqual({ id: 'gChicken', name: 'Chicken thighs', mealTitle: 'Tikka cook' });
  });

  test('a moved meal stays needed even when its item was already ticked', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: () => true } });
    expect(d.stillNeeded.map((i) => i.id)).toContain('gChicken');
  });

  test('an item for an untouched night is in no bucket', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: none });
    expect(all(d)).not.toContain('gPasta');
  });

  test('an item for a held meal and an untouched meal is still needed, unlike one for the untouched meal alone', () => {
    const d = deltaFor({ repair: R, tasks: TASKS, meals: WEEK, queue: { has: () => true } });
    expect(d.stillNeeded).toContainEqual({ id: 'gBoth', name: 'Yoghurt', mealTitle: 'Mushroom pasta' });
    expect([...d.strandedBought, ...d.movedLater].map((i) => i.id)).not.toContain('gBoth');
    expect(all(d)).not.toContain('gPasta');
  });

  test('an item for a held meal and a moved meal is still needed, not stranded or deferred', () => {
    const t = [task('gMix', 'Spinach', 'tue, thu')];
    for (const has of [() => true, () => false]) {
      const d = deltaFor({ repair: R, tasks: t, meals: WEEK, queue: { has } });
      expect(d.stillNeeded).toEqual([{ id: 'gMix', name: 'Spinach', mealTitle: 'Tikka cook' }]);
      expect([...d.strandedBought, ...d.movedLater]).toEqual([]);
    }
  });

  test('a pantry item is in no bucket, since it was never tied to a night', () => {
    const d = deltaFor({ repair: R, tasks: [...TASKS, { id: 'gSalt', content: 'Kosher salt', description: '' }], meals: WEEK, queue: none });
    expect(all(d)).not.toContain('gSalt');
  });

  test('an item listed twice for the same meals appears once', () => {
    const d = deltaFor({ repair: R, tasks: [TASKS[0], TASKS[0]], meals: WEEK, queue: none });
    expect(d.stillNeeded).toHaveLength(1);
  });

  test('nothing throws on hostile input', () => {
    expect(() => deltaFor({})).not.toThrow();
    expect(() => deltaFor()).not.toThrow();
    expect(deltaFor({})).toEqual({ stillNeeded: [], strandedBought: [], movedLater: [] });
    const bad = deltaFor({ repair: R, tasks: [null, 5, { content: 'x' }, { id: 'q', content: 7 }], meals: 'no', queue: null });
    expect(bad).toEqual({ stillNeeded: [], strandedBought: [], movedLater: [] });
  });
});
