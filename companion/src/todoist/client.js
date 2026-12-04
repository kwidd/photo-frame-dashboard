// Read-only Todoist api/v1 client. Every request is a GET; there is no write path.
// List endpoints return { results, next_cursor }; pagination is followed internally.
const BASE = 'https://api.todoist.com/api/v1';
export const MAX_PAGES = 100;

export class TodoistError extends Error {
  constructor(status, body, options) {
    super(`Todoist request failed with status ${status}`, options);
    this.name = 'TodoistError';
    this.status = status;
    this.body = body;
  }
}

export class TodoistAuthError extends TodoistError {
  constructor(status, body) {
    super(status, body);
    this.name = 'TodoistAuthError';
    this.message = 'Todoist rejected the token (401)';
  }
}

function networkError(cause) {
  const err = new TodoistError(undefined, '', { cause });
  err.message = `Todoist request failed: ${cause?.message ?? 'network error'}`;
  return err;
}

function paginationError(message) {
  const err = new TodoistError(undefined, '');
  err.message = message;
  return err;
}

export function createClient({ token, fetchImpl = globalThis.fetch } = {}) {
  async function getPage(path, params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value != null) query.set(key, value);
    }
    const qs = query.toString();
    const url = `${BASE}${path}${qs ? `?${qs}` : ''}`;
    const init = { method: 'GET', headers: { Authorization: `Bearer ${token}` } };
    let res;
    try {
      res = await fetchImpl(url, init);
    } catch (cause) {
      throw networkError(cause);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw res.status === 401 ? new TodoistAuthError(res.status, body) : new TodoistError(res.status, body);
    }
    try {
      return await res.json();
    } catch (cause) {
      // Non-JSON 200 (captive portal) or a connection dropped mid-body.
      throw networkError(cause);
    }
  }

  async function list(path, params = {}) {
    const all = [];
    const seen = new Set();
    let cursor;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const body = await getPage(path, { ...params, cursor });
      if (!body || !Array.isArray(body.results)) {
        throw paginationError(`Todoist ${path} response had no results array`);
      }
      all.push(...body.results);
      const next = body.next_cursor;
      if (next == null) return all;
      if (seen.has(next)) throw paginationError(`Todoist ${path} repeated a pagination cursor`);
      seen.add(next);
      cursor = next;
    }
    throw paginationError(`Todoist ${path} exceeded ${MAX_PAGES} pages`);
  }

  return {
    listTasks: ({ projectId, sectionId } = {}) =>
      list('/tasks', { project_id: projectId, section_id: sectionId }),
    listSections: ({ projectId } = {}) => list('/sections', { project_id: projectId }),
    listProjects: () => list('/projects'),
  };
}
