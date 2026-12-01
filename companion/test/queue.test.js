import { test, expect, beforeEach } from 'vitest';
import * as queue from '../src/store/queue.js';

beforeEach(() => localStorage.clear());

test('adding then listing returns the op with a timestamp', () => {
  queue.add({ taskId: 't1', op: 'check' });
  expect(queue.list()).toEqual([{ taskId: 't1', op: 'check', at: expect.any(Number) }]);
});

test('adding the same task twice keeps one entry with the latest op', () => {
  queue.add({ taskId: 't1', op: 'check' });
  queue.add({ taskId: 't1', op: 'uncheck' });
  expect(queue.list()).toHaveLength(1);
  expect(queue.list()[0].op).toBe('uncheck');
});

test('has reports membership', () => {
  queue.add({ taskId: 't1', op: 'check' });
  expect(queue.has('t1')).toBe(true);
  queue.remove('t1');
  expect(queue.has('t1')).toBe(false);
});

test('ageMs reports the oldest entry so the UI can warn about unsynced checks', () => {
  queue.add({ taskId: 't1', op: 'check' });
  expect(queue.ageMs(Date.now() + 60000)).toBeGreaterThanOrEqual(60000);
});

test('ageMs measures the oldest entry, not the newest', () => {
  localStorage.setItem('companion.queue', JSON.stringify({ value: [
    { taskId: 'old', op: 'check', at: 1000 },
    { taskId: 'new', op: 'check', at: 9000 },
  ], savedAt: 9000 }));
  expect(queue.ageMs(11000)).toBe(10000);
});

test('ageMs is null on an empty queue', () => {
  expect(queue.ageMs(Date.now())).toBeNull();
});

test('an evicted queue reads as empty rather than throwing', () => {
  queue.add({ taskId: 't1', op: 'check' });
  localStorage.clear();
  expect(queue.list()).toEqual([]);
  expect(queue.has('t1')).toBe(false);
  expect(queue.ageMs(Date.now())).toBeNull();
});
