// Art Gen · aplicación. Sin frameworks: estado en memoria, render por zonas.
import { motor, waitJob, media, motorBase, setMotorBase } from './motor.js';
import { think, llmSettings, saveLlmSettings, resetLlmSettings } from './llm.js';
import * as M from './method.js';
import { measure } from './check.js';
import { listProjects, saveProject, deleteProject, newProject } from './store.js';

const SESSION = 'artgen.session';
const $app = document.getElementById('app');
const STAGES = [
  { id: 'estudiar', label: 'Estudiar', sub: 'marca · referencias · tipo' },
  { id: 'dirigir', label: 'Dirigir', sub: 'ruta de diseño' },
  { id: 'producir', label: 'Producir', sub: 'Google Flow' },
  { id: 'verificar', label: 'Verificar', sub: 'medición' },
  { id: 'entregar', label: 'Entregar', sub: 'tablero' },
];

const state = {
  screen: 'boot',
  health: null,
  auth: null,
  gate: { phase: 'checking', error: '' },
  project: null,
  view: 'thread',
  tab: null,
  busy: null,
  catalog: null,
  drawer: false,
};

// ---------- utilidades DOM ----------

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const $ = (sel, root = document) => root.querySelector(sel);
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 3200) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

function lightbox(src, alt = '') {
  const lb = h('div', { class: 'lightbox', role: 'dialog', 'aria-label': 'Imagen ampliada', onclick: () => lb.remove() },
    h('img', { src, alt }));
  const onKey = (e) => { if (e.key === 'Escape') { lb.remove(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
  document.body.append(lb);
}

const loadedFonts = new Set();
function loadFont(family) {
  if (!family || loadedFonts.has(family)) return;
  loadedFonts.add(family);
  const fam = family.trim().replace(/ /g, '+');
  const link = h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${fam}:wght@400;700&display=swap` });
  link.onerror = () => { link.href = `https://fonts.googleapis.com/css2?family=${fam}&display=swap`; link.onerror = null; };
  document.head.append(link);
}

// ---------- proyecto ----------

const P = () => state.project;
function persist() { if (P()) saveProject(P()); }
function log(role, text, extra = {}) {
  P().log.push({ id: crypto.randomUUID(), role, text, at: Date.now(), ...extra });
  persist();
  renderThread();
}
function setBusy(label) { state.busy = label; renderThread(); renderBar(); }

function stageDone(id) {
  const p = P();
  if (!p) return false;
  switch (id) {
    case 'estudiar': return Boolean(p.study.pair);
    case 'dirigir': return Boolean(p.direction.routeId);
    case 'producir': return p.production.items.some((i) => i.image);
    case 'verificar': return p.production.items.some((i) => i.approved);
    case 'entregar': return p.stage === 'entregar' && p.production.items.some((i) => i.approved);
    default: return false;
  }
}
function stageReachable(id) {
  const p = P();
  if (!p) return false;
  const order = STAGES.map((s) => s.id);
  const reached = order.indexOf(p.stage);
  return order.indexOf(id) <= reached;
}
const chosenRoute = () => P()?.direction.routes.find((r) => r.id === P().direction.routeId) || null;

async function guarded(label, fn) {
  if (state.busy) { toast('Espera a que termine el paso en curso.'); return; }
  setBusy(label);
  try {
    await fn();
    // Un reintento que sale bien borra los avisos viejos de ese mismo paso.
    const p = P();
    if (p && p.log.some(m => m.retry === label)) {
      p.log = p.log.filter(m => m.retry !== label);
      persist();
      renderThread();
    }
  }
  catch (err) {
    console.error(err);
    log('system', `No se pudo completar «${label}»: ${err.message}`, { retry: label });
  } finally {
    setBusy(null);
    renderMesa();
  }
}

// ---------- fase ESTUDIAR ----------

async function loadCatalog() {
  if (state.catalog) return state.catalog;
  const r = await fetch('data/fonts.json');
  state.catalog = (await r.json()).fonts;
  return state.catalog;
}

async function study() {
  const p = P();
  const b = p.brief;

  // 1. La web oficial.
  if (!b.url) {
    setBusy('Buscando la web oficial');
    try {
      const { data } = await think(M.siteCandidates(b), { validate: (d) => Array.isArray(d.candidatas) });
      const cands = data.candidatas.filter((u) => typeof u === 'string').slice(0, 3);
      if (cands.length) {
        const found = await motor.site(cands);
        if (found.url) {
          b.url = found.url;
          log('agent', `Encontré su web: ${found.url}${found.title ? ` («${clip(found.title, 70)}»)` : ''}.`);
        }
      }
    } catch { /* seguimos sin web */ }
    if (!b.url) log('agent', 'No encontré una web oficial que responda. Trabajo con la enciclopedia, tus notas y tu material.');
  }

  // 2. Lectura de la marca con evidencia.
  setBusy('Leyendo la marca');
  p.study.research = await motor.research(b.brand, b.url || '');
  const site = p.study.research.site;
  const ev = [];
  if (site) ev.push(`${site.colors.length} colores medidos en su CSS`, `${site.fonts.length} tipografías declaradas`, `${site.images.length} imágenes propias`);
  if (p.study.research.wiki) ev.push(`ficha en Wikipedia (${p.study.research.wiki.lang})`);
  log('agent', ev.length ? `Evidencia reunida: ${ev.join(' · ')}.` : 'Sin evidencia pública de la marca: la ficha llevará supuestos marcados.');
  persist();
  renderMesa();

  // 3. Ficha.
  await writeSheet();

  // 4. Referencias.
  setBusy('Buscando referencias');
  await gatherRefs();

  // 5. Tipografía.
  setBusy('Eligiendo referencias tipográficas');
  await proposeType();
  log('agent', 'Fija las referencias que te sirvan y elige una pareja tipográfica. Con eso dirijo la ruta.', { decision: 'type' });
}

async function writeSheet() {
  const p = P();
  setBusy('Escribiendo la ficha de marca');
  const core = await think(M.brandCore(p.brief, p.study.research || {}), { validate: (d) => d.resumen && Array.isArray(d.sujeto) && d.sujeto.length >= 3 });
  p.study.sheet = core.data;
  log('agent', core.data.resumen, { reasoning: core.reasoning, title: 'Ficha de marca' });
  renderMesa();
  setBusy('Leyendo su lenguaje visual');
  try {
    const vis = await think(M.brandVisual(p.brief, p.study.research || {}, core.data), { validate: (d) => Array.isArray(d.busquedas_categoria) });
    const measured = new Set((p.study.research?.site?.colors || []).map((c) => c.hex.toLowerCase()));
    vis.data.colores = (vis.data.colores || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c?.hex || '') && (!measured.size || measured.has(c.hex.toLowerCase())));
    Object.assign(p.study.sheet, vis.data);
  } catch (err) {
    log('system', `Lenguaje visual sin interpretar (${err.message}). Sigo con los colores medidos.`);
  }
  persist();
  renderMesa();
}

async function gatherRefs() {
  const p = P();
  const site = p.study.research?.site;
  const s = p.study.sheet || {};
  const own = (site?.images || []).map((im, i) => ({ id: `own-${i}`, thumb: im.url, url: im.url, title: im.alt || (im.kind === 'logo' ? 'Logotipo (web oficial)' : 'Web oficial'), provider: 'web oficial', source: site.url, own: true }));
  const pieceWord = { poster: 'poster', post: 'social media post', story: 'story', logo: 'logo', packaging: 'packaging', banner: 'banner', keyvisual: 'campaign', mockups: 'brand identity' }[p.brief.piece] || 'design';
  const [brandSearch, ...cats] = await Promise.all([
    motor.images(`${p.brief.brand} ${pieceWord}`, 10).catch(() => ({ results: [] })),
    ...(s.busquedas_categoria || []).slice(0, 3).map((q) => motor.images(q, 8).catch(() => ({ results: [] }))),
  ]);
  const archive = s.busqueda_archivo ? await motor.images(s.busqueda_archivo, 10, 'archivo').catch(() => ({ results: [] })) : { results: [] };
  p.study.brandRefs = [...own, ...brandSearch.results].slice(0, 18);
  const seen = new Set();
  p.study.categoryRefs = cats.flatMap((c) => c.results).filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, 18);
  p.study.archiveRefs = archive.results.slice(0, 12);
  persist();
  log('agent', `Referencias: ${p.study.brandRefs.length} de la marca, ${p.study.categoryRefs.length} de la categoría y ${p.study.archiveRefs.length} de archivo, todas con su licencia.`);
  renderMesa();
}

async function proposeType() {
  const p = P();
  const catalog = await loadCatalog();
  const brandFonts = (p.study.research?.site?.fonts || []).map((f) => f.family);
  const names = new Map(catalog.map((f) => [f.family.toLowerCase(), f.family]));
  const r = await think(M.typePairs(p.brief, p.study.sheet || {}, catalog, brandFonts), {
    validate: (d) => Array.isArray(d.parejas) && d.parejas.some((x) => names.has(String(x.display).toLowerCase()) && names.has(String(x.texto).toLowerCase())),
  });
  p.study.pairs = r.data.parejas
    .filter((x) => names.has(String(x.display).toLowerCase()) && names.has(String(x.texto).toLowerCase()))
    .map((x, i) => ({ id: `t${i}`, display: names.get(String(x.display).toLowerCase()), texto: names.get(String(x.texto).toLowerCase()), de_donde_sale: x.de_donde_sale, voz: x.voz }))
    .slice(0, 3);
  // La tipografía real de la marca, si es de Google Fonts, entra como opción propia.
  const own = brandFonts.find((f) => names.has(f.toLowerCase()));
  if (own) p.study.pairs.unshift({ id: 'own', display: names.get(own.toLowerCase()), texto: names.get(own.toLowerCase()), de_donde_sale: 'Tipografía que la marca ya usa en su web', voz: 'Continuidad con la marca', own: true });
  p.study.pairs.forEach((x) => { loadFont(x.display); loadFont(x.texto); });
  persist();
  renderMesa();
}

// ---------- fase DIRIGIR ----------

async function direct(note) {
  const p = P();
  if (note) p.brief.notes = [p.brief.notes, note].filter(Boolean).join(' · ');
  p.stage = 'dirigir';
  state.tab = 'dirigir';
  setBusy('Derivando mundos del sujeto');
  const sheet = p.study.sheet || {};
  const pins = [...p.study.brandRefs, ...p.study.categoryRefs, ...p.study.archiveRefs].filter((r) => p.study.pins.includes(r.id));
  const w = await think(M.worlds(p.brief, sheet, p.study.pair, pins), {
    validate: (d) => Array.isArray(d.mundos) && d.mundos.filter((x) => x.mundo).length >= 3,
    temperature: 0.95,
  });
  p.direction.groove = w.data.surco || null;
  const list = w.data.mundos.filter((x) => x.mundo).slice(0, 5);
  if (!list.some((x) => x.viable !== false)) list.forEach((x) => { x.viable = true; });
  p.direction.routes = list.map((x, i) => ({ id: `r${i + 1}`, mundo: x.mundo, tipo: x.tipo, por_que: x.por_que, viable: x.viable !== false, paleta: [], pending: x.viable !== false }));
  p.direction.routeId = null;
  p.direction.rolled = false;
  persist();
  log('agent', `El surco que evito: «${clip(p.direction.groove?.pieza_tipica || 'la pieza típica de la categoría', 100)}». Mundos del sujeto: ${list.map((x) => x.mundo).join(' · ')}.`, { reasoning: w.reasoning });
  renderMesa();

  // Cada mundo viable se escribe como ruta completa.
  const viable = p.direction.routes.filter((x) => x.viable);
  for (const [i, rt] of viable.entries()) {
    setBusy(`Escribiendo la ruta ${i + 1} de ${viable.length}`);
    try {
      const r = await think(M.routeFor(p.brief, sheet, p.study.pair, { mundo: rt.mundo, tipo: rt.tipo, por_que: rt.por_que }, list.map((x) => x.mundo).filter((m) => m !== rt.mundo)), {
        validate: (d) => d.tesis && d.firma && Array.isArray(d.paleta),
        temperature: 0.9,
      });
      Object.assign(rt, r.data, {
        pending: false,
        paleta: r.data.paleta.filter((c) => /^#[0-9a-f]{6}$/i.test(c?.hex || '')).slice(0, 6),
        pruebas: { sustitucion: r.data.sustitucion, memoria: r.data.memoria },
      });
    } catch (err) {
      rt.pending = false;
      rt.viable = false;
      rt.error = err.message;
    }
    persist();
    renderMesa();
  }
  const ok = p.direction.routes.filter((x) => x.viable && x.tesis).length;
  log('agent', ok ? `${ok} rutas viables escritas como contrato. Elige una o sortéala: el método no elige por gusto.` : 'No pude escribir ninguna ruta completa. Pide otras rutas.', { decision: 'route' });
  renderMesa();
}

function chooseRoute(id, rolled = false) {
  const p = P();
  p.direction.routeId = id;
  p.direction.rolled = rolled;
  const rt = chosenRoute();
  persist();
  log('user', `${rolled ? 'Sorteo' : 'Ruta elegida'}: ${rt.mundo}`);
  log('agent', `Ruta fijada: «${rt.tesis}». Firma: ${rt.firma}.`, { decision: 'produce' });
  renderMesa();
}

function rollRoute() {
  const viable = P().direction.routes.filter((r) => r.viable && r.tesis);
  if (!viable.length) return;
  chooseRoute(viable[M.roll(viable.length)].id, true);
}

async function previewRoute(id) {
  const p = P();
  const rt = p.direction.routes.find((r) => r.id === id);
  if (!rt || rt.preview?.status === 'running') return;
  const palette = rt.paleta.map((c) => `${c.papel} ${c.hex}`).join(', ');
  const prompt = `${M.PIECES[p.brief.piece]?.brief || 'design'} for the brand "${p.brief.brand}". ${rt.composicion}. Visual world: ${rt.mundo}; ${rt.como_se_ve}. Signature element: ${rt.firma}. Color palette: ${palette}. ${rt.titular ? `Headline text exactly "${rt.titular}".` : ''} ${M.IMAGE_SLOP.join(', ')}.`;
  rt.preview = { status: 'running' };
  renderMesa();
  try {
    const job = await motor.generate({ prompt, model: 'nano2', aspect: '16:9', count: 1, name: `${p.brief.brand}-ruta` });
    const done = await waitJob(job.id);
    if (done.status !== 'done' || !done.images[0]) throw new Error(done.error || 'Sin imagen');
    rt.preview = { status: 'done', image: done.images[0], revealedAt: Date.now() };
  } catch (err) {
    rt.preview = { status: 'error', error: err.message };
    toast(`Vista previa: ${err.message}`, 5000);
  }
  persist();
  renderMesa();
}

// ---------- fase PRODUCIR ----------

async function produce(note) {
  const p = P();
  const rt = chosenRoute();
  if (!rt) { toast('Primero elige una ruta.'); return; }
  p.stage = 'producir';
  state.tab = 'producir';
  const n = p.brief.variants || 4;
  setBusy('Planificando composiciones');
  const c = await think(M.compositions(p.brief, rt, note, n), {
    validate: (d) => Array.isArray(d.composiciones) && d.composiciones.filter((x) => x.encuadre).length >= 1,
  });
  const comps = c.data.composiciones.filter((x) => x.encuadre).slice(0, n);
  log('agent', `${comps.length} composiciones dentro de la ruta «${rt.mundo}»: ${comps.map((x) => x.titulo).join(' · ')}. Las revelo con tu cuenta de Google Flow.`, { reasoning: c.reasoning });
  const batch = Date.now();
  const items = comps.map((x, i) => ({
    id: crypto.randomUUID(), batch, title: x.titulo || `Variante ${i + 1}`, encuadre: x.encuadre, prompt: '', note: note || '',
    status: 'writing', image: null, measure: null, approved: false,
  }));
  p.production.items.unshift(...items);
  persist();
  renderMesa();
  // Cada prompt se escribe y se manda a revelar en cuanto está listo.
  const developing = [];
  for (const [i, it] of items.entries()) {
    setBusy(`Escribiendo el prompt ${i + 1} de ${items.length}`);
    try {
      const r = await think(M.imagePrompt(p.brief, p.study.sheet || {}, rt, p.study.pair, { titulo: it.title, encuadre: it.encuadre }, note), {
        validate: (d) => typeof d.prompt === 'string' && d.prompt.length > 60,
      });
      it.prompt = M.withNegatives(r.data.prompt);
      developing.push(develop(it));
    } catch (err) {
      it.status = 'error';
      it.error = `Prompt: ${err.message}`;
      renderMesa();
    }
  }
  setBusy(null);
  await Promise.all(developing);
  const ok = items.filter((i) => i.image).length;
  const firstError = items.find((i) => i.error)?.error;
  log('agent', ok
    ? `${ok} de ${items.length} reveladas y medidas contra la paleta. Aprueba las que valgan o pide cambios abajo.`
    : `No se reveló ninguna pieza. ${firstError || 'Google Flow no devolvió imágenes.'} Los prompts quedan guardados: pulsa «Reintentar» en cada pieza cuando esté resuelto.`,
    { decision: ok ? 'verify' : null });
  if (ok) p.stage = p.stage === 'producir' ? 'verificar' : p.stage;
  persist();
  renderAll();
}

async function develop(it, { refs } = {}) {
  const p = P();
  it.status = 'queued';
  it.error = null;
  renderMesa();
  try {
    const material = p.brief.useMaterial ? p.material.map((m) => media(m.url)) : [];
    const job = await motor.generate({
      prompt: it.prompt, model: p.brief.model || 'nano2', aspect: p.brief.aspect, count: 1,
      refs: refs || material, name: p.brief.brand,
    });
    it.jobId = job.id;
    const done = await waitJob(job.id, (j) => {
      const s = j.status === 'running' ? 'running' : j.status === 'queued' ? 'queued' : it.status;
      if (s !== it.status) { it.status = s; it.position = j.position; renderMesa(); }
    });
    if (done.status !== 'done' || !done.images?.length) throw new Error(done.error || 'Sin imagen');
    it.image = done.images[0];
    it.status = 'done';
    it.revealedAt = Date.now();
    persist();
    renderMesa();
    await measureItem(it);
  } catch (err) {
    it.status = 'error';
    it.error = err.message;
    persist();
    renderMesa();
  }
}

async function measureItem(it) {
  const rt = chosenRoute();
  if (!it.image || !rt) return;
  try { it.measure = await measure(media(it.image.url), rt.paleta); }
  catch (err) { it.measure = { error: err.message }; }
  persist();
  renderMesa();
}

async function reviseItem(it, note) {
  const p = P();
  setBusy('Corrigiendo el prompt');
  try {
    const r = await think(M.revisePrompt(it.prompt, note, it.measure && !it.measure.error ? { encaje_paleta: it.measure.score, colores_dominantes: it.measure.clusters.map((c) => c.hex) } : null), {
      validate: (d) => d.prompt && d.prompt.length > 40,
    });
    const next = { id: crypto.randomUUID(), batch: Date.now(), title: `${it.title} · v${(it.version || 1) + 1}`, version: (it.version || 1) + 1, prompt: M.withNegatives(r.data.prompt), note, status: 'queued', image: null, measure: null, approved: false, parent: it.id };
    p.production.items.unshift(next);
    log('agent', `Corrijo «${it.title}»: ${(r.data.cambios || []).join('; ') || note}.`, { reasoning: r.reasoning });
    persist();
    setBusy(null);
    await develop(next);
  } catch (err) {
    toast(`No se pudo corregir: ${err.message}`, 5000);
  } finally {
    setBusy(null);
  }
}

async function upscaleItem(it, scale = '2k') {
  if (!it.image?.mediaId) return;
  it.upscale = { status: 'running', scale };
  renderMesa();
  try {
    const job = await motor.upscale(it.image.mediaId, scale, P().brief.brand);
    const done = await waitJob(job.id);
    if (done.status !== 'done' || !done.images?.length) throw new Error(done.error || 'No se pudo ampliar');
    it.upscale = { status: 'done', scale, image: done.images[0] };
    toast(`Ampliada a ${scale.toUpperCase()}.`);
  } catch (err) {
    it.upscale = { status: 'error', error: err.message };
    toast(err.message, 5000);
  }
  persist();
  renderMesa();
}

// ---------- composer: instrucciones libres ----------

async function onInstruction(text) {
  const p = P();
  if (!p) return;
  log('user', text);
  const stage = state.tab || p.stage;
  if (stage === 'estudiar') {
    p.brief.notes = [p.brief.notes, text].filter(Boolean).join(' · ');
    await guarded('Reescribir la ficha', async () => {
      await writeSheet();
      p.study.pair = null;
      await proposeType();
    });
  } else if (stage === 'dirigir') {
    await guarded('Nuevas rutas', () => direct(text));
  } else {
    if (!chosenRoute()) { toast('Elige una ruta antes de producir.'); return; }
    await guarded('Producir', () => produce(text));
  }
}

// ---------- exportar ----------

function download(name, text, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

function guideMarkdown() {
  const p = P();
  const s = p.study.sheet || {};
  const rt = chosenRoute();
  const lines = [
    `# ${p.brief.brand} · ${M.PIECES[p.brief.piece]?.label || ''}`, '',
    `Encargo: ${M.briefLine(p.brief)}`, '',
    '## Marca', s.resumen || '', '', `- Mecanismo: ${s.mecanismo || ''}`, `- Escena: ${s.escena || ''}`, `- Personalidad: ${(s.personalidad || []).join(', ')}`, '',
    '## Evidencia',
    ...(p.study.research?.evidence || []).map((e) => `- ${e.claim} (${e.source || 's/f'}, confianza ${e.confidence})`), '',
  ];
  if (p.study.pair) lines.push('## Tipografía', `${p.study.pair.display} + ${p.study.pair.texto}: ${p.study.pair.de_donde_sale || ''}`, '');
  if (rt) {
    lines.push('## Ruta', `**${rt.mundo}**`, '', `Tesis: ${rt.tesis}`, `Cómo se ve: ${rt.como_se_ve}`, `Firma: ${rt.firma}`, `Rechaza: ${(rt.rechaza || []).join(' · ')}`, '',
      'Paleta:', ...rt.paleta.map((c) => `- ${c.hex} · ${c.papel}`), '');
  }
  const ap = p.production.items.filter((i) => i.approved && i.image);
  if (ap.length) {
    lines.push('## Piezas aprobadas');
    ap.forEach((i) => lines.push(`- ${i.title}: ${i.image.file || i.image.url}${i.measure?.score != null ? ` · encaje de paleta ${i.measure.score}` : ''}`, `  - prompt: ${i.prompt}`));
  }
  lines.push('', `_Generado con Art Gen · ${new Date().toLocaleString('es')}_`);
  return lines.join('\n');
}

// ---------- RENDER: entrada ----------

function renderGate() {
  const g = state.gate;
  const steps = [['Estudiar', 'evidencia real'], ['Dirigir', 'mundos del sujeto'], ['Producir', 'Google Flow'], ['Verificar', 'medición'], ['Entregar', 'tablero']];
  let status;
  let actions;
  if (g.phase === 'checking') {
    status = [h('span', { class: 'lamp wait' }), h('div', {}, h('b', {}, 'Buscando el motor de Art Gen'), h('div', { class: 'muted' }, 'Un momento.'))];
  } else if (g.phase === 'offline') {
    status = [h('span', { class: 'lamp off' }), h('div', {},
      h('b', {}, 'El motor de Art Gen no está encendido'),
      h('div', { class: 'muted' }, 'Es el programa de tu equipo que habla con Google Flow por ti. Ábrelo con el acceso «Art Gen motor» o con este comando:'),
      h('code', { class: 'code', style: { marginTop: '10px' } }, 'node art-gen/motor/server.mjs'))];
    actions = [h('a', { class: 'btn primary', href: 'artgen://start' }, 'Encender motor'), h('button', { class: 'btn quiet', onclick: openSettings }, 'Ajustes')];
  } else if (g.phase === 'ready' && state.health && !state.health.gflow) {
    status = [h('span', { class: 'lamp off' }), h('div', {}, h('b', {}, 'Falta gflow en este equipo'), h('div', { class: 'muted' }, 'El motor usa gflow-cli para hablar con Google Flow. Instálalo y vuelve a abrir el motor:'),
      h('code', { class: 'code', style: { marginTop: '10px' } }, 'uv tool install gflow-cli'))];
    actions = [h('button', { class: 'btn', onclick: bootGate }, 'Volver a comprobar')];
  } else if (g.phase === 'ready' && state.health && state.health.browser && !state.health.browser.ok) {
    status = [h('span', { class: 'lamp off' }), h('div', {}, h('b', {}, 'Falta Google Chrome en este equipo'), h('div', { class: 'muted' }, 'Google Flow solo acepta Chrome para iniciar sesión y generar. Instálalo y vuelve a comprobar. La ventana de Chrome que usa el motor se abre fuera de la pantalla: no la verás.'))];
    actions = [h('a', { class: 'btn primary', href: 'https://www.google.com/chrome/', target: '_blank', rel: 'noopener noreferrer' }, 'Descargar Chrome'), h('button', { class: 'btn', onclick: bootGate }, 'Volver a comprobar'), h('button', { class: 'btn quiet', onclick: () => enterStudio('unverified') }, 'Entrar sin generar')];
  } else if (g.phase === 'ready') {
    status = [h('span', { class: 'lamp on' }), h('div', {}, h('b', {}, 'Motor encendido'), h('div', { class: 'muted' }, 'Entra con la cuenta de Google que tiene Google Flow.'))];
    actions = [h('button', { class: 'btn primary', onclick: signIn }, 'Continuar con Google')];
  } else if (g.phase === 'verifying') {
    status = [h('span', { class: 'lamp wait' }), h('div', {}, h('b', {}, 'Comprobando tu sesión de Google Flow'), h('div', { class: 'muted' }, 'Tarda hasta un minuto la primera vez.'))];
  } else if (g.phase === 'login') {
    status = [h('span', { class: 'lamp wait' }), h('div', {}, h('b', {}, 'Se abrió la ventana de Google'), h('div', { class: 'muted' }, 'Inicia sesión allí. Cuando llegue a Flow se cerrará sola y entrarás aquí.'))];
  } else if (g.phase === 'failed') {
    status = [h('span', { class: 'lamp off' }), h('div', {}, h('b', {}, 'No pude confirmar la sesión'), h('div', { class: 'muted' }, g.error || 'Google no confirmó el acceso a Flow.'))];
    actions = [h('button', { class: 'btn primary', onclick: signIn }, 'Reintentar'), h('button', { class: 'btn', onclick: () => enterStudio('unverified') }, 'Entrar igualmente')];
  }
  fill($app, h('main', { class: 'gate' },
    h('section', { class: 'gate-word' },
      h('div', {},
        h('h1', {}, 'Art', h('br'), 'Gen', h('span', { class: 'dot' }, '.')),
        h('p', {}, 'Diseño de marca con investigación real: lee la marca, te deja elegir la ruta y revela cada pieza con tu cuenta de Google Flow.')),
      h('div', { class: 'gate-strip', 'aria-label': 'Fases' }, steps.map(([b, s]) => h('div', {}, h('b', {}, b), h('span', {}, s))))),
    h('section', { class: 'gate-panel' },
      h('h2', {}, 'Entrar'),
      h('div', { class: 'gate-status', role: 'status' }, status),
      actions && h('div', { class: 'gate-actions' }, actions),
      h('p', { class: 'faint', style: { fontSize: '13px' } }, 'Tu sesión de Google se queda en tu equipo. Art Gen no ve tu contraseña ni la guarda.'))));
}

async function bootGate() {
  state.screen = 'gate';
  state.gate = { phase: 'checking' };
  renderGate();
  for (;;) {
    try {
      state.health = await motor.health();
      break;
    } catch {
      if (state.gate.phase !== 'offline') { state.gate = { phase: 'offline' }; renderGate(); }
      await sleep(2500);
    }
  }
  const sess = JSON.parse(localStorage.getItem(SESSION) || 'null');
  if (sess && Date.now() - sess.at < 1000 * 60 * 60 * 24 * 7) return enterStudio(sess.state || 'ready');
  state.gate = { phase: 'ready' };
  renderGate();
}

async function signIn() {
  state.gate = { phase: 'verifying' };
  renderGate();
  try {
    let a = await motor.auth(true);
    if (a.ready) return enterStudio('ready', a);
    await motor.login();
    state.gate = { phase: 'login' };
    renderGate();
    for (let i = 0; i < 160; i++) {
      await sleep(4000);
      a = await motor.auth(false).catch(() => a);
      if (!a.loginInProgress) {
        if (!a.checkedAt || a.state === 'unknown') continue;
        break;
      }
    }
    a = await motor.auth(false);
    if (a.ready) return enterStudio('ready', a);
    const why = a.loginExit && a.loginMessage ? ` Detalle: ${a.loginMessage}` : '';
    state.gate = { phase: 'failed', error: (a.state === 'google-only' ? 'Google confirmó tu cuenta, pero no el acceso a Flow.' : 'El inicio de sesión no se completó.') + why };
  } catch (err) {
    state.gate = { phase: 'failed', error: err.message };
  }
  renderGate();
}

function enterStudio(authState, auth) {
  state.auth = auth || state.auth || { state: authState };
  localStorage.setItem(SESSION, JSON.stringify({ at: Date.now(), state: authState, account: auth?.account || null }));
  state.screen = 'studio';
  const last = listProjects()[0];
  state.project = last || null;
  state.tab = last ? last.stage : null;
  buildStudio();
}

function signOut() {
  localStorage.removeItem(SESSION);
  state.project = null;
  bootGate();
}

// ---------- RENDER: estudio ----------

function buildStudio() {
  fill($app, h('div', { class: 'studio' },
    h('header', { class: 'bar', id: 'bar' }),
    h('nav', { class: 'mobile-tabs', id: 'mtabs' }),
    h('div', { class: 'work', id: 'work', 'data-view': state.view },
      h('aside', { class: 'thread', 'aria-label': 'Conversación con el agente' },
        h('div', { class: 'thread-scroll', id: 'thread' }),
        h('div', { class: 'composer', id: 'composer' })),
      h('section', { class: 'mesa', 'aria-label': 'Mesa de trabajo' },
        h('nav', { class: 'rail', id: 'rail', 'aria-label': 'Fases' }),
        h('div', { class: 'mesa-scroll', id: 'mesa' })))));
  renderComposer();
  renderAll();
}

function renderAll() {
  if (state.screen !== 'studio') return;
  renderBar();
  renderMobileTabs();
  renderThread();
  renderRail();
  renderMesa();
}

function renderBar() {
  const bar = $('#bar');
  if (!bar) return;
  const a = state.auth || {};
  const lamp = a.state === 'ready' ? 'on' : a.state === 'unverified' || a.state === 'unknown' ? '' : 'off';
  fill(bar, 
    h('button', { class: 'brand', onclick: () => { state.drawer = true; renderDrawer(); }, 'aria-label': 'Proyectos' }, 'Art Gen', h('span', { class: 'dot' }, '.')),
    h('button', { class: 'btn quiet small', onclick: () => { state.drawer = true; renderDrawer(); } }, 'Proyectos'),
    P() && h('span', { class: 'project' }, `${P().brief.brand} · ${M.PIECES[P().brief.piece]?.label || ''}`),
    h('span', { class: 'spacer' }),
    state.busy && h('span', { class: 'chip-status' }, h('span', { class: 'lamp wait' }), state.busy),
    h('span', { class: 'chip-status', title: 'Sesión de Google Flow' }, h('span', { class: `lamp ${lamp}` }), a.account ? clip(a.account, 22) : 'Google Flow'),
    h('button', { class: 'btn quiet small', onclick: openSettings }, 'Ajustes'));
}

function renderMobileTabs() {
  const n = $('#mtabs');
  if (!n) return;
  const set = (v) => { state.view = v; $('#work').dataset.view = v; renderMobileTabs(); };
  fill(n, 
    h('button', { 'aria-pressed': String(state.view === 'thread'), onclick: () => set('thread') }, 'Agente'),
    h('button', { 'aria-pressed': String(state.view === 'mesa'), onclick: () => set('mesa') }, 'Mesa'));
}

function renderDrawer() {
  document.querySelector('.drawer-bg')?.remove();
  document.querySelector('.drawer')?.remove();
  if (!state.drawer) return;
  const close = () => { state.drawer = false; renderDrawer(); };
  const list = listProjects();
  const bg = h('div', { class: 'drawer-bg', onclick: close });
  const d = h('aside', { class: 'drawer', role: 'dialog', 'aria-label': 'Proyectos' },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('h3', {}, 'Proyectos'), h('button', { class: 'btn quiet small', onclick: close }, 'Cerrar')),
    h('div', { class: 'plist' },
      list.length ? list.map((p) => h('button', {
        'aria-current': String(P()?.id === p.id),
        onclick: () => { state.project = p; state.tab = p.stage; close(); renderAll(); },
      }, h('b', {}, p.brief.brand), h('span', {}, `${M.PIECES[p.brief.piece]?.label || ''} · ${new Date(p.updatedAt).toLocaleDateString('es')}`)))
        : h('p', { class: 'faint' }, 'Aún no hay proyectos.')),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn primary', onclick: () => { state.project = null; state.tab = null; close(); renderAll(); } }, 'Nuevo proyecto'),
      P() && h('button', { class: 'btn quiet', onclick: () => { if (confirm(`¿Borrar el proyecto «${P().brief.brand}» de este navegador? Las imágenes siguen en tu disco.`)) { deleteProject(P().id); state.project = null; close(); renderAll(); } } }, 'Borrar este'),
      h('button', { class: 'btn quiet', onclick: signOut }, 'Salir')));
  document.body.append(bg, d);
  d.querySelector('button')?.focus();
  const onKey = (e) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
  document.addEventListener('keydown', onKey);
}

function renderComposer() {
  const c = $('#composer');
  if (!c) return;
  const ta = h('textarea', { class: 'textarea', rows: '1', placeholder: 'Pide cambios: «más contraste», «sin personas», «el logo más pequeño»…', 'aria-label': 'Instrucción para el agente' });
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; });
  const submit = (e) => {
    e?.preventDefault();
    const v = ta.value.trim();
    if (!v) return;
    if (!P()) { toast('Empieza por el encargo.'); return; }
    ta.value = '';
    ta.style.height = 'auto';
    onInstruction(v);
  };
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); });
  fill(c, 
    h('form', { onsubmit: submit }, ta, h('button', { class: 'btn primary', type: 'submit', 'aria-label': 'Enviar' }, 'Enviar')),
    h('div', { class: 'hint' }, 'Enter envía · Mayús + Enter, nueva línea'));
}

