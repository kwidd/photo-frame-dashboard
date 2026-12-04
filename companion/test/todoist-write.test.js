import { describe, expect, test } from 'vitest';
import { createWriter } from '../src/todoist/write.js';

// The timezone is pinned ON PURPOSE. The boundary tests below need an instant whose UTC day and
// local day differ, which cannot happen under TZ=UTC. Do not remove this: it would leave those
// tests passing vacuously. (Assigned before any Date is used in this file.)
process.env.TZ = 'America/Los_Angeles';

// Local date from parts, mirroring how the module builds its strings.
const D = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

const formatLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('createWriter', () => {
  test('with the guard off it sends no request at all', async () => {
    const calls = [];
    const w = createWriter({ token: 't', fetchImpl: (...a) => { calls.push(a); }, enabled: false });
    expect(await w.setDueDate({ taskId: '1', date: D('2026-12-02'), expectedDate: D('2026-12-01') })).toEqual({ ok: false, reason: 'disabled' });
    expect(calls).toEqual([]);
  });

  test('the guard defaults to off when not given', async () => {
    const w = createWriter({ token: 't', fetchImpl: () => { throw new Error('must not be called'); } });
    expect((await w.setDueDate({ taskId: '1', date: null })).reason).toBe('disabled');
  });

  // The single property this whole feature rests on, and it was unpinned: `enabled !== true` could
  // be relaxed to `enabled === false` and the entire suite stayed green. The shell only ever passes
  // a strict boolean, and its own read of the stored capability IS pinned, so this is the missing
  // half of the same pin. Nothing but an exact `true` is permission -- not a stored string, not a
  // half-written value, not anything another version of this app might leave behind.
  test('only an exact true is permission: nothing else sends a request', async () => {
    for (const enabled of ['yes', 'true', 'false', 1, -1, {}, [], [true], () => true, new Boolean(true), null, undefined, 0, '', NaN]) {
      const calls = [];
      const w = createWriter({ token: 't', enabled, fetchImpl: (...a) => { calls.push(a); } });
      const label = `enabled = ${typeof enabled === 'object' || typeof enabled === 'function' ? typeof enabled : String(enabled)}`;
      expect((await w.setDueDate({ taskId: 'a', date: D('2026-12-02'), expectedDate: D('2026-12-01') })), label).toEqual({ ok: false, reason: 'disabled' });
      expect((await w.setDueDate({ taskId: 'a', date: null })), label).toEqual({ ok: false, reason: 'disabled' });
      expect(calls, label).toEqual([]);
    }
  });

  test('it POSTs the task with a local date string and the bearer token', async () => {
    let seen = null;
    const w = createWriter({ token: 'tok', enabled: true, fetchImpl: async (url, opt) => {
      if (opt.method === 'POST') seen = { url, opt };
      return { ok: true, status: 200, json: async () => ({ due: { date: '2026-12-02' } }) };
    } });
    await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') });
    expect(seen.url).toBe('https://api.todoist.com/api/v1/tasks/abc');
    expect(seen.opt.headers.Authorization).toBe('Bearer tok');
    // Todoist reads the body as JSON only when it is told it is JSON; without this the date fields
    // are ignored and the write answers 200 having changed nothing.
    expect(seen.opt.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(seen.opt.body)).toEqual({ due_date: '2026-12-03' });
  });

  test('clearing a date sends due_string "no date"', async () => {
    let body = null;
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (u, o) => { body = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({}) }; } });
    await w.setDueDate({ taskId: 'abc', date: null });
    expect(body).toEqual({ due_string: 'no date' });
  });

  test('it re-reads the task and refuses when the date is no longer what the caller expected', async () => {
    const methods = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
      methods.push((opt && opt.method) || 'GET');
      return { ok: true, status: 200, json: async () => ({ id: 'abc', due: { date: '2026-12-05' } }) };
    } });
    const r = await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') });
    expect(r).toEqual({ ok: false, reason: 'collision' });
    expect(methods).toEqual(['GET']); // read, then no POST
  });

  test('a matching date is read once and then written', async () => {
    const methods = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
      methods.push((opt && opt.method) || 'GET');
      return { ok: true, status: 200, json: async () => ({ id: 'abc', due: { date: '2026-12-02' } }) };
    } });
    expect(await w.setDueDate({ taskId: 'abc', date: D('2026-12-03'), expectedDate: D('2026-12-02') })).toEqual({ ok: true });
    expect(methods).toEqual(['GET', 'POST']);
  });

  test('a datetime due on the expected day still matches (first ten characters)', async () => {
    const methods = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
      methods.push((opt && opt.method) || 'GET');
      return { ok: true, status: 200, json: async () => ({ due: { date: '2026-12-02T18:00:00' } }) };
    } });
    expect((await w.setDueDate({ taskId: 'a', date: null, expectedDate: D('2026-12-02') })).ok).toBe(true);
    expect(methods).toEqual(['GET', 'POST']);
  });

  test('expectedDate null means the task should have no date; a dated task collides', async () => {
    const mk = (task) => createWriter({ token: 't', enabled: true, fetchImpl: async () => ({ ok: true, status: 200, json: async () => task }) });
    expect(await mk({ due: { date: '2026-12-02' } }).setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: null })).toEqual({ ok: false, reason: 'collision' });
    expect(await mk({ due: null }).setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: null })).toEqual({ ok: true });
  });

  test('null and omitted expectedDate are different: null still checks, omitted skips the read', async () => {
    const methods = [];
    const mk = (task) => createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
      methods.push((opt && opt.method) || 'GET');
      return { ok: true, status: 200, json: async () => task };
    } });
    // null is a real expectation ("no due date"): a dated task is a collision, and nothing is written.
    expect(await mk({ due: { date: '2026-12-02' } }).setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: null })).toEqual({ ok: false, reason: 'collision' });
    expect(methods).toEqual(['GET']);
    // omitted skips the check entirely: a POST with no preceding GET.
    methods.length = 0;
    expect(await mk({}).setDueDate({ taskId: 'a', date: D('2026-12-03') })).toEqual({ ok: true });
    expect(methods).toEqual(['POST']);
  });

  // 'invalid' and not 'rejected': this app refused the input, Todoist never saw it. The outcome
  // screen tells the owner to check a refused write in Todoist, which is false for these.
  test('a missing or empty taskId or token is refused with no request', async () => {
    const calls = [];
    const fetchImpl = async (...a) => { calls.push(a); return { ok: true, status: 200, json: async () => ({}) }; };
    for (const taskId of ['', undefined, 0, null]) {
      expect(await createWriter({ token: 't', enabled: true, fetchImpl }).setDueDate({ taskId, date: null, expectedDate: null })).toEqual({ ok: false, reason: 'invalid' });
    }
    for (const token of ['', undefined]) {
      expect(await createWriter({ token, enabled: true, fetchImpl }).setDueDate({ taskId: 'a', date: null })).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(calls).toEqual([]);
  });

  test('a write that succeeds with an empty or non-JSON body is ok', async () => {
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async () => ({ ok: true, status: 204, json: async () => { throw new SyntaxError('empty'); } }) });
    expect(await w.setDueDate({ taskId: 'a', date: null })).toEqual({ ok: true });
  });

  describe('reading the due day', () => {
    const run = async (due, expectedDate) => {
      const methods = [];
      const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
        methods.push((opt && opt.method) || 'GET');
        return { ok: true, status: 200, json: async () => ({ due }) };
      } });
      const r = await w.setDueDate({ taskId: 'a', date: D('2026-12-09'), expectedDate });
      return { r, methods };
    };
    // A zone-suffixed instant is compared by its LOCAL day, whatever zone the machine is in.
    const instant = new Date(2026, 11, 2, 12, 0, 0);
    const z = instant.toISOString();
    const otherDay = new Date(2026, 11, 4, 12, 0, 0).toISOString();

    test('a Z-suffixed datetime on the same local day matches and writes', async () => {
      const { r, methods } = await run({ date: z }, D('2026-12-02'));
      expect(r).toEqual({ ok: true });
      expect(methods).toEqual(['GET', 'POST']);
    });
    test('a Z-suffixed datetime on a different local day collides', async () => {
      const { r, methods } = await run({ date: otherDay }, D('2026-12-02'));
      expect(r).toEqual({ ok: false, reason: 'collision' });
      expect(methods).toEqual(['GET']);
    });
    // 2026-12-03T07:00Z is 23:00 on Dec 2 in Los Angeles (UTC-8): UTC day and local day differ.
    const lateEvening = '2026-12-03T07:00:00.000Z';
    test('the pinned timezone really separates the UTC day from the local day', () => {
      expect(formatLocal(new Date(lateEvening))).toBe('2026-12-02');
    });
    test('a Z datetime late on the local day matches that local day across the UTC boundary', async () => {
      const { r, methods } = await run({ date: lateEvening }, D('2026-12-02'));
      expect(r).toEqual({ ok: true });
      expect(methods).toEqual(['GET', 'POST']);
    });
    test('a Z datetime whose UTC day equals expectedDate but whose local day does not is a collision', async () => {
      const { r, methods } = await run({ date: lateEvening }, D('2026-12-03'));
      expect(r).toEqual({ ok: false, reason: 'collision' });
      expect(methods).toEqual(['GET']);
    });
    test('a floating datetime is read as its own day', async () => {
      expect((await run({ date: '2026-12-02T23:30:00' }, D('2026-12-02'))).r).toEqual({ ok: true });
    });
    test('a due with no usable date collides, even when null was expected', async () => {
      for (const due of [{}, { date: null }, { date: 5 }, { date: 'next tuesday' }]) {
        const { r, methods } = await run(due, null);
        expect(r).toEqual({ ok: false, reason: 'collision' });
        expect(methods).toEqual(['GET']);
      }
    });
  });

  test('a failed read is classified and nothing is written', async () => {
    const methods = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (url, opt) => {
      methods.push((opt && opt.method) || 'GET');
      return { ok: false, status: 401, text: async () => '' };
    } });
    expect((await w.setDueDate({ taskId: 'a', date: null, expectedDate: D('2026-12-02') })).reason).toBe('auth');
    expect(methods).toEqual(['GET']);
  });

  test('a 401 is auth, a 5xx is rejected, a thrown fetch is network', async () => {
    const mk = (impl) => createWriter({ token: 't', enabled: true, fetchImpl: impl });
    expect((await mk(async () => ({ ok: false, status: 401, text: async () => '' })).setDueDate({ taskId: 'a', date: null })).reason).toBe('auth');
    expect((await mk(async () => ({ ok: false, status: 503, text: async () => '' })).setDueDate({ taskId: 'a', date: null })).reason).toBe('rejected');
    expect((await mk(async () => { throw new TypeError('offline'); }).setDueDate({ taskId: 'a', date: null })).reason).toBe('network');
  });

  test('an invalid Date is refused without a request', async () => {
    const calls = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (...a) => { calls.push(a); } });
    expect(await w.setDueDate({ taskId: 'a', date: new Date(NaN) })).toEqual({ ok: false, reason: 'invalid' });
    expect(calls).toEqual([]);
  });

  test('an unusable expectedDate is refused without a request', async () => {
    const calls = [];
    const w = createWriter({ token: 't', enabled: true, fetchImpl: async (...a) => { calls.push(a); } });
    for (const expectedDate of ['2026-12-02', 0, new Date(NaN), {}]) {
      expect(await w.setDueDate({ taskId: 'a', date: null, expectedDate })).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(calls).toEqual([]);
  });

  // A write that never comes back used to leave the screen on "Applying…" for ever with no control
  // live and no outcome ever rendered. The deadline is a race, not an abort, so a POST that loses it
  // may still land: it is reported as UNKNOWN and never as a failure, because "could not be changed"
  // about a write that did change something is the same lie the rest of this screen exists to avoid.
  describe('the deadline', () => {
    const never = () => new Promise(() => {});

    test('a POST that never comes back is a timeout, not a failure', async () => {
      const methods = [];
      const w = createWriter({ token: 't', enabled: true, timeoutMs: 5, fetchImpl: (url, opt) => {
        methods.push((opt && opt.method) || 'GET');
        if (opt && opt.method === 'POST') return never();
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ due: { date: '2026-12-02' } }) });
      } });
      expect(await w.setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: D('2026-12-02') })).toEqual({ ok: false, reason: 'timeout' });
      expect(methods).toEqual(['GET', 'POST']);
    });

    test('a POST with no expectation to check still has a deadline', async () => {
      const w = createWriter({ token: 't', enabled: true, timeoutMs: 5, fetchImpl: never });
      expect(await w.setDueDate({ taskId: 'a', date: null })).toEqual({ ok: false, reason: 'timeout' });
    });

    // The collision read happens before the write, so a read that times out sent nothing. Calling
    // that unknown would overstate it: the honest answer is that this write failed.
    test('a collision read that never comes back is a failure, and nothing is written', async () => {
      const methods = [];
      const w = createWriter({ token: 't', enabled: true, timeoutMs: 5, fetchImpl: (url, opt) => {
        methods.push((opt && opt.method) || 'GET');
        return never();
      } });
      expect(await w.setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: D('2026-12-02') })).toEqual({ ok: false, reason: 'network' });
      expect(methods).toEqual(['GET']);
    });

    test('a write that answers inside the deadline is unaffected', async () => {
      const w = createWriter({ token: 't', enabled: true, timeoutMs: 5000, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ due: { date: '2026-12-02' } }) }) });
      expect(await w.setDueDate({ taskId: 'a', date: D('2026-12-03'), expectedDate: D('2026-12-02') })).toEqual({ ok: true });
    });
  });
});
