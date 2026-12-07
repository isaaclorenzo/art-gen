// Investigación con evidencia: lee la web pública de la marca como la vería un
// visitante (HTML y hojas de estilo públicas) y busca referencias con licencia.
// Cada dato vuelve con su fuente, para que la web pueda mostrar de dónde sale.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36 ArtGen/1.0';
const WIKI_UA = 'ArtGen/1.0 (personal design research tool)';

function assertPublicUrl(raw) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); }
  catch { throw Object.assign(new Error('URL no válida'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Solo http(s)'), { status: 400 });
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '[::1]' || !h.includes('.')) {
    throw Object.assign(new Error('Dirección no pública'), { status: 400 });
  }
  return u;
}

async function get(url, { timeout = 12_000, max = 2_000_000, ua = UA, accept = '*/*' } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: accept, 'Accept-Language': 'es,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { reader.cancel(); break; }
    chunks.push(value);
  }
  return { url: res.url, type: res.headers.get('content-type') || '', text: Buffer.concat(chunks).toString('utf8') };
}

// ---------- colores ----------

const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

function parseColor(raw) {
  const s = raw.trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
    if (h.length === 8) { if (parseInt(h.slice(6), 16) < 128) return null; h = h.slice(0, 6); }
    if (h.length !== 6) return null;
    return '#' + h;
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/);
  if (m) {
    if (m[4] !== undefined) { const a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]); if (a < 0.5) return null; }
    return toHex(+m[1], +m[2], +m[3]);
  }
  return null;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const dist = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
function saturation(hex) {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

function extractColors(css, weights) {
  const counts = new Map();
  const add = (hex, w, src) => {
    if (!hex) return;
    const e = counts.get(hex) || { hex, score: 0, sources: new Set() };
    e.score += w; e.sources.add(src); counts.set(hex, e);
  };
  const re = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]{5,40}\)/g;
  for (const { text, source } of css) {
    // Variables con nombre de marca pesan más.
    for (const m of text.matchAll(/--[\w-]*(brand|primary|accent|main|theme)[\w-]*\s*:\s*([^;}{]+)/gi)) {
      add(parseColor(m[2]), 6, `${source} (variable ${m[0].split(':')[0].trim()})`);
    }
    for (const m of text.matchAll(re)) add(parseColor(m[0]), 1, source);
  }
  for (const w of weights) add(parseColor(w.value), w.weight, w.source);

  const sorted = [...counts.values()].sort((a, b) => b.score - a.score);
  const merged = [];
  for (const c of sorted) {
    const near = merged.find((m) => dist(m.hex, c.hex) < 22);
    if (near) { near.score += c.score; c.sources.forEach((s) => near.sources.add(s)); }
    else merged.push(c);
    if (merged.length > 40) break;
  }
  return merged.slice(0, 14).map((c) => ({
    hex: c.hex, score: c.score, neutral: saturation(c.hex) < 0.12,
    sources: [...c.sources].slice(0, 3),
  }));
}

// ---------- tipografías ----------

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|inherit|initial|unset|var\(|arial|helvetica( neue)?|segoe ui( emoji| symbol)?|roboto|apple color emoji|noto color emoji|times( new roman)?|georgia|verdana|tahoma|courier( new)?|sans|emoji)$/i;
const ICON = /icon|awesome|material symbols|material icons|glyph|swiper|slick|fontello|icomoon|dashicons|eicons/i;

