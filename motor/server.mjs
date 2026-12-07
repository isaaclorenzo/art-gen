// Art Gen · Motor local
// Puente entre la web (GitHub Pages) y Google Flow a través de gflow-cli.
// Sin dependencias: Node 20+.
//
//   node motor/server.mjs            → escucha en http://127.0.0.1:7777
//
// Solo atiende a los orígenes permitidos (la web publicada y localhost) y
// solo escucha en loopback, así que nadie fuera de este equipo puede usarlo.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Flow } from './flow.mjs';
import { researchBrand, searchImages, guessSite } from './research.mjs';

const VERSION = '1.0.0';
const PORT = Number(process.env.ARTGEN_PORT || 7777);
const HOST = '127.0.0.1';

const OUT_DIR = process.env.ARTGEN_OUT ||
  path.join(os.homedir(), 'Downloads', 'Imagenes_claude', 'ArtGen');
fs.mkdirSync(OUT_DIR, { recursive: true });

const ALLOWED_ORIGINS = new Set([
  'https://isaaclorenzo.github.io',
  ...(process.env.ARTGEN_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);
const isAllowedOrigin = (o) =>
  ALLOWED_ORIGINS.has(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

const flow = new Flow({ outDir: OUT_DIR });

// Proveedores abiertos, sin cuenta, sin OAuth y sin clave, compatibles con OpenAI.
const OPEN_PROVIDERS = [
  { name: 'ch.at', base: 'https://ch.at/v1/chat/completions' },
  { name: 'Pollinations', base: 'https://text.pollinations.ai/openai', model: 'openai' },
];

async function askProvider(p, b) {
  const body = { messages: b.messages.slice(0, 40), temperature: b.temperature ?? 0.8 };
  if (p.model) body.model = p.model;
  if (b.json) body.response_format = { type: 'json_object' };
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'ArtGen/1.0' };
  if (p.key) headers.Authorization = `Bearer ${p.key}`;
  const url = /\/openai$|\/chat\/completions$/.test(p.base) ? p.base : `${p.base.replace(/\/$/, '')}/chat/completions`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) });
    const text = await res.text();
    if (res.status === 402 || res.status === 429) {
      // Límite del nivel gratuito: esperar lo que pida (máx. 60 s) y reintentar una vez.
      const wait = Number((text.match(/[Rr]etry after (\d+)/) || [])[1] || 0);
      if (attempt === 0 && wait > 0 && wait <= 60) { await new Promise((r) => setTimeout(r, (wait + 1) * 1000)); continue; }
    }
    if (!res.ok) throw new Error(`${p.name} respondió ${res.status}`);
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`${p.name}: respuesta ilegible`); }
    const msg = data.choices?.[0]?.message || {};
    if (!msg.content) throw new Error(`${p.name}: respuesta vacía`);
    if (b.json) {
      // Si la respuesta llega cortada (JSON inválido), se prueba el siguiente proveedor.
      const s = msg.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
      const a = s.indexOf('{'); const z = s.lastIndexOf('}');
      try { JSON.parse(s.slice(a, z + 1)); } catch { throw new Error(`${p.name}: JSON incompleto`); }
    }
    return { content: msg.content, reasoning: msg.reasoning || msg.reasoning_content || '', model: data.model || p.name, provider: p.name };
  }
  throw new Error(`${p.name}: límite alcanzado`);
}

// ---------- utilidades HTTP ----------

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

async function readJson(req, limit = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('JSON inválido'), { status: 400 }); }
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

async function serveMedia(res, rel) {
  const safe = path.normalize(decodeURIComponent(rel)).replace(/^([/\\])+/, '');
  const full = path.join(OUT_DIR, safe);
  if (!full.startsWith(OUT_DIR + path.sep)) return send(res, 400, { error: 'Ruta no válida' });
  try {
    const st = await fsp.stat(full);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'private, max-age=31536000, immutable',
      // La misma imagen se pide con y sin CORS (<img> y la medición de paleta): cachés separadas.
      Vary: 'Origin',
    });
    fs.createReadStream(full).pipe(res);
  } catch {
    send(res, 404, { error: 'No existe' });
  }
}

// ---------- rutas ----------

