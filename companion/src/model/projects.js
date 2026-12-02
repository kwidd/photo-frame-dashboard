// Project discovery by NAME (ids are household data and never committed) and the grocery read.
export const MEALS_PROJECT = 'Meals';
export const GROCERY_PROJECT = 'Grocery List';

const byName = (projects, name) => projects.find((p) => p && p.name === name) || null;

// Resolves to { meals, grocery }; either is null when no project has that name.
export async function findProjects(client) {
  const projects = await client.listProjects();
  const list = Array.isArray(projects) ? projects : [];
  return { meals: byName(list, MEALS_PROJECT), grocery: byName(list, GROCERY_PROJECT) };
}

// Grocery tasks with `sectionName` joined on, because groupList decides an item's store from the
// section name and Todoist tasks only carry section_id. null (NOT []) when the project does not exist:
// a missing or renamed project is not an empty one, and callers must be able to tell them apart.
// `projects` is an already-resolved (or in-flight) findProjects lookup, shared with loadWeek so one
// visit costs one listProjects round trip.
export async function loadGroceryTasks({ client, projects } = {}) {
  const { grocery } = await (projects ?? findProjects(client));
  if (!grocery) return null;
  const [tasks, sections] = await Promise.all([
    client.listTasks({ projectId: grocery.id }),
    client.listSections({ projectId: grocery.id }),
  ]);
  const names = new Map((sections || []).map((s) => [s.id, s.name]));
  return (tasks || []).map((t) => ({ ...t, sectionName: names.get(t.section_id) ?? null }));
}
