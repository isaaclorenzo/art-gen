// Cliente del motor local (puente a Google Flow). La web nunca habla con
// Google Flow directamente: todo pasa por el motor en 127.0.0.1.

const KEY = 'artgen.motor';
export const motorBase = () => localStorage.getItem(KEY) || 'http://127.0.0.1:7777';
export const setMotorBase = (u) => localStorage.setItem(KEY, u.replace(/\/$/, ''));

async function req(path, { method = 'GET', body, timeout = 30_000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(motorBase() + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Motor: ${res.status}`);
    return data;
  } finally {
    clearTimeout(t);
  }
}

export const media = (url) => (url && url.startsWith('/media/') ? motorBase() + url : url);

export const motor = {
  health: () => req('/health', { timeout: 2500 }),
  auth: (refresh = false) => req(`/auth${refresh ? '?refresh=1' : ''}`, { timeout: 100_000 }),
  login: () => req('/auth/login', { method: 'POST' }),
  research: (name, url) => req('/research/brand', { method: 'POST', body: { name, url }, timeout: 60_000 }),
  site: (candidates) => req('/research/site', { method: 'POST', body: { candidates }, timeout: 40_000 }),
  images: (q, n = 12, source = 'web') => req(`/research/images?q=${encodeURIComponent(q)}&n=${n}&source=${source}`, { timeout: 40_000 }),
  generate: (spec) => req('/generate', { method: 'POST', body: spec }),
  upscale: (mediaId, scale, name) => req('/upscale', { method: 'POST', body: { mediaId, scale, name } }),
  upload: (name, dataUrl) => req('/upload', { method: 'POST', body: { name, data: dataUrl }, timeout: 60_000 }),
  job: (id) => req(`/jobs/${id}`),
};

// Espera a que un trabajo termine, avisando de cada cambio.
export async function waitJob(id, onTick) {
  for (;;) {
    let j;
    try { j = await motor.job(id); }
    catch (err) { onTick?.({ status: 'lost', error: err.message }); await new Promise((r) => setTimeout(r, 4000)); continue; }
    onTick?.(j);
    if (j.status === 'done' || j.status === 'error') return j;
    await new Promise((r) => setTimeout(r, 2500));
  }
}