function msgView(m) {
  const who = { agent: 'Art Gen', user: 'Tú', system: 'Aviso' }[m.role];
  return h('div', { class: `msg ${m.role}` },
    h('div', { class: 'who' }, h('span', {}, who), m.title && h('span', { class: 'tag' }, m.title)),
    h('div', { class: 'body' }, h('p', {}, m.text)),
    m.reasoning && h('details', {}, h('summary', {}, 'Razonamiento'), h('pre', {}, clip(m.reasoning, 4000))),
    m.retry && h('div', {}, h('button', { class: 'btn small', onclick: retryLast }, 'Reintentar')));
}

function retryLast() {
  const p = P();
  if (!p) return;
  if (!p.study.sheet || !p.study.pairs.length) return guarded('Estudiar la marca', study);
  if (p.stage === 'dirigir' && !p.direction.routes.length) return guarded('Dirigir', () => direct());
  if (chosenRoute()) return guarded('Producir', () => produce());
  return guarded('Dirigir', () => direct());
}

function nextCard() {
  const p = P();
  if (!p || state.busy) return null;
  if (p.study.sheet && !p.study.pair) {
    return h('div', { class: 'decision' }, h('h4', {}, 'Tu decisión: tipografía'),
      h('p', {}, 'Elige una pareja en la mesa. Si fijas referencias, la ruta las tendrá en cuenta.'),
      h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { state.tab = 'estudiar'; showMesa(); } }, 'Ver tipografías')));
  }
  if (p.study.pair && !p.direction.routes.length) {
    return h('div', { class: 'decision' }, h('h4', {}, 'Siguiente: dirigir'),
      h('p', {}, `Con ${p.study.pair.display} + ${p.study.pair.texto}. Derivo cinco mundos del sujeto y descarto los gastados.`),
      h('div', { class: 'row' }, h('button', { class: 'btn primary small', onclick: () => guarded('Dirigir', () => direct()) }, 'Derivar rutas')));
  }
  if (p.direction.routes.length && !p.direction.routeId) {
    return h('div', { class: 'decision' }, h('h4', {}, 'Tu decisión: la ruta'),
      h('p', {}, 'Elige una en la mesa o deja que el sorteo decida entre las viables.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary small', onclick: rollRoute }, 'Sortear'),
        h('button', { class: 'btn small', onclick: () => { state.tab = 'dirigir'; showMesa(); } }, 'Ver rutas')));
  }
  if (p.direction.routeId && !p.production.items.length) {
    return h('div', { class: 'decision' }, h('h4', {}, 'Siguiente: producir'),
      h('p', {}, `${p.brief.variants || 4} composiciones con Google Flow (${p.brief.model === 'nano-pro' ? 'Nano Banana Pro' : 'Nano Banana 2'}).`),
      h('div', { class: 'row' }, h('button', { class: 'btn primary small', onclick: () => guarded('Producir', () => produce()) }, 'Revelar piezas')));
  }
  if (p.production.items.some((i) => i.approved) && p.stage !== 'entregar') {
    return h('div', { class: 'decision' }, h('h4', {}, 'Listo para entregar'),
      h('p', {}, 'Monto el tablero con las piezas aprobadas, la paleta y la tipografía.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary small', onclick: () => { p.stage = 'entregar'; state.tab = 'entregar'; persist(); renderAll(); showMesa(); } }, 'Ver tablero')));
  }
  return null;
}

