import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import * as queue from '../src/store/queue.js';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const refuseWrites = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
  throw new DOMException('full', 'QuotaExceededError');
});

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

test('add and remove return true when storage accepts the write', () => {
  expect(queue.add({ taskId: 't1', op: 'check' })).toBe(true);
  expect(queue.remove('t1')).toBe(true);
});

test('add returns false, does not throw, and stores nothing when storage refuses', () => {
  refuseWrites();
  expect(queue.add({ taskId: 't1', op: 'check' })).toBe(false);
  expect(queue.list()).toEqual([]);
});

test('remove returns false and the entry survives when storage refuses', () => {
  queue.add({ taskId: 't1', op: 'check' });
  refuseWrites();
  expect(queue.remove('t1')).toBe(false);
  expect(queue.has('t1')).toBe(true);
});

// A2: a corrupt entry must not make `has` throw. The shell calls it from a click listener, where an
// exception escapes and the shop stops responding to taps with no way back but clearing site data.
test('a non-object entry is filtered out of the queue rather than poisoning it', () => {
  localStorage.setItem('companion.queue', JSON.stringify({ value: [null], savedAt: 1 }));
  expect(queue.list()).toEqual([]);
  expect(() => queue.has('t1')).not.toThrow();
  expect(queue.has('t1')).toBe(false);
  expect(queue.ageMs(Date.now())).toBeNull();
});

test('a mixed queue keeps only the entries with a string taskId', () => {
  localStorage.setItem('companion.queue', JSON.stringify({ value: [
    null, 7, 'x', [], { op: 'check', at: 1 }, { taskId: 5, at: 1 }, { taskId: 't1', op: 'check', at: 1 },
  ], savedAt: 1 }));
  expect(queue.list()).toEqual([{ taskId: 't1', op: 'check', at: 1 }]);
  expect(queue.has('t1')).toBe(true);
});
