// Proyectos guardados en este navegador. Las imágenes viven en el disco del
// motor; aquí solo se guardan sus rutas.

const KEY = 'artgen.projects.v1';

export function listProjects() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}

export function saveProject(p) {
  p.updatedAt = Date.now();
  const all = listProjects().filter((x) => x.id !== p.id);
  all.unshift(p);
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, 60))); }
  catch { localStorage.setItem(KEY, JSON.stringify(all.slice(0, 20))); }
}

export function deleteProject(id) {
  localStorage.setItem(KEY, JSON.stringify(listProjects().filter((x) => x.id !== id)));
}

export function newProject(brief) {
  return {
    id: crypto.randomUUID(),
    name: brief.brand,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    stage: 'estudiar',
    brief,
    study: { research: null, sheet: null, brandRefs: [], categoryRefs: [], archiveRefs: [], pins: [], pairs: [], pair: null },
    direction: { groove: null, routes: [], routeId: null, rolled: false },
    production: { prompts: [], items: [] },
    material: [],
    log: [],
  };
}