function showMesa() {
  if (window.matchMedia('(max-width: 960px)').matches) { state.view = 'mesa'; $('#work').dataset.view = 'mesa'; renderMobileTabs(); }
  renderRail();
  renderMesa();
  $('#mesa')?.scrollTo({ top: 0 });
}

function renderThread() {
  const t = $('#thread');
  if (!t) return;
  const p = P();
  if (!p) {
    fill(t, h('div', { class: 'msg agent' },
      h('div', { class: 'who' }, 'Art Gen'),
      h('div', { class: 'body' },
        h('p', {}, 'Cuéntame el encargo en la mesa. Estudio la marca con evidencia, te propongo rutas derivadas de su mundo y revelo las piezas con Google Flow.'),
        h('p', { class: 'muted' }, 'Tú decides la tipografía y la ruta. Yo mido el resultado.'))));
    return;
  }
  const atBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 80;
  fill(t, 
    ...p.log.map(msgView),
    state.busy && h('div', { class: 'working', role: 'status' }, h('span', { class: 'lamp wait' }), `${state.busy}…`),
    nextCard());
  if (atBottom || state.busy) t.scrollTop = t.scrollHeight;
}

function renderRail() {
  const r = $('#rail');
  if (!r) return;
  const p = P();
  const current = state.tab || p?.stage;
  fill(r, ...STAGES.map((s, i) => h('button', {
    'aria-current': p && current === s.id ? 'step' : null,
    class: stageDone(s.id) ? 'done' : '',
    disabled: !stageReachable(s.id),
    onclick: () => { state.tab = s.id; renderRail(); renderMesa(); },
  }, h('span', {}, `${i + 1} ${stageDone(s.id) ? '✓' : ''}`.trim()), h('b', {}, s.label))));
}

