// The ONLY module in this app that writes to Todoist. The read client (client.js) stays GET-only.
//
// Guarantees:
//  - The guard is OFF by default. Unless createWriter is given `enabled: true`, setDueDate resolves
//    { ok: false, reason: 'disabled' } and makes no network call of any kind, read or write.
//  - There is exactly one verb: set a task's due date, or clear it. No create, delete, complete,
//    retitle or move, and deliberately no general-purpose updateTask.
//  - setDueDate never throws, and never hangs. Failures resolve { ok: false, reason } with reason
//    one of 'disabled' | 'invalid' | 'collision' | 'auth' | 'network' | 'rejected' | 'timeout'.
//    The seven mean seven different things and the outcome screen says a different sentence for
//    each group, so do not collapse any two of them:
//      'invalid'  this app refused the input; nothing was sent, so Todoist saw nothing
//      'rejected' Todoist answered and refused the write
//      'timeout'  the write was sent and we did not hear back: it may or may not have landed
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

// Every request gets a deadline. Without one a hung write left the screen on "Applying…" for ever,
// with no control live and no outcome ever rendered, while writes could still land unreported.
//
// It is a race against a timer, not an abort: AbortSignal.timeout does not exist on the build target
// (safari15), and aborting would not tell us whether the write landed anyway. So a POST that loses
// the race is 'timeout' -- an UNKNOWN, reported as such -- and never a failure.
export const REQUEST_TIMEOUT_MS = 15000;

// Private, so only a deadline this module set can be mistaken for one.
class Deadline extends Error {}

// Rejects with Deadline when `promise` has not settled within `ms`. The timer is always cleared, so
// a request that answers in time leaves nothing pending behind it.
async function withDeadline(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Deadline()), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function reasonFor(err) {
  if (err instanceof TodoistAuthError) return 'auth';
  if (err instanceof TodoistError) return err.status === undefined ? 'network' : 'rejected';
  return 'network';
}

export function createWriter({ token, fetchImpl = globalThis.fetch, enabled = false, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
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
    // missing token would only produce a pointless 401. 'invalid', not 'rejected': nothing was sent,
    // so the outcome screen must not tell the owner to go and check this one in Todoist.
    if (typeof taskId !== 'string' || taskId === '') return { ok: false, reason: 'invalid' };
    if (typeof token !== 'string' || token === '') return { ok: false, reason: 'invalid' };
    try {
      let body;
      if (date === null) {
        // UNVERIFIED: Todoist's documentation (checked 2026-12-03) does not say how to clear a due
        // date on POST /api/v1/tasks/{id}. due_date and due_string say only "Omit this field to keep
        // it unchanged", with no "Pass null to clear the value", and "no date" appears nowhere in the
        // docs. It is a real Todoist natural-language value but an undocumented one here. The
        // documented alternative is POST /api/v1/sync with an item_update command whose `due` is an
        // Object. Confirm with a supervised write before relying on this.
        // Partial evidence (2026-12-08): through the Todoist MCP connector, not this endpoint,
        // due_string "no date" on a scratch task with a plain date cleared the date and left the
        // title alone. The connector may translate the value, so the raw call stays unverified, and
        // nothing was tried on a recurring task.
        body = { due_string: 'no date' };
      } else if (date instanceof Date && !Number.isNaN(date.getTime())) {
        body = { due_date: formatLocalDay(date) };
      } else {
        return { ok: false, reason: 'invalid' };
      }
      if (expectedDate !== undefined) {
        if (expectedDate !== null && !(expectedDate instanceof Date && !Number.isNaN(expectedDate.getTime()))) {
          return { ok: false, reason: 'invalid' };
        }
        let task;
        try {
          task = await withDeadline(request('GET', `/tasks/${encodeURIComponent(taskId)}`), timeoutMs);
        } catch (err) {
          // The read comes before the write, so a read that times out sent no write at all. That is
          // a plain failure, not an unknown: saying this night "may or may not have changed" about a
          // task nothing was POSTed to would be its own false claim, in the safe direction but still
          // false, and it would send the owner to Todoist to check a change nobody made.
          return { ok: false, reason: err instanceof Deadline ? 'network' : reasonFor(err) };
        }
        const current = taskDueDay(task);
        const expected = expectedDate === null ? null : formatLocalDay(expectedDate);
        if (current === UNREADABLE || current !== expected) return { ok: false, reason: 'collision' };
      }
      try {
        await withDeadline(request('POST', `/tasks/${encodeURIComponent(taskId)}`, body), timeoutMs);
      } catch (err) {
        // The write was sent. Losing the race says only that no answer arrived in time, so whether
        // the date changed is genuinely unknown and the caller is told exactly that.
        return { ok: false, reason: err instanceof Deadline ? 'timeout' : reasonFor(err) };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: reasonFor(err) };
    }
  }

  return { setDueDate };
}