function extractFonts(css, html) {
  // Variables CSS que guardan familias: --brand-font: "X", sans-serif
  const vars = new Map();
  for (const { text } of css) {
    for (const m of text.matchAll(/(--[\w-]+)\s*:\s*([^;}{]+)/g)) {
      if (!vars.has(m[1])) vars.set(m[1], m[2]);
    }
  }
  const resolve = (v, depth = 0) => {
    const m = v.trim().match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
    if (!m || depth > 4) return v;
    const val = vars.get(m[1]) || m[2] || '';
    return resolve(val.split(',')[0], depth + 1);
  };
  const counts = new Map();
  const add = (name, w, src) => {
    const n = resolve(name).replace(/["']/g, '').trim();
    if (!n || n.length > 40 || n.includes(':') || n.includes('(') || GENERIC.test(n) || ICON.test(n) || /fallback$/i.test(n)) return;
    const e = counts.get(n.toLowerCase()) || { family: n, score: 0, sources: new Set() };
    e.score += w; e.sources.add(src); counts.set(n.toLowerCase(), e);
  };
  for (const { text, source } of css) {
    for (const m of text.matchAll(/@font-face\s*{[^}]*font-family\s*:\s*([^;}]+)/gi)) add(m[1], 3, `${source} (@font-face)`);
    for (const m of text.matchAll(/font-family\s*:\s*([^;}{]+)/gi)) add(m[1].split(',')[0], 1, source);
    for (const m of text.matchAll(/(?:^|[;{\s])font\s*:[^;}{]*?\d(?:px|rem|em|%)[^;}{,]*?\s(["']?[A-Za-z][\w -]+["']?)\s*(?:,|;|})/gi)) add(m[1], 1, source);
  }
  for (const m of html.matchAll(/fonts\.googleapis\.com\/css2?\?([^"'\s>]+)/gi)) {
    for (const fam of m[1].split('&').filter((p) => p.startsWith('family='))) {
      add(decodeURIComponent(fam.slice(7).split(':')[0].replace(/\+/g, ' ')), 8, 'Google Fonts (enlace en el HTML)');
    }
  }
  for (const m of html.matchAll(/use\.typekit\.net\/(\w+)\.css/gi)) add(`Adobe Fonts (kit ${m[1]})`, 2, 'Adobe Fonts');
  return [...counts.values()].sort((a, b) => b.score - a.score).slice(0, 8)
    .map((f) => ({ family: f.family, score: f.score, sources: [...f.sources].slice(0, 3) }));
}

// ---------- HTML ----------

const attr = (tag, name) => (tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i')) || [])[1];
const decode = (s) => (s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function meta(html, key) {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const t = m[0];
    const k = (attr(t, 'property') || attr(t, 'name') || '').toLowerCase();
    if (k === key) return decode(attr(t, 'content'));
  }
  return '';
}

function abs(href, base) { try { return new URL(href, base).href; } catch { return null; } }

function extractImages(html, base) {
  const out = [];
  const seen = new Set();
  const push = (src, kind, alt = '') => {
    const u = abs(decode(src), base);
    if (!u || seen.has(u) || u.startsWith('data:') || /\.svg(\?|$)/i.test(u) && kind !== 'logo' || /pixel|tracking|spacer|1x1/i.test(u)) return;
    seen.add(u); out.push({ url: u, kind, alt: decode(alt).slice(0, 100) });
  };
  const og = meta(html, 'og:image') || meta(html, 'twitter:image');
  if (og) push(og, 'og');
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const t = m[0];
    const src = attr(t, 'src') || attr(t, 'data-src') || (attr(t, 'srcset') || '').split(/\s/)[0];
    if (!src) continue;
    const isLogo = /logo/i.test(t);
    push(src, isLogo ? 'logo' : 'img', attr(t, 'alt'));
    if (out.length > 24) break;
  }
  return out;
}

// ---------- investigación de marca ----------

export async function researchBrand({ name, url }) {
  const evidence = [];
  const result = { name, site: null, wiki: null, evidence, errors: [] };

  if (url) {
    try {
      const target = assertPublicUrl(url);
      const page = await get(target.href, { accept: 'text/html' });
      const html = page.text;
      const base = page.url;
      const css = [];
      for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css.push({ text: m[1], source: 'estilos en la página' });
      for (const m of html.matchAll(/style\s*=\s*"([^"]{4,400})"/gi)) css.push({ text: m[1], source: 'estilos en línea' });
      const sheets = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
        .filter((t) => /rel\s*=\s*["'][^"']*stylesheet/i.test(t)).map((t) => abs(decode(attr(t, 'href')), base)).filter(Boolean).slice(0, 6);
      await Promise.all(sheets.map(async (s) => {
        try { const r = await get(s, { max: 1_500_000, timeout: 10_000 }); css.push({ text: r.text, source: `CSS ${new URL(s).pathname.split('/').pop() || s}` }); }
        catch { /* hoja inaccesible */ }
      }));

      const themeColor = meta(html, 'theme-color');
      const weights = [];
      if (themeColor) weights.push({ value: themeColor, weight: 30, source: 'meta theme-color' });
      const tile = meta(html, 'msapplication-tilecolor');
      if (tile) weights.push({ value: tile, weight: 15, source: 'meta msapplication-TileColor' });

      const icons = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
        .filter((t) => /rel\s*=\s*["'][^"']*(icon|apple-touch)/i.test(t))
        .map((t) => abs(decode(attr(t, 'href')), base)).filter(Boolean);

      result.site = {
        url: base,
        title: decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).slice(0, 200),
        description: (meta(html, 'description') || meta(html, 'og:description')).slice(0, 500),
        siteName: meta(html, 'og:site_name'),
        themeColor: parseColor(themeColor || '') || null,
        headings: [...html.matchAll(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi)].map((m) => decode(m[1].replace(/<[^>]+>/g, ' '))).filter((h) => h && h.length < 140).slice(0, 8),
        colors: extractColors(css, weights),
        fonts: extractFonts(css, html),
        images: extractImages(html, base),
        icons: icons.slice(0, 4),
        stylesheetsRead: css.length,
      };
      evidence.push({ claim: 'Web oficial leída', source: base, confidence: 'alta' });
      if (result.site.colors.length) evidence.push({ claim: `${result.site.colors.length} colores medidos en su CSS`, source: base, confidence: 'media' });
      if (result.site.fonts.length) evidence.push({ claim: `Tipografías declaradas: ${result.site.fonts.slice(0, 3).map((f) => f.family).join(', ')}`, source: base, confidence: 'alta' });
    } catch (err) {
      result.errors.push(`Web: ${err.message}`);
    }
  }

  if (name) {
    // Buscar la marca, no un lugar o persona con el mismo nombre.
    const kind = { es: 'empresa marca', en: 'company brand' };
    const brandy = /empresa|compañía|marca|company|brand|corporation|fabricante|manufacturer|retailer|clothing|ropa|restaurant|cadena/i;
    for (const lang of ['es', 'en']) {
      try {
        const q = await get(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=6&format=json&srsearch=${encodeURIComponent(`${name} ${kind[lang]}`)}`, { ua: WIKI_UA, accept: 'application/json' });
        const hits = JSON.parse(q.text)?.query?.search || [];
        const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        const hit = hits.find((x) => norm(x.title).startsWith(norm(name)) && brandy.test(`${x.title} ${x.snippet}`));
        if (!hit) continue;
        const s = await get(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`, { ua: WIKI_UA, accept: 'application/json' });
        const j = JSON.parse(s.text);
        if (j.type === 'disambiguation') continue;
        result.wiki = { lang, title: j.title, description: j.description || '', extract: (j.extract || '').slice(0, 1200), thumbnail: j.thumbnail?.source || null, url: j.content_urls?.desktop?.page || null };
        evidence.push({ claim: `Ficha enciclopédica: ${j.title}`, source: result.wiki.url, confidence: 'media' });
        break;
      } catch { /* sin Wikipedia */ }
    }
  }
  return result;
}

// ---------- referencias con licencia ----------

async function fromArtic(query, size) {
  const out = [];
  const r = await get(`https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(query)}&limit=${size}&fields=id,title,image_id,artist_title,is_public_domain,date_display,classification_title`, { accept: 'application/json', ua: WIKI_UA });
  for (const it of JSON.parse(r.text).data || []) {
    if (!it.image_id) continue;
    out.push({
      id: `artic-${it.id}`,
      thumb: `https://www.artic.edu/iiif/2/${it.image_id}/full/400,/0/default.jpg`,
      url: `https://www.artic.edu/iiif/2/${it.image_id}/full/843,/0/default.jpg`,
      title: [it.title, it.date_display].filter(Boolean).join(', '),
      creator: it.artist_title || '', license: it.is_public_domain ? 'Dominio público' : 'Ver condiciones',
      source: `https://www.artic.edu/artworks/${it.id}`, provider: 'Art Institute of Chicago',
    });
  }
  return out;
}

async function fromOpenverse(query, size) {
  const out = [];
  const r = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${size}&mature=false`, { accept: 'application/json', ua: WIKI_UA });
  for (const it of JSON.parse(r.text).results || []) {
    out.push({
      id: it.id, thumb: it.thumbnail || it.url, url: it.url, title: it.title || '',
      creator: it.creator || '', license: `${(it.license || '').toUpperCase()} ${it.license_version || ''}`.trim(),
      source: it.foreign_landing_url || it.url, provider: it.provider || 'openverse',
    });
  }
  return out;
}

// source: 'web' (fotografía y diseño contemporáneo) | 'archivo' (carteles, tipografía, historia del diseño)
export async function searchImages(q, n = 12, source = 'web') {
  const query = String(q).trim().slice(0, 120);
  if (!query) return { query, results: [] };
  const size = Math.min(24, Math.max(3, n));
  const lists = await Promise.all([
    fromOpenverse(query, size).catch(() => []),
    source === 'archivo' ? fromArtic(query, size).catch(() => []) : Promise.resolve([]),
  ]);
  const results = [];
  const longest = Math.max(...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) results.push(l[i]);
  if (results.length < Math.min(6, size) && source !== 'archivo') {
    results.push(...await fromArtic(query, size).catch(() => []));
  }
  if (results.length < Math.min(6, size)) {
    try {
      const r = await get(`https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=${size}&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=480`, { ua: WIKI_UA, accept: 'application/json' });
      const pages = Object.values(JSON.parse(r.text)?.query?.pages || {});
      for (const p of pages) {
        const ii = p.imageinfo?.[0];
        if (!ii || !/\.(jpe?g|png|webp)$/i.test(ii.url)) continue;
        const md = ii.extmetadata || {};
        results.push({
          id: `commons-${p.pageid}`, thumb: ii.thumburl || ii.url, url: ii.url,
          title: p.title.replace(/^File:/, '').replace(/\.\w+$/, ''),
          creator: decode((md.Artist?.value || '').replace(/<[^>]+>/g, '')).slice(0, 80),
          license: md.LicenseShortName?.value || '', source: ii.descriptionurl, provider: 'wikimedia',
        });
      }
    } catch { /* sin Commons */ }
  }
  return { query, results: results.slice(0, size) };
}

export async function guessSite(candidates) {
  for (const c of candidates) {
    try {
      const u = assertPublicUrl(c);
      const r = await get(u.href, { timeout: 7000, max: 200_000, accept: 'text/html' });
      if (/html/i.test(r.type)) {
        const title = decode((r.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]).slice(0, 160);
        return { url: r.url, title };
      }
    } catch { /* probar el siguiente */ }
  }
  return { url: null };
}