// ---------- mesa ----------

function renderMesa() {
  const m = $('#mesa');
  if (!m) return;
  renderRail();
  const p = P();
  if (!p) { fill(m, briefView()); return; }
  const tab = state.tab || p.stage;
  const view = { estudiar: studyView, dirigir: directView, producir: produceView, verificar: verifyView, entregar: deliverView }[tab] || studyView;
  fill(m, h('div', { class: 'sheet' }, view()));
}

function sectionHead(title, text, ...actions) {
  return h('div', { class: 'section-head' }, h('div', {}, h('h2', {}, title), text && h('p', {}, text)), actions.length ? h('div', { style: { display: 'flex', gap: '8px' } }, actions) : null);
}

// Encargo
function briefView() {
  const draft = { brand: '', url: '', piece: 'poster', aspect: M.PIECES.poster.aspect, goal: '', audience: '', notes: '', model: 'nano2', variants: 4, useMaterial: false };
  const material = [];
  const pieceSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Pieza' });
  const aspectSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Formato' });
  const modelSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Modelo' });
  const thumbs = h('div', { class: 'thumbs' });
  const drawSegs = () => {
    fill(pieceSeg, ...Object.entries(M.PIECES).map(([k, v]) => h('button', { type: 'button', 'aria-pressed': String(draft.piece === k), onclick: () => { draft.piece = k; draft.aspect = v.aspect; drawSegs(); } }, v.label)));
    fill(aspectSeg, ...['1:1', '3:4', '4:3', '9:16', '16:9'].map((a) => h('button', { type: 'button', 'aria-pressed': String(draft.aspect === a), onclick: () => { draft.aspect = a; drawSegs(); } }, a)));
    fill(modelSeg, 
      h('button', { type: 'button', 'aria-pressed': String(draft.model === 'nano2'), onclick: () => { draft.model = 'nano2'; drawSegs(); } }, 'Nano Banana 2'),
      h('button', { type: 'button', 'aria-pressed': String(draft.model === 'nano-pro'), onclick: () => { draft.model = 'nano-pro'; drawSegs(); } }, 'Nano Banana Pro'),
      h('button', { type: 'button', 'aria-pressed': String(draft.model === 'imagen4'), onclick: () => { draft.model = 'imagen4'; drawSegs(); } }, 'Imagen 4'));
  };
  drawSegs();
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, class: 'sr', 'aria-label': 'Subir material propio' });
  file.addEventListener('change', async () => {
    for (const f of [...file.files].slice(0, 4)) {
      if (f.size > 12 * 1024 * 1024) { toast(`${f.name}: máximo 12 MB`); continue; }
      const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
      try {
        const up = await motor.upload(f.name, dataUrl);
        material.push({ url: up.url, name: f.name });
        thumbs.append(h('img', { crossorigin: 'anonymous', src: media(up.url), alt: f.name }));
      } catch (err) { toast(`No se pudo subir ${f.name}: ${err.message}`); }
    }
    file.value = '';
  });
  const inp = (key, attrs) => {
    const el = h(attrs.textarea ? 'textarea' : 'input', { class: attrs.textarea ? 'textarea' : 'input', ...attrs, textarea: null });
    el.addEventListener('input', () => { draft[key] = el.value; });
    return el;
  };
  const useMat = h('input', { type: 'checkbox' });
  useMat.addEventListener('change', () => { draft.useMaterial = useMat.checked; });

  const submit = (e) => {
    e.preventDefault();
    if (!draft.brand.trim()) { toast('Escribe el nombre de la marca.'); return; }
    if (draft.url && !/^https?:\/\//i.test(draft.url)) draft.url = `https://${draft.url.trim()}`;
    const p = newProject({ ...draft, brand: draft.brand.trim() });
    p.material = material;
    state.project = p;
    state.tab = 'estudiar';
    persist();
    renderAll();
    log('user', M.briefLine(p.brief) + (material.length ? ` · ${material.length} imagen(es) propias` : ''));
    guarded('Estudiar la marca', study);
  };

  return h('form', { class: 'brief', onsubmit: submit, style: { maxWidth: '720px' } },
    h('h3', {}, 'Encargo'),
    h('p', { class: 'muted', style: { margin: 0 } }, 'Lo mínimo es la marca y la pieza. Lo demás afina la investigación.'),
    h('div', { class: 'two' },
      h('label', { class: 'field' }, h('span', {}, 'Marca'), inp('brand', { placeholder: 'Nombre de la marca', required: true, autocomplete: 'organization' })),
      h('label', { class: 'field' }, h('span', {}, 'Web oficial'), inp('url', { placeholder: 'marca.com (si la sabes)', inputmode: 'url' }), h('small', {}, 'Si la dejas vacía, la busco.'))),
    h('div', { class: 'field' }, h('span', {}, 'Pieza'), pieceSeg),
    h('div', { class: 'two' },
      h('div', { class: 'field' }, h('span', {}, 'Formato'), aspectSeg),
      h('div', { class: 'field' }, h('span', {}, 'Modelo de Google Flow'), modelSeg)),
    h('div', { class: 'two' },
      h('label', { class: 'field' }, h('span', {}, 'Objetivo'), inp('goal', { placeholder: 'Lanzar la colección de invierno' })),
      h('label', { class: 'field' }, h('span', {}, 'Público'), inp('audience', { placeholder: 'Quién lo va a ver' }))),
    h('label', { class: 'field' }, h('span', {}, 'Notas'), inp('notes', { textarea: true, placeholder: 'Texto que debe aparecer, restricciones, lo que no quieres…' })),
    h('div', { class: 'field' }, h('span', {}, 'Material propio (opcional)'),
      h('button', { type: 'button', class: 'drop', onclick: () => file.click() }, 'Sube fotos de producto o el logo: es la mejor referencia posible.'),
      file, thumbs,
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', color: 'var(--ink-2)' } }, useMat, 'Usarlo como imagen de referencia al generar')),
    h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Estudiar la marca')));
}

function frameView(r, i, pinnable = true) {
  const p = P();
  const pinned = p.study.pins.includes(r.id);
  const src = r.thumb || r.url;
  return h('figure', { class: 'frame' },
    h('div', { class: 'shot' },
      h('img', { src, alt: r.title || 'Referencia', loading: 'lazy', referrerpolicy: 'no-referrer', onclick: () => lightbox(r.url || src, r.title), style: { cursor: 'zoom-in' }, onerror: (e) => { e.target.closest('figure').remove(); } }),
      pinnable && h('button', { class: 'pin', 'aria-pressed': String(pinned), onclick: () => {
        p.study.pins = pinned ? p.study.pins.filter((x) => x !== r.id) : [...p.study.pins, r.id];
        persist(); renderMesa();
      } }, pinned ? 'Fijada' : 'Fijar')),
    h('figcaption', {}, h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
      h('span', { class: 't', title: [r.title, r.creator, r.license].filter(Boolean).join(' · ') },
        safeUrl(r.source) ? h('a', { href: r.source, target: '_blank', rel: 'noopener noreferrer' }, clip(r.title || r.provider, 40)) : clip(r.title || r.provider, 40),
        r.license ? ` · ${r.license}` : '')));
}

function studyView() {
  const p = P();
  const s = p.study.sheet;
  const site = p.study.research?.site;
  const out = [];

  // Marca
  const facts = [];
  if (s) {
    facts.push(
      h('div', { class: 'fact' }, h('h5', {}, 'Qué es'), h('p', {}, s.resumen)),
      h('div', { class: 'fact' }, h('h5', {}, 'Mecanismo'), h('p', {}, s.mecanismo)),
      h('div', { class: 'fact' }, h('h5', {}, 'Escena'), h('p', {}, s.escena)),
      h('div', { class: 'fact' }, h('h5', {}, 'Personalidad'), h('ul', {}, (s.personalidad || []).map((x) => h('li', {}, x)))),
      h('div', { class: 'fact' }, h('h5', {}, 'Sujeto (de aquí salen las rutas)'), h('p', {}, (s.sujeto || []).join(' · '))),
      (s.supuestos || []).length && h('div', { class: 'fact' }, h('h5', {}, 'Supuestos sin evidencia'), h('ul', {}, s.supuestos.map((x) => h('li', { class: 'muted' }, x)))));
  }
  const colors = (s?.colores || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c.hex || ''));
  const measured = (site?.colors || []).slice(0, 10);
  out.push(h('section', { class: 'section' },
    sectionHead('La marca', site ? `Leída de ${new URL(site.url).hostname}${p.study.research.wiki ? ' y de su ficha enciclopédica' : ''}.` : 'Sin web leída: ficha con supuestos marcados.'),
    s ? h('div', { class: 'facts' }, facts) : h('div', { class: 'empty' }, state.busy ? 'Leyendo la marca…' : 'Aún sin ficha.'),
    (colors.length || measured.length) && h('div', { class: 'section' },
      h('h5', { class: 'faint', style: { margin: 0, fontWeight: 500, fontSize: '12px' } }, colors.length ? 'Colores de marca (de su CSS)' : 'Colores medidos en su CSS'),
      h('div', { class: 'swatches' }, (colors.length ? colors : measured).map((c) => h('div', { class: 'swatch' }, h('i', { style: { background: c.hex } }), h('b', {}, c.papel || (c.neutral ? 'neutro' : 'color')), h('span', {}, c.hex.toUpperCase()))))),
    site?.fonts?.length && h('p', { class: 'muted', style: { margin: 0 } }, 'Tipografías en su web: ', h('span', { class: 'mono' }, site.fonts.map((f) => f.family).join(' · '))),
    p.study.research?.evidence?.length && h('div', { class: 'evidence' }, p.study.research.evidence.map((e) => h('div', {}, h('span', { class: 'mono' }, e.confidence), h('span', {}, e.claim, ' · ', safeUrl(e.source) ? h('a', { href: e.source, target: '_blank', rel: 'noopener noreferrer' }, new URL(e.source).hostname) : '')))),
  ));

  const refBlock = (title, text, list) => list.length ? h('section', { class: 'section' }, sectionHead(title, text), h('div', { class: 'contact' }, list.map((r, i) => frameView(r, i)))) : null;
  out.push(refBlock('Referencias de la marca', 'Imágenes de su web y piezas publicadas. Fija las que muestran su lenguaje.', p.study.brandRefs));
  out.push(refBlock('Referencias de la categoría', `Lo que se hace en ${s?.categoria || 'su categoría'}. Sirven para ver el surco y salir de él.`, p.study.categoryRefs));
  out.push(refBlock('Archivo de diseño', 'Carteles y tipografía históricos ligados al sujeto.', p.study.archiveRefs));

  // Tipografía
  if (p.study.pairs.length) {
    out.push(h('section', { class: 'section' },
      sectionHead('Referencias tipográficas', 'Parejas del catálogo DESIGN TOP, sin fuentes gastadas. Elige una.'),
      h('div', { class: 'specimens' }, p.study.pairs.map((x) => h('button', {
        class: 'specimen', 'aria-pressed': String(p.study.pair?.id === x.id),
        onclick: () => { p.study.pair = x; persist(); log('user', `Tipografía: ${x.display} + ${x.texto}`); renderAll(); },
      },
        h('div', { class: 'big', style: { fontFamily: `'${x.display}', var(--sans)`, fontWeight: 700 } }, p.brief.brand),
        h('div', { class: 'txt', style: { fontFamily: `'${x.texto}', var(--sans)` } }, x.voz || 'Texto de lectura para comprobar el color de la página y el ritmo de las líneas.'),
        h('div', { class: 'meta' }, h('span', { class: 'mono' }, `${x.display} / ${x.texto}`), h('span', {}, x.de_donde_sale || '')))))));
  }
  return out;
}

function directView() {
  const p = P();
  const d = p.direction;
  if (!d.routes.length) {
    return h('section', { class: 'section' }, sectionHead('Ruta de diseño', 'Cinco mundos derivados del sujeto de la marca.'),
      h('div', { class: 'empty' }, state.busy ? 'Derivando mundos…' : h('button', { class: 'btn primary', onclick: () => guarded('Dirigir', () => direct()) }, 'Derivar rutas')));
  }
  return [
    d.groove && h('div', { class: 'groove' }, h('b', {}, 'El surco que evito'), h('span', {}, `Pieza típica: ${d.groove.pieza_tipica || '—'}`), h('span', {}, `Opuesto previsible: ${d.groove.opuesto_previsible || '—'}`)),
    h('section', { class: 'section' },
      sectionHead('Rutas', d.routeId ? (d.rolled ? 'Elegida por sorteo entre las viables.' : 'Ruta elegida.') : 'Elige una o sortea entre las viables.',
        h('button', { class: 'btn small', onclick: rollRoute, disabled: Boolean(state.busy) }, 'Sortear'),
        h('button', { class: 'btn small quiet', onclick: () => guarded('Nuevas rutas', () => direct()), disabled: Boolean(state.busy) }, 'Otras rutas')),
      h('div', { class: 'routes' }, d.routes.map((r) => h('article', { class: 'route', 'data-chosen': String(d.routeId === r.id), 'data-viable': String(r.viable) },
        r.preview?.image ? h('div', { class: 'preview' }, h('img', { crossorigin: 'anonymous', ...developing(r.preview.revealedAt), src: media(r.preview.image.url), alt: `Vista previa de ${r.mundo}`, onclick: () => lightbox(media(r.preview.image.url)) }))
          : h('div', { class: 'band', 'aria-hidden': 'true' }, (r.paleta.length ? r.paleta : [{ hex: '#2b2621' }]).map((c) => h('i', { style: { background: c.hex } }))),
        !r.tesis ? h('div', { class: 'in' },
          h('h3', {}, r.mundo),
          h('p', { class: 'muted', style: { margin: 0 } }, r.por_que || ''),
          h('p', { class: 'faint', style: { margin: 0, fontSize: '13px' } }, r.pending ? 'Escribiendo la ruta…' : r.error ? `Sin ruta: ${r.error}` : 'Descartada: cae en el surco o no aguanta la pieza.'))
        : h('div', { class: 'in' },
          h('h3', {}, r.mundo),
          h('p', { class: 'thesis' }, r.tesis),
          h('dl', {},
            h('div', {}, h('dt', {}, 'Cómo se ve'), h('dd', {}, r.como_se_ve)),
            h('div', {}, h('dt', {}, 'Firma'), h('dd', {}, r.firma)),
            h('div', {}, h('dt', {}, 'Rechaza'), h('dd', {}, (r.rechaza || []).join(' · '))),
            r.titular && h('div', {}, h('dt', {}, 'Titular'), h('dd', { style: p.study.pair ? { fontFamily: `'${p.study.pair.display}'`, fontSize: '18px', color: 'var(--ink)' } : {} }, r.titular)),
            h('div', {}, h('dt', {}, 'Paleta'), h('dd', { class: 'mono' }, r.paleta.map((c) => `${c.hex} ${c.papel}`).join('  '))),
            r.pruebas && h('div', {}, h('dt', {}, 'Prueba de sustitución'), h('dd', {}, r.pruebas.sustitucion)),
            !r.viable && h('div', {}, h('dt', {}, 'Descartada'), h('dd', {}, 'Cae en el surco o no aguanta la pieza.')))),
        r.tesis && h('div', { class: 'act' },
          h('button', { class: d.routeId === r.id ? 'btn small primary' : 'btn small', onclick: () => chooseRoute(r.id), disabled: d.routeId === r.id }, d.routeId === r.id ? 'Elegida' : 'Elegir'),
          h('button', { class: 'btn small quiet', onclick: () => previewRoute(r.id), disabled: r.preview?.status === 'running' }, r.preview?.status === 'running' ? 'Revelando…' : r.preview?.image ? 'Otra vista previa' : 'Vista previa')))))),
    d.routeId && !p.production.items.length && h('div', {}, h('button', { class: 'btn primary', onclick: () => guarded('Producir', () => produce()), disabled: Boolean(state.busy) }, 'Revelar piezas')),
  ];
}

// El revelado dura 1,6 s; si la mesa se repinta a mitad, sigue donde iba.
function developing(at) {
  const since = at ? Date.now() - at : Infinity;
  return since < 1600
    ? { class: 'develop', style: { cursor: 'zoom-in', animationDelay: `-${since}ms` } }
    : { style: { cursor: 'zoom-in' } };
}

function scoreClass(v) { return v >= 70 ? 'good' : v >= 45 ? 'mid' : 'bad'; }

function printView(it, { verify = false } = {}) {
  const p = P();
  const ratio = (p.brief.aspect || '1:1').split(':').map(Number);
  const shot = h('div', { class: 'shot', style: { aspectRatio: `${ratio[0]} / ${ratio[1]}` } });
  if (it.image) {
    shot.append(h('img', { crossorigin: 'anonymous', src: media(it.image.url), alt: it.title, ...developing(it.revealedAt), onclick: () => lightbox(media(it.image.url), it.title) }));
  } else if (it.status === 'error') {
    shot.append(h('div', { class: 'safelight', style: { animation: 'none', background: 'none' } }, h('div', {}, h('b', {}, 'No se reveló'), h('div', { class: 'faint' }, clip(it.error, 140)))));
  } else {
    shot.append(h('div', { class: 'safelight' }, it.status === 'writing' ? 'Escribiendo el prompt…' : it.status === 'running' ? 'Revelando…' : `En cola${it.position ? ` · ${it.position}` : ''}`));
  }
  const ms = it.measure && !it.measure.error ? it.measure : null;
  return h('figure', { class: 'print', 'data-approved': String(it.approved) },
    shot,
    h('div', { class: 'head' }, h('b', {}, it.title), it.approved && h('span', { class: 'mono', style: { color: 'var(--ok)' } }, 'aprobada')),
    ms && h('div', { class: 'clusters', title: 'Colores dominantes medidos' }, ms.clusters.map((c) => h('i', { style: { background: c.hex, flex: c.share } }))),
    ms && h('div', { class: 'score' },
      h('span', { class: scoreClass(ms.score) }, `encaje ${ms.score}`),
      h('span', {}, `paleta ${ms.coverage}% del área`),
      h('span', {}, `contraste ${ms.contrast}`)),
    it.image && h('div', { class: 'tools' },
      h('button', { class: it.approved ? 'btn small primary' : 'btn small', onclick: () => { it.approved = !it.approved; persist(); renderAll(); } }, it.approved ? 'Aprobada' : 'Aprobar'),
      h('button', { class: 'btn small quiet', onclick: () => {
        const note = prompt('¿Qué cambio quieres en esta pieza?', verify && ms && ms.score < 60 ? 'Acercarla a la paleta de la ruta' : '');
        if (note) reviseItem(it, note);
      } }, 'Corregir'),
      h('button', { class: 'btn small quiet', onclick: () => {
        const v = { ...it, id: crypto.randomUUID(), title: `${it.title} · variación`, image: null, measure: null, approved: false, status: 'queued', upscale: null };
        p.production.items.unshift(v); persist(); develop(v);
      } }, 'Variación'),
      h('button', { class: 'btn small quiet', onclick: () => upscaleItem(it, '2k'), disabled: it.upscale?.status === 'running' }, it.upscale?.status === 'running' ? 'Ampliando…' : it.upscale?.status === 'done' ? '2K lista' : 'Ampliar 2K'),
      h('a', { class: 'btn small quiet', href: media((it.upscale?.image || it.image).url), download: '' }, 'Descargar')),
    it.status === 'error' && h('div', { class: 'tools' }, h('button', { class: 'btn small', onclick: () => develop(it) }, 'Reintentar')),
    h('details', {}, h('summary', {}, 'Prompt'), h('p', {}, it.prompt)));
}

function produceView() {
  const p = P();
  const rt = chosenRoute();
  const items = p.production.items;
  return h('section', { class: 'section' },
    sectionHead('Producción', rt ? `Ruta «${rt.mundo}». Cada pieza se revela con tu cuenta de Google Flow.` : 'Elige una ruta primero.',
      rt && h('button', { class: 'btn small', onclick: () => guarded('Producir', () => produce()), disabled: Boolean(state.busy) }, 'Otra tanda')),
    items.length ? h('div', { class: 'prints' }, items.map((it) => printView(it))) : h('div', { class: 'empty' }, state.busy ? 'Escribiendo los prompts…' : 'Aún sin piezas.'));
}

const measuring = new Set();
function verifyView() {
  const p = P();
  const rt = chosenRoute();
  const items = p.production.items.filter((i) => i.image).sort((a, b) => (b.measure?.score ?? -1) - (a.measure?.score ?? -1));
  // Piezas reveladas sin medir o con medición fallida: se intentan una vez por sesión.
  for (const it of items) {
    if ((!it.measure || it.measure.error) && !measuring.has(it.id)) { measuring.add(it.id); measureItem(it); }
  }
  return [
    h('section', { class: 'section' },
      sectionHead('Verificar', 'Cada pieza se mide contra la paleta de la ruta: encaje (presencia de cada color) y qué parte del área cae dentro de la paleta. Ordenadas de mejor a peor.'),
      rt && h('div', { class: 'swatches' }, rt.paleta.map((c) => h('div', { class: 'swatch' }, h('i', { style: { background: c.hex } }), h('b', {}, c.papel), h('span', {}, c.hex.toUpperCase())))),
      rt?.pruebas && h('div', { class: 'groove' },
        h('b', {}, 'Pruebas de la ruta'),
        h('span', {}, `Sustitución: ${rt.pruebas.sustitucion || '—'}`),
        h('span', {}, `Memoria: ${rt.pruebas.memoria || '—'}`)),
      items.length ? h('div', { class: 'prints' }, items.map((it) => printView(it, { verify: true }))) : h('div', { class: 'empty' }, 'Aún no hay piezas reveladas.')),
  ];
}

function deliverView() {
  const p = P();
  const rt = chosenRoute();
  const approved = p.production.items.filter((i) => i.approved && i.image);
  const list = approved.length ? approved : p.production.items.filter((i) => i.image).slice(0, 4);
  const [hero, ...rest] = list;
  return [
    h('section', { class: 'section' },
      sectionHead('Tablero', approved.length ? `${approved.length} pieza(s) aprobada(s).` : 'Sin piezas aprobadas: muestro las últimas.',
        h('button', { class: 'btn small', onclick: () => download(`${p.brief.brand}-guia.md`, guideMarkdown(), 'text/markdown') }, 'Guía .md'),
        h('button', { class: 'btn small quiet', onclick: () => download(`${p.brief.brand}-artgen.json`, JSON.stringify(p, null, 2), 'application/json') }, 'Proyecto .json')),
      h('div', { class: 'board' },
        hero ? h('div', { class: 'hero' }, h('img', { crossorigin: 'anonymous', src: media((hero.upscale?.image || hero.image).url), alt: hero.title, onclick: () => lightbox(media(hero.image.url)), style: { cursor: 'zoom-in' } })) : h('div', { class: 'hero empty' }, 'Sin piezas.'),
        h('div', { class: 'side' },
          h('div', { class: 'card' }, h('h5', {}, 'Ruta'), h('b', {}, rt?.mundo || '—'), h('p', { class: 'muted', style: { margin: 0 } }, rt?.tesis || '')),
          rt && h('div', { class: 'card' }, h('h5', {}, 'Paleta'), h('div', { class: 'swatches' }, rt.paleta.map((c) => h('div', { class: 'swatch', style: { width: '64px' } }, h('i', { style: { background: c.hex, height: '40px' } }), h('span', {}, c.hex.toUpperCase()))))),
          p.study.pair && h('div', { class: 'card' }, h('h5', {}, 'Tipografía'),
            h('div', { style: { fontFamily: `'${p.study.pair.display}'`, fontSize: '32px', lineHeight: 1, fontWeight: 700 } }, p.brief.brand),
            h('span', { class: 'mono' }, `${p.study.pair.display} / ${p.study.pair.texto}`)),
          h('div', { class: 'card' }, h('h5', {}, 'Archivos'), h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } }, `En tu equipo: ${state.health?.outDir || 'carpeta del motor'}`))),
        rest.length && h('div', { class: 'rest' }, rest.map((it) => h('img', { crossorigin: 'anonymous', src: media((it.upscale?.image || it.image).url), alt: it.title, onclick: () => lightbox(media(it.image.url)), style: { cursor: 'zoom-in' } }))))),
  ];
}

