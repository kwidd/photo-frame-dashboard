// Read-only Todoist REST v2 client. Every request is a GET; there is no write path.
const BASE = 'https://api.todoist.com/rest/v2';

export class TodoistError extends Error {
  constructor(status, body) {
    super(`Todoist request failed with status ${status}`);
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

export function createClient({ token, fetchImpl = globalThis.fetch } = {}) {
  async function get(path, params = {}) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value != null) query.set(key, value);
    }
    const qs = query.toString();
    const res = await fetchImpl(`${BASE}${path}${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw res.status === 401 ? new TodoistAuthError(res.status, body) : new TodoistError(res.status, body);
    }
    return res.json();
  }

  return {
    listTasks: ({ projectId, sectionId } = {}) =>
      get('/tasks', { project_id: projectId, section_id: sectionId }),
    listSections: ({ projectId } = {}) => get('/sections', { project_id: projectId }),
    listProjects: () => get('/projects'),
  };
}
