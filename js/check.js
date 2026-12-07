// Verificar: medición real de la imagen generada contra la paleta de la ruta.
// Cuantiza la imagen en OKLab y mide distancias perceptuales (ΔE OK ×100).

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function hexToOklab(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return rgbToOklab((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

function rgbToOklab(r8, g8, b8) {
  const r = srgbToLinear(r8 / 255), g = srgbToLinear(g8 / 255), b = srgbToLinear(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = src;
  });
}

export async function measure(src, palette) {
  const img = await loadImage(src);
  const S = 72;
  const c = document.createElement('canvas');
  c.width = S; c.height = Math.max(8, Math.round((S * img.naturalHeight) / img.naturalWidth));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  const px = [];
  for (let i = 0; i < data.length; i += 4) px.push({ rgb: [data[i], data[i + 1], data[i + 2]], lab: rgbToOklab(data[i], data[i + 1], data[i + 2]) });

  // k-means sencillo, k = 6, semillas repartidas por luminosidad.
  const K = 6;
  const sorted = [...px].sort((a, b) => a.lab[0] - b.lab[0]);
  let centers = Array.from({ length: K }, (_, k) => sorted[Math.floor(((k + 0.5) / K) * sorted.length)].lab.slice());
  let assign = new Array(px.length).fill(0);
  for (let it = 0; it < 8; it++) {
    px.forEach((p, i) => {
      let best = 0, bd = Infinity;
      centers.forEach((cn, k) => { const d = dE(p.lab, cn); if (d < bd) { bd = d; best = k; } });
      assign[i] = best;
    });
    centers = centers.map((cn, k) => {
      const mem = px.filter((_, i) => assign[i] === k);
      if (!mem.length) return cn;
      return [0, 1, 2].map((j) => mem.reduce((s, p) => s + p.lab[j], 0) / mem.length);
    });
  }
  const clusters = centers.map((cn, k) => {
    const mem = px.filter((_, i) => assign[i] === k);
    const rgb = mem.length ? [0, 1, 2].map((j) => mem.reduce((s, p) => s + p.rgb[j], 0) / mem.length) : [0, 0, 0];
    return { lab: cn, hex: toHex(rgb), share: mem.length / px.length };
  }).filter((x) => x.share > 0.01).sort((a, b) => b.share - a.share);

  const targets = (palette || []).map((p) => (typeof p === 'string' ? p : p.hex)).filter((h) => /^#[0-9a-f]{6}$/i.test(h || ''));
  const perColor = targets.map((hex) => {
    const lab = hexToOklab(hex);
    const d = Math.min(...clusters.map((cl) => dE(lab, cl.lab)));
    return { hex, d: Math.round(d) };
  });
  const inPalette = clusters.filter((cl) => targets.some((h) => dE(hexToOklab(h), cl.lab) < 12)).reduce((s, cl) => s + cl.share, 0);
  const presence = perColor.length ? perColor.reduce((s, p) => s + Math.max(0, 1 - p.d / 25), 0) / perColor.length : 0;
  const Ls = px.map((p) => p.lab[0]).sort((a, b) => a - b);
  const contrast = Ls[Math.floor(Ls.length * 0.95)] - Ls[Math.floor(Ls.length * 0.05)];

  return {
    score: Math.round((presence * 0.6 + Math.min(1, inPalette / 0.6) * 0.4) * 100),
    presence: Math.round(presence * 100),
    coverage: Math.round(inPalette * 100),
    contrast: Math.round(contrast * 100),
    clusters: clusters.map(({ hex, share }) => ({ hex, share: Math.round(share * 100) })),
    perColor,
  };
}