// ---------- ajustes ----------

function openSettings() {
  const s = llmSettings();
  const motorIn = h('input', { class: 'input', value: motorBase() });
  const base = h('input', { class: 'input', value: s.base, placeholder: 'Vacío: proveedores abiertos (ch.at → Pollinations)' });
  const model = h('input', { class: 'input', value: s.model, placeholder: 'el del proveedor' });
  const key = h('input', { class: 'input', value: s.key, type: 'password', placeholder: 'Vacío: sin clave', autocomplete: 'off' });
  const close = () => bg.remove();
  const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Ajustes' },
      h('h3', {}, 'Ajustes'),
      h('label', { class: 'field' }, h('span', {}, 'Motor local'), motorIn, h('small', {}, 'Dirección del motor que habla con Google Flow.')),
      h('label', { class: 'field' }, h('span', {}, 'Modelo de razonamiento (compatible con OpenAI)'), base, h('small', {}, 'Por defecto, proveedores abiertos sin cuenta ni clave. Pon aquí otro endpoint https compatible si quieres.')),
      h('div', { class: 'two', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
        h('label', { class: 'field' }, h('span', {}, 'Modelo'), model),
        h('label', { class: 'field' }, h('span', {}, 'Clave (opcional)'), key)),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button', { class: 'btn primary', onclick: () => { setMotorBase(motorIn.value.trim()); saveLlmSettings({ base: base.value.trim(), model: model.value.trim(), key: key.value.trim() }); close(); toast('Ajustes guardados.'); } }, 'Guardar'),
        h('button', { class: 'btn quiet', onclick: () => { resetLlmSettings(); close(); toast('Razonamiento restablecido a los proveedores abiertos.'); } }, 'Restablecer'),
        state.screen === 'studio' && h('button', { class: 'btn quiet', onclick: async () => {
          close();
          toast('Comprobando la sesión de Google Flow…', 6000);
          try { state.auth = await motor.auth(true); renderBar(); toast(state.auth.ready ? 'Sesión de Google Flow verificada.' : 'La sesión no está verificada. Sal y vuelve a entrar con Google.'); }
          catch (err) { toast(err.message); }
        } }, 'Comprobar sesión'))));
  document.body.append(bg);
  motorIn.focus();
}

// ---------- arranque ----------

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.screen === 'studio') {
    e.preventDefault();
    $('#composer textarea')?.focus();
  }
});

bootGate();
