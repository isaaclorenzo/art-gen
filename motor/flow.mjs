// Cola de trabajos sobre gflow-cli. Una generación a la vez (el perfil de Flow
// admite un solo navegador). La ventana de Chrome de gflow se abre fuera de la
// pantalla, así que el usuario nunca la ve.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const JOB_TIMEOUT_MS = 8 * 60 * 1000;
const AUTH_TTL_MS = 10 * 60 * 1000;
const MODELS = new Set(['nano2', 'nano-pro', 'imagen4', 'nano2-lite']);
const ASPECTS = new Set(['9:16', '16:9', '1:1', '4:3', '3:4']);

function findGflow() {
  if (process.env.GFLOW_BIN && fs.existsSync(process.env.GFLOW_BIN)) return process.env.GFLOW_BIN;
  const exe = process.platform === 'win32' ? 'gflow.exe' : 'gflow';
  const candidates = [];
  if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'uv', 'tools', 'gflow-cli', 'Scripts', exe));
  candidates.push(path.join(os.homedir(), '.local', 'bin', exe));
  // Instalación hecha desde la app de escritorio de Claude (AppData virtualizado).
  const pkgs = path.join(os.homedir(), 'AppData', 'Local', 'Packages');
  try {
    for (const d of fs.readdirSync(pkgs)) {
      if (d.startsWith('Claude_')) {
        candidates.push(path.join(pkgs, d, 'LocalCache', 'Roaming', 'uv', 'tools', 'gflow-cli', 'Scripts', exe));
      }
    }
  } catch { /* no hay carpeta de paquetes */ }
  for (const c of candidates) if (fs.existsSync(c)) return c;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['gflow'], { encoding: 'utf8', windowsHide: true });
  const first = (which.stdout || '').split(/\r?\n/).find(Boolean);
  return first || null;
}

const slugify = (s) => String(s || 'pieza').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'pieza';

function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

export class Flow {
  constructor({ outDir }) {
    this.outDir = outDir;
    this.bin = findGflow();
    this.jobs = new Map();
    this.queue = [];
    this.running = null;
    this.auth = { state: 'unknown', checkedAt: 0, profile: null, detail: '' };
    this.authProbe = null;
    this.loginProc = null;
  }

  available() { return Boolean(this.bin); }

