// Local-only queue of pending check-offs. Nothing here talks to the network and there is
// deliberately no drain: queued checks live only on this phone until a later plan syncs them.
// Persists through cache, so an evicted or unreadable store reads as an empty queue.

import { read, write } from './cache.js';

const KEY = 'companion.queue';

export function list() {
  const hit = read(KEY);
  return hit && Array.isArray(hit.value) ? hit.value : [];
}

export function add({ taskId, op }) {
  const rest = list().filter((e) => e.taskId !== taskId);
  return write(KEY, [...rest, { taskId, op, at: Date.now() }]);
}

export function has(taskId) {
  return list().some((e) => e.taskId === taskId);
}

export function remove(taskId) {
  return write(KEY, list().filter((e) => e.taskId !== taskId));
}

// Age of the oldest entry, so the UI can say how long unsynced checks have been sitting here.
export function ageMs(now) {
  const entries = list();
  if (entries.length === 0) return null;
  return now - Math.min(...entries.map((e) => e.at));
}
