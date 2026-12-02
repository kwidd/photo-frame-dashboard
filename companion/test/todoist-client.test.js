import { test, expect } from 'vitest';
import { createClient, TodoistAuthError, TodoistError, MAX_PAGES } from '../src/todoist/client.js';

const B = 'https://api.todoist.com/api/v1';
const page = (results, next_cursor = null) => ({ results, next_cursor });
const jsonOk = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

function spy(...bodies) {
  const calls = [];
  let i = 0;
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts]);
    const body = bodies[Math.min(i++, bodies.length - 1)];
    return jsonOk(body);
  };
  return { calls, fetchImpl };
}

test('listTasks requests the project and passes the bearer token', async () => {
  const { calls, fetchImpl } = spy(page([]));
  await createClient({ token: 't0ken', fetchImpl }).listTasks({ projectId: 'P1' });
  expect(calls[0][0]).toBe(`${B}/tasks?project_id=P1`);
  expect(calls[0][1].headers.Authorization).toBe('Bearer t0ken');
  expect(calls[0][1].method).toBe('GET');
});

test('listTasks narrows by section when given one', async () => {
  const { calls, fetchImpl } = spy(page([]));
  await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1', sectionId: 'S1' });
  expect(calls[0][0]).toBe(`${B}/tasks?project_id=P1&section_id=S1`);
});

test('a single page resolves to its results, passed through unchanged', async () => {
  const tasks = [{ id: 't1', content: 'x', description: 'd', section_id: 'S1', labels: ['a'], checked: false, due: null }];
  const { calls, fetchImpl } = spy(page(tasks));
  expect(await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' })).toEqual(tasks);
  expect(calls).toHaveLength(1);
});

test('two pages are concatenated in order and the cursor is sent on the second request', async () => {
  const { calls, fetchImpl } = spy(page([{ id: 't1' }, { id: 't2' }], 'CUR1'), page([{ id: 't3' }]));
  const out = await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' });
  expect(out.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  expect(calls).toHaveLength(2);
  expect(calls[0][0]).toBe(`${B}/tasks?project_id=P1`);
  expect(calls[1][0]).toBe(`${B}/tasks?project_id=P1&cursor=CUR1`);
});

test('a repeated cursor throws TodoistError instead of returning a partial list', async () => {
  const { fetchImpl } = spy(page([{ id: 't1' }], 'SAME'), page([{ id: 't2' }], 'SAME'));
  await expect(createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' }))
    .rejects.toBeInstanceOf(TodoistError);
});

test('exceeding the page cap throws TodoistError', async () => {
  let n = 0;
  const fetchImpl = async () => jsonOk(page([{ id: `t${n}` }], `C${n++}`));
  await expect(createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' }))
    .rejects.toBeInstanceOf(TodoistError);
  expect(MAX_PAGES).toBe(100);
  expect(n).toBe(MAX_PAGES);
});

test('listSections and listProjects unwrap and paginate', async () => {
  const s = spy(page([{ id: 'S1' }], 'C'), page([{ id: 'S2' }]));
  const c1 = createClient({ token: 't', fetchImpl: s.fetchImpl });
  expect((await c1.listSections({ projectId: 'P1' })).map((x) => x.id)).toEqual(['S1', 'S2']);
  expect(s.calls[0][0]).toBe(`${B}/sections?project_id=P1`);
  expect(s.calls[1][0]).toBe(`${B}/sections?project_id=P1&cursor=C`);

  const p = spy(page([{ id: 'P1' }], 'C'), page([{ id: 'P2' }]));
  const c2 = createClient({ token: 't', fetchImpl: p.fetchImpl });
  expect((await c2.listProjects()).map((x) => x.id)).toEqual(['P1', 'P2']);
  expect(p.calls[0][0]).toBe(`${B}/projects`);
  expect(p.calls[1][0]).toBe(`${B}/projects?cursor=C`);
  for (const [, o] of [...s.calls, ...p.calls]) expect(o.method).toBe('GET');
});

test('a 401 throws TodoistAuthError', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => '' });
  await expect(createClient({ token: 'bad', fetchImpl }).listTasks({ projectId: 'P1' }))
    .rejects.toBeInstanceOf(TodoistAuthError);
});

test('a 410 throws TodoistError carrying the status', async () => {
  const fetchImpl = async () => ({ ok: false, status: 410, text: async () => 'gone' });
  const err = await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' }).catch((e) => e);
  expect(err).toBeInstanceOf(TodoistError);
  expect(err).not.toBeInstanceOf(TodoistAuthError);
  expect(err.status).toBe(410);
});

test('a network-level TypeError surfaces as TodoistError with the original as cause', async () => {
  const original = new TypeError('fetch failed');
  const fetchImpl = async () => { throw original; };
  const err = await createClient({ token: 't', fetchImpl }).listProjects().catch((e) => e);
  expect(err).toBeInstanceOf(TodoistError);
  expect(err).not.toBeInstanceOf(TypeError);
  expect(err.status).toBeFalsy();
  expect(err.cause).toBe(original);
});

test('a 200 with a non-JSON body surfaces as TodoistError with the original as cause', async () => {
  const original = new SyntaxError('Unexpected token <');
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => { throw original; }, text: async () => '<html>' });
  const err = await createClient({ token: 't', fetchImpl }).listProjects().catch((e) => e);
  expect(err).toBeInstanceOf(TodoistError);
  expect(err).not.toBeInstanceOf(SyntaxError);
  expect(err.cause).toBe(original);
});

test('a response without a results array (bare array or old shape) throws TodoistError', async () => {
  for (const body of [[{ id: 't1' }], { tasks: [] }, null]) {
    const { fetchImpl } = spy(body);
    await expect(createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' }))
      .rejects.toBeInstanceOf(TodoistError);
  }
});

test('listTasks with no filters requests /tasks with no query string', async () => {
  const { calls, fetchImpl } = spy(page([]));
  await createClient({ token: 't', fetchImpl }).listTasks();
  expect(calls[0][0]).toBe(`${B}/tasks`);
});