  // gflow necesita Google Chrome (o el Chromium de Playwright) para pasar el reCAPTCHA de Flow.
  browser() {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const chrome = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/opt/google/chrome/chrome',
    ].some((p) => fs.existsSync(p));
    let chromium = false;
    try { chromium = fs.readdirSync(path.join(local, 'ms-playwright')).some((d) => d.startsWith('chromium')); } catch { /* no hay */ }
    return { chrome, chromium, ok: chrome || chromium };
  }
  queueLength() { return this.queue.length + (this.running ? 1 : 0); }

  run(args, { timeout = JOB_TIMEOUT_MS } = {}) {
    return new Promise((resolve) => {
      if (!this.bin) return resolve({ code: -1, stdout: '', stderr: 'gflow no está instalado' });
      const child = spawn(this.bin, args, {
        windowsHide: true,
        env: { ...process.env, GFLOW_CLI_UPDATE_CHECK: '0', PYTHONIOENCODING: 'utf-8', PYTHONWARNINGS: 'ignore', NO_COLOR: '1' },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      const timer = setTimeout(() => { child.kill(); stderr += '\n[art-gen] tiempo agotado'; }, timeout);
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
      child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err) }); });
    });
  }

  // ---------- sesión ----------

  async authStatus({ refresh = false } = {}) {
    const fresh = Date.now() - this.auth.checkedAt < AUTH_TTL_MS;
    if (!refresh && fresh && this.auth.state !== 'unknown') return this.publicAuth();
    // El perfil de Flow admite un solo navegador: no se comprueba mientras genera o inicia sesión.
    if (this.running || this.loginProc) return this.publicAuth();
    if (!this.authProbe) {
      this.authProbe = (async () => {
        const r = await this.run(['auth', 'status'], { timeout: 90_000 });
        const out = `${r.stdout}\n${r.stderr}`;
        const prof = out.match(/profile_([^\s\\/]+)/);
        if (prof) this.auth.profile = prof[1];
        if (/Flow app session verified/i.test(out)) this.auth.state = 'ready';
        else if (/but not to the Flow app/i.test(out)) this.auth.state = 'google-only';
        else if (/No sign-in detected|No profiles|no profile/i.test(out)) this.auth.state = 'signed-out';
        else this.auth.state = 'unverified';
        this.auth.detail = (out.match(/^(?!\{).*(session|sign|Signed).*$/im) || [''])[0].trim().slice(0, 200);
        this.auth.checkedAt = Date.now();
      })().finally(() => { this.authProbe = null; });
    }
    await this.authProbe;
    return this.publicAuth();
  }

  publicAuth() {
    return {
      state: this.auth.state,
      ready: this.auth.state === 'ready',
      account: this.auth.profile,
      loginInProgress: Boolean(this.loginProc),
      loginExit: this.loginExit ?? null,
      loginMessage: (this.loginLog || '').split(/\r?\n/).map((l) => l.trim())
        .filter((l) => l && !l.startsWith('{') && !/SyntaxWarning|GetObjectText|SpawnInstance|wmi\.py|^"""|^`/.test(l)).slice(-3).join(' ').slice(0, 300),
      checkedAt: this.auth.checkedAt,
      gflow: this.available(),
      browser: this.browser(),
    };
  }

  async login() {
    if (!this.bin) throw Object.assign(new Error('gflow no está instalado en este equipo'), { status: 503 });
    if (this.loginProc) return { started: true, already: true };
    if (!this.browser().ok) throw Object.assign(new Error('Falta Google Chrome en este equipo: instálalo para iniciar sesión en Google Flow.'), { status: 424 });
    // La única ventana visible de todo el sistema: la de inicio de sesión de Google.
    const args = ['auth', 'login'];
    if (this.auth.profile) args.push('--profile', this.auth.profile);
    const child = spawn(this.bin, args, {
      windowsHide: true,
      env: { ...process.env, GFLOW_CLI_UPDATE_CHECK: '0', PYTHONIOENCODING: 'utf-8' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.loginProc = child;
    this.loginLog = '';
    const keep = (d) => { this.loginLog = (this.loginLog + d).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('close', (code) => {
      this.loginExit = code;
      this.loginProc = null;
      this.auth.checkedAt = 0;
      this.authStatus({ refresh: true }).catch(() => {});
    });
    return { started: true };
  }

  // ---------- trabajos ----------

  enqueue(spec) {
    const id = crypto.randomUUID();
    const job = {
      id, kind: spec.kind, status: 'queued', createdAt: Date.now(),
      prompt: spec.prompt || null, images: [], error: null,
    };
    this.jobs.set(id, { ...job, spec });
    this.queue.push(id);
    this.pump();
    return this.getJob(id);
  }

  getJob(id) {
    const j = this.jobs.get(id);
    if (!j) return null;
    const { spec, ...pub } = j;
    pub.position = j.status === 'queued' ? this.queue.indexOf(id) + 1 : 0;
    return pub;
  }

  listJobs() {
    return [...this.jobs.values()].slice(-50).map((j) => this.getJob(j.id));
  }

  async pump() {
    if (this.running || !this.queue.length) return;
    const id = this.queue.shift();
    const job = this.jobs.get(id);
    this.running = id;
    job.status = 'running';
    job.startedAt = Date.now();
    try {
      if (!this.browser().ok) throw new Error('Falta Google Chrome en este equipo: Google Flow solo acepta Chrome. Instálalo y vuelve a intentarlo.');
      if (job.kind === 'upscale') await this.doUpscale(job);
      else await this.doGenerate(job);
      job.status = 'done';
    } catch (err) {
      job.status = 'error';
      job.error = err.message || String(err);
    } finally {
      job.finishedAt = Date.now();
      this.running = null;
      setImmediate(() => this.pump());
    }
  }

  async downloadRef(ref, dir) {
    if (typeof ref !== 'string') return null;
    const m = ref.match(/\/media\/(.+)$/);
    if (m && /^https?:\/\/(127\.0\.0\.1|localhost)/.test(ref)) {
      const full = path.join(this.outDir, decodeURIComponent(m[1]));
      return full.startsWith(this.outDir + path.sep) && fs.existsSync(full) ? full : null;
    }
    if (!/^https:\/\//.test(ref)) return null;
    const res = await fetch(ref, { headers: { 'User-Agent': 'ArtGen/1.0 (+reference fetch)' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : '.jpg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) return null;
    const file = path.join(dir, `ref-${crypto.createHash('sha1').update(ref).digest('hex').slice(0, 10)}${ext}`);
    await fsp.writeFile(file, buf);
    return file;
  }

  async doGenerate(job) {
    const s = job.spec;
    const folder = slugify(s.name);
    const dir = path.join(this.outDir, folder);
    const tmp = path.join(dir, `.job-${job.id.slice(0, 8)}`);
    await fsp.mkdir(tmp, { recursive: true });

    const refs = [];
    for (const r of s.refs || []) {
      try { const p = await this.downloadRef(r, tmp); if (p) refs.push(p); } catch { /* referencia inválida */ }
    }

    const model = MODELS.has(s.model) ? s.model : 'nano2';
    const aspect = ASPECTS.has(s.aspect) ? s.aspect : '1:1';
    const count = Math.min(4, Math.max(1, Number(s.count) || 1));
    const args = refs.length
      ? ['image', 'i2i', s.prompt, ...refs.flatMap((p) => ['--ref', p])]
      : ['image', 't2i', s.prompt];
    args.push('--model', model, '--aspect', aspect, '-n', String(count), '--out', tmp, '--json',
      '--project-name', `Art Gen · ${s.name || 'proyecto'}`.slice(0, 80));

    const r = await this.run(args);
    const payload = parseJson(r.stdout);
    if (!payload || payload.status !== 'ok') {
      const e = payload?.error;
      const msg = e ? `${e.title || e.class}: ${e.detail || ''}`.trim() : (r.stderr.split('\n').filter(Boolean).slice(-2).join(' ') || 'Flow no devolvió imágenes');
      if (/auth|sign|session|login/i.test(msg)) { this.auth.state = 'google-only'; this.auth.checkedAt = Date.now(); }
      throw new Error(msg.slice(0, 400));
    }
    this.auth.state = 'ready';
    this.auth.checkedAt = Date.now();

    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    let i = 0;
    for (const img of payload.images || []) {
      i += 1;
      const src = img.local_path;
      const name = `${folder}-${stamp}-${i}${path.extname(src) || '.png'}`;
      const dest = path.join(dir, name);
      try { await fsp.rename(src, dest); } catch { await fsp.copyFile(src, dest); }
      job.images.push({
        url: `/media/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`,
        file: dest,
        mediaId: img.media_name,
        width: img.dimensions?.width || null,
        height: img.dimensions?.height || null,
        seed: img.seed ?? null,
        model, aspect,
      });
    }
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  async doUpscale(job) {
    const s = job.spec;
    const folder = slugify(s.name || 'upscale');
    const dir = path.join(this.outDir, folder);
    const tmp = path.join(dir, `.up-${job.id.slice(0, 8)}`);
    await fsp.mkdir(tmp, { recursive: true });
    const r = await this.run(['image', 'upscale', s.mediaId, '--scale', s.scale, '--out', tmp]);
    const files = (await fsp.readdir(tmp)).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
    if (r.code !== 0 || !files.length) {
      throw new Error((r.stderr.split('\n').filter(Boolean).slice(-2).join(' ') || 'No se pudo ampliar').slice(0, 400));
    }
    for (const f of files) {
      const name = `${folder}-${s.scale}-${f}`;
      await fsp.rename(path.join(tmp, f), path.join(dir, name));
      job.images.push({ url: `/media/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`, file: path.join(dir, name), mediaId: s.mediaId, scale: s.scale });
    }
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
