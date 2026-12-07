// Razonamiento con proveedores abiertos, sin OAuth ni clave (ch.at y, de
// respaldo, Pollinations), compatibles con OpenAI. En Ajustes se puede poner
// cualquier otro endpoint. Las llamadas salen desde el motor local, que hace de
// backend: el nivel anónimo de estos servicios no admite peticiones de navegador.
import { motorBase } from './motor.js';

// base vacía = cadena de proveedores abiertos del motor (ch.at → Pollinations).
const DEFAULTS = { base: '', model: '', key: '' };
const KEY = 'artgen.llm';

export function llmSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
export function saveLlmSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }
export function resetLlmSettings() { localStorage.removeItem(KEY); }

// Una petición a la vez: el nivel anónimo está limitado por IP.
let chain = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(messages, { json = true, temperature = 0.8, signal } = {}) {
  const s = llmSettings();
  const payload = { base: s.base, model: s.model, key: s.key || undefined, messages, temperature, json, seed: Math.floor(Math.random() * 1e6) };

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${motorBase()}/llm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(data.error || `El modelo está ocupado (${res.status})`);
        await sleep(4000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(data.error || `El modelo respondió ${res.status}`);
      return data;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      lastErr = err;
      await sleep(2500 * (attempt + 1));
    }
  }
  throw lastErr || new Error('No se pudo contactar con el modelo');
}

function parseJson(text) {
  if (!text) return null;
  const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(clean); } catch { /* sigue */ }
  const a = clean.indexOf('{');
  const b = clean.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(clean.slice(a, b + 1)); } catch { /* sigue */ } }
  return null;
}

// Algunos modelos repiten la entrada y meten la respuesta en una clave
// («formato», «respuesta»…). Busca el primer objeto anidado que valide.
function unwrap(data, validate) {
  if (!data || !validate || validate(data)) return data;
  const queue = [data];
  for (let depth = 0; depth < 3 && queue.length; depth++) {
    for (const obj of queue.splice(0)) {
      for (const v of Object.values(obj)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          if (validate(v)) return v;
          queue.push(v);
        }
      }
    }
  }
  return data;
}

// Devuelve { data, reasoning, model }. Reintenta una vez si el JSON no es válido
// o si `validate` lo rechaza.
export function think(messages, { validate, temperature, signal } = {}) {
  const run = async () => {
    let r = await call(messages, { temperature, signal });
    let data = unwrap(parseJson(r.content), validate);
    if (!data || (validate && !validate(data))) {
      const retry = [...messages, { role: 'assistant', content: r.content.slice(0, 2000) },
        { role: 'user', content: 'La respuesta no cumple el formato pedido. No repitas los datos. Devuelve SOLO el objeto JSON de RESPUESTA, con sus claves en el nivel superior.' }];
      r = await call(retry, { temperature: 0.4, signal });
      data = unwrap(parseJson(r.content), validate);
      if (!data || (validate && !validate(data))) throw new Error('El modelo no devolvió un resultado utilizable. Vuelve a intentarlo.');
    }
    return { data, reasoning: r.reasoning, model: r.model };
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
