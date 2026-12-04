// The ONLY module in this app that writes to Todoist. The read client (client.js) stays GET-only.
//
// Guarantees:
//  - The guard is OFF by default. Unless createWriter is given `enabled: true`, setDueDate resolves
//    { ok: false, reason: 'disabled' } and makes no network call of any kind, read or write.
//  - There is exactly one verb: set a task's due date, or clear it. No create, delete, complete,
//    retitle or move, and deliberately no general-purpose updateTask.
//  - setDueDate never throws. Failures resolve { ok: false, reason } with reason one of
//    'disabled' | 'collision' | 'auth' | 'network' | 'rejected'.
//  - Collision check: Todoist has no conditional update, so when `expectedDate` is given the task is
//    read first and written only if its current due date still matches. A mismatch writes nothing.
import { TodoistError, TodoistAuthError } from './client.js';
// The one due-day reader, shared with src/model/week.js. The three due shapes, and why a
// zone-suffixed datetime must be parsed rather than sliced, are documented there.
import { UNREADABLE, formatLocalDay, taskDueDay } from './due.js';

const BASE = 'https://api.todoist.com/api/v1';

// The capability guard's refusal. Exported because the apply engine branches on this reason to tell
// a blocked run from a failed one, and must mean this exact string rather than a second copy of it.
// The shell needs no copy at all: it refuses by building a writer with `enabled: false`.
export const DISABLED = 'disabled';

function reasonFor(err) {
  if (err instanceof TodoistAuthError) return 'auth';
  if (err instanceof TodoistError) return err.status === undefined ? 'network' : 'rejected';
  return 'network';
}

export function createWriter({ token, fetchImpl = globalThis.fetch, enabled = false } = {}) {
  // Only GET bodies are read. A successful write may legitimately have an empty or non-JSON body
  // (204, empty 200); it must not be reported as a failure.
  async function request(method, path, body) {
    const init = { method, headers: { Authorization: `Bearer ${token}` } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetchImpl(`${BASE}${path}`, init);
    } catch (cause) {
      throw new TodoistError(undefined, '', { cause });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw res.status === 401 ? new TodoistAuthError(res.status, text) : new TodoistError(res.status, text);
    }
    if (method !== 'GET') return undefined;
    try {
      return await res.json();
    } catch (cause) {
      throw new TodoistError(undefined, '', { cause });
    }
  }

  // expectedDate: undefined skips the check; a Date expects that due date; null expects no due date.
  async function setDueDate({ taskId, date, expectedDate } = {}) {
    if (enabled !== true) return { ok: false, reason: DISABLED };
    // Fail closed before any request: an empty id would hit /tasks/ (the create endpoint), and a
    // missing token would only produce a pointless 401.
    if (typeof taskId !== 'string' || taskId === '') return { ok: false, reason: 'rejected' };
    if (typeof token !== 'string' || token === '') return { ok: false, reason: 'rejected' };
    try {
      let body;
      if (date === null) {
        // UNVERIFIED: Todoist's documentation (checked 2026-12-03) does not say how to clear a due
        // date on POST /api/v1/tasks/{id}. due_date and due_string say only "Omit this field to keep
        // it unchanged", with no "Pass null to clear the value", and "no date" appears nowhere in the
        // docs. It is a real Todoist natural-language value but an undocumented one here. The
        // documented alternative is POST /api/v1/sync with an item_update command whose `due` is an
        // Object. Confirm with a supervised write before relying on this.
        body = { due_string: 'no date' };
      } else if (date instanceof Date && !Number.isNaN(date.getTime())) {
        body = { due_date: formatLocalDay(date) };
      } else {
        return { ok: false, reason: 'rejected' };
      }
      if (expectedDate !== undefined) {
        if (expectedDate !== null && !(expectedDate instanceof Date && !Number.isNaN(expectedDate.getTime()))) {
          return { ok: false, reason: 'rejected' };
        }
        const task = await request('GET', `/tasks/${encodeURIComponent(taskId)}`);
        const current = taskDueDay(task);
        const expected = expectedDate === null ? null : formatLocalDay(expectedDate);
        if (current === UNREADABLE || current !== expected) return { ok: false, reason: 'collision' };
      }
      await request('POST', `/tasks/${encodeURIComponent(taskId)}`, body);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: reasonFor(err) };
    }
  }

  return { setDueDate };
}
