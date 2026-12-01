import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import * as cache from '../src/store/cache.js';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('a written value round-trips with a savedAt', () => {
  expect(cache.write('k', { a: [1, 2] })).toBe(true);
  const hit = cache.read('k');
  expect(hit.value).toEqual({ a: [1, 2] });
  expect(typeof hit.savedAt).toBe('number');
});

test('an absent key reads as null', () => {
  expect(cache.read('nope')).toBeNull();
});

test('a malformed stored value reads as null', () => {
  localStorage.setItem('k', '{not json');
  expect(cache.read('k')).toBeNull();
});

test('write returns false and does not throw when storage throws', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  expect(cache.write('k', 1)).toBe(false);
});

test('read returns null and does not throw when storage throws', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(cache.read('k')).toBeNull();
});
