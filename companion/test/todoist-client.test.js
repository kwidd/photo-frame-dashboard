import { test, expect } from 'vitest';
import { createClient, TodoistAuthError, TodoistError } from '../src/todoist/client.js';

const jsonOk = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

function spy(response) {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, opts]); return response; };
  return { calls, fetchImpl };
}

test('listTasks requests the project and passes the bearer token', async () => {
  const { calls, fetchImpl } = spy(jsonOk([]));
  await createClient({ token: 't0ken', fetchImpl }).listTasks({ projectId: 'P1' });
  expect(calls[0][0]).toBe('https://api.todoist.com/rest/v2/tasks?project_id=P1');
  expect(calls[0][1].headers.Authorization).toBe('Bearer t0ken');
  expect(calls[0][1].method ?? 'GET').toBe('GET');
});

test('listTasks narrows by section when given one', async () => {
  const { calls, fetchImpl } = spy(jsonOk([]));
  await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1', sectionId: 'S1' });
  expect(calls[0][0]).toBe('https://api.todoist.com/rest/v2/tasks?project_id=P1&section_id=S1');
});

test('listTasks passes tasks through unchanged', async () => {
  const tasks = [{ id: '1', content: 'x', description: 'd', section_id: 'S', labels: ['a'] }];
  const { fetchImpl } = spy(jsonOk(tasks));
  expect(await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' })).toEqual(tasks);
});

test('listSections and listProjects hit their GET endpoints', async () => {
  const { calls, fetchImpl } = spy(jsonOk([]));
  const c = createClient({ token: 't', fetchImpl });
  await c.listSections({ projectId: 'P1' });
  await c.listProjects();
  expect(calls[0][0]).toBe('https://api.todoist.com/rest/v2/sections?project_id=P1');
  expect(calls[1][0]).toBe('https://api.todoist.com/rest/v2/projects');
  for (const [, o] of calls) expect(o.method ?? 'GET').toBe('GET');
});

test('a 401 throws TodoistAuthError', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, text: async () => '' });
  await expect(createClient({ token: 'bad', fetchImpl }).listTasks({ projectId: 'P1' }))
    .rejects.toBeInstanceOf(TodoistAuthError);
});

test('a 500 throws TodoistError carrying the status', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  const err = await createClient({ token: 't', fetchImpl }).listTasks({ projectId: 'P1' }).catch((e) => e);
  expect(err).toBeInstanceOf(TodoistError);
  expect(err).not.toBeInstanceOf(TodoistAuthError);
  expect(err.status).toBe(500);
});