const routes = {
  'GET /health': async () => ({
    ok: true, name: 'art-gen-motor', version: VERSION,
    gflow: flow.available(), browser: flow.browser(), outDir: OUT_DIR, queue: flow.queueLength(),
  }),

  'GET /auth': async (_req, url) => flow.authStatus({ refresh: url.searchParams.get('refresh') === '1' }),

  'POST /auth/login': async () => flow.login(),

  'POST /generate': async (req) => {
    const b = await readJson(req);
    if (!b.prompt || typeof b.prompt !== 'string') throw Object.assign(new Error('Falta el prompt'), { status: 400 });
    return flow.enqueue({
      kind: 'generate',
      prompt: b.prompt.slice(0, 4000),
      model: b.model,
      aspect: b.aspect,
      count: b.count,
      refs: Array.isArray(b.refs) ? b.refs.slice(0, 6) : [],
      name: b.name,
    });
  },

  'POST /upscale': async (req) => {
    const b = await readJson(req);
    if (!b.mediaId) throw Object.assign(new Error('Falta mediaId'), { status: 400 });
    return flow.enqueue({ kind: 'upscale', mediaId: String(b.mediaId), scale: b.scale === '4k' ? '4k' : '2k', name: b.name });
  },

  'GET /jobs': async () => flow.listJobs(),

  // Razonamiento: el motor llama al proveedor abierto (Pollinations, sin clave)
  // como backend de la web. Acepta cualquier endpoint https compatible con OpenAI.
  'POST /llm': async (req) => {
    const b = await readJson(req, 2_000_000);
    if (!Array.isArray(b.messages) || !b.messages.length) throw Object.assign(new Error('Faltan mensajes'), { status: 400 });
    const custom = typeof b.base === 'string' && /^https:\/\//.test(b.base);
    const providers = custom ? [{ name: 'personalizado', base: b.base, model: b.model || undefined, key: b.key }] : OPEN_PROVIDERS;
    let lastErr;
    for (const p of providers) {
      try { return await askProvider(p, b); }
      catch (err) { lastErr = err; }
    }
    throw Object.assign(new Error(lastErr?.message || 'Ningún proveedor respondió'), { status: 502 });
  },

  // Material propio del usuario (fotos de producto, logo): escalón 1 de imagen en DESIGN TOP.
  'POST /upload': async (req) => {
    const b = await readJson(req, 16_000_000);
    const m = String(b.data || '').match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw Object.assign(new Error('Imagen no válida (PNG, JPG o WebP)'), { status: 400 });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 12 * 1024 * 1024) throw Object.assign(new Error('Máximo 12 MB'), { status: 413 });
    const dir = path.join(OUT_DIR, '_material');
    await fsp.mkdir(dir, { recursive: true });
    const base = String(b.name || 'material').replace(/\.[^.]+$/, '').normalize('NFD').replace(/[^\w-]+/g, '-').slice(0, 40) || 'material';
    const name = `${base}-${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    await fsp.writeFile(path.join(dir, name), buf);
    return { url: `/media/_material/${encodeURIComponent(name)}` };
  },

  'POST /research/brand': async (req) => {
    const b = await readJson(req);
    return researchBrand({ name: String(b.name || ''), url: b.url ? String(b.url) : '' });
  },

  'POST /research/site': async (req) => {
    const b = await readJson(req);
    return guessSite(Array.isArray(b.candidates) ? b.candidates.slice(0, 6).map(String) : []);
  },

  'GET /research/images': async (_req, url) =>
    searchImages(url.searchParams.get('q') || '', Number(url.searchParams.get('n') || 12), url.searchParams.get('source') || 'web'),
};

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return send(res, 403, { error: 'Origen no permitido' });
  }
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
      return serveMedia(res, url.pathname.slice('/media/'.length));
    }
    const jobMatch = url.pathname.match(/^\/jobs\/([a-f0-9-]{8,})$/);
    if (req.method === 'GET' && jobMatch) {
      const job = flow.getJob(jobMatch[1]);
      return job ? send(res, 200, job) : send(res, 404, { error: 'Trabajo no encontrado' });
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: 'No encontrado' });
    send(res, 200, await handler(req, url));
  } catch (err) {
    send(res, err.status || 500, { error: err.message || 'Error interno' });
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`[art-gen] El motor ya está en marcha en el puerto ${PORT}.`);
    process.exit(0);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`[art-gen] Motor ${VERSION} en http://${HOST}:${PORT}`);
  console.log(`[art-gen] Imágenes en ${OUT_DIR}`);
  console.log(`[art-gen] gflow: ${flow.available() ? flow.bin : 'NO ENCONTRADO'}`);
});
