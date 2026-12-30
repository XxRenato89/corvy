/**
 * Corvy — Direcciones visuales de las webs. Cada una tiene su mundo: letras, escena de portada y orden de colores.
 * Los colores salen de la marca y siempre se leen. La composición está en style.css. Autotest: node src/site/looks.js
 */
const { mix, readable, contrast, luminance, parse, toHex } = require('../lib/color');

// Letras libres (OFL) que se bajan una vez y se guardan con la web: la página no le avisa a nadie quién la visita.
const LOOKS = {
  // Afiche de calle: planos de color que cambian, letra gruesa y el producto encima.
  poster: { display: ['Bowlby One', 'bowlby-one', '400'], body: ['Instrument Sans', 'instrument-sans', 'vf'], primary: '#e63322', flow: ['brand', 'tint', 'deep', 'pop', 'bg'], services: 'stack' },
  // Plano de taller: el objeto con sus cotas, letra alta y angosta.
  workshop: { display: ['Big Shoulders Display', 'big-shoulders-display', 'vf'], body: ['Familjen Grotesk', 'familjen-grotesk', 'vf'], primary: '#1f5fd6', flow: ['tint', 'deep', 'bg', 'brand'], services: 'list' },
  // Vitrina: el producto como protagonista bajo una luz que sigue al mouse.
  showcase: { display: ['Unbounded', 'unbounded', 'vf'], body: ['Hanken Grotesk', 'hanken-grotesk', 'vf'], primary: '#5b3df5', flow: ['deep', 'bg', 'brand', 'tint'], services: 'list' },
  // Álbum: la foto manda, se abre a pantalla completa y se recorre de lado.
  album: { display: ['Marcellus', 'marcellus', '400'], body: ['Afacad', 'afacad', 'vf'], primary: '#1d5c63', flow: ['bg', 'deep', 'tint', 'brand'], services: 'rail' },
  // Papel recortado: formas a mano y color alegre.
  craft: { display: ['Grandstander', 'grandstander', 'vf'], body: ['Atkinson Hyperlegible Next', 'atkinson-hyperlegible-next', 'vf'], primary: '#ff6b4a', flow: ['pop', 'bg', 'brand', 'tint', 'deep'], services: 'stack' }
};
const THEMES = ['bg', 'tint', 'brand', 'pop', 'deep'];
const fontUrl = ([, id, kind]) => `https://cdn.jsdelivr.net/fontsource/fonts/${id}${kind === 'vf' ? ':vf@latest/latin-wght-normal.woff2' : `@latest/latin-${kind}-normal.woff2`}`;

/** Compañero del color de la marca: tono opuesto corrido, vivo y claro. */
function companion(hex) {
  const [r, g, b] = parse(hex).map((x) => x / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  if (d < 0.08) return '#ffc83d';
  const h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  // Azules, verdes y morados piden un cálido; los cálidos, un celeste o rosado.
  const to = h >= 75 && h < 200 ? 14 + (h - 75) * 0.12 : h >= 200 && h < 300 ? 44 : h >= 300 ? 172 : h < 28 ? 40 + h * 0.4 : 205;
  const [s, l] = [0.92, to > 160 ? 0.76 : to < 30 ? 0.68 : 0.6];
  const f = (n) => { const k = (n + to / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return toHex([f(0), f(8), f(4)].map((x) => x * 255));
}

/** Un ambiente completo sobre un color de fondo: texto, tenue, destacado y botón, todos legibles entre sí. */
function theme(bg, { brand, pop, deep }) {
  const light = luminance(bg) > 0.3;
  let base = light ? mix(deep, '#000000', 0.25) : '#ffffff';
  if (contrast(base, bg) < 4.6) base = readable(base, bg, 4.6);
  const strongFrom = [brand, pop].sort((a, b) => contrast(b, bg) - contrast(a, bg))[0];
  const mark = readable(strongFrom, bg, 3.6);
  const btn = contrast(pop, bg) >= 2 && !light ? pop : contrast(brand, bg) >= 2.4 ? brand : light ? deep : '#ffffff';
  const on = contrast('#ffffff', btn) >= 4.5 ? '#ffffff' : readable(mix(btn, '#000000', 0.8), btn, 4.5);
  return { bg, ink: base, muted: readable(mix(base, bg, 0.25), bg, 4.6), mark, btn, on, line: mix(base, bg, 0.78), card: mix(bg, light ? '#ffffff' : '#ffffff', light ? 0.55 : 0.09) };
}

function tokens(look, marca) {
  let brand = (marca.primary || LOOKS[look].primary).toLowerCase();
  if (luminance(brand) > 0.75 || luminance(brand) < 0.004) brand = LOOKS[look].primary; // blanco o negro no alcanzan para un sistema
  let pop = (marca.secondary && luminance(marca.secondary) > 0.12 && contrast(marca.secondary, brand) > 1.6 ? marca.secondary : companion(brand)).toLowerCase();
  if (contrast(pop, brand) < 1.3) pop = mix(pop, '#ffffff', 0.4);
  const deep = readable(mix(brand, '#05060a', 0.68), '#ffffff', 12);
  // Un color medio se oscurece apenas para llevar letra blanca, que se ve mejor que la negra.
  const solid = contrast('#ffffff', brand) >= 3 && contrast('#ffffff', brand) < 4.6 ? readable(brand, '#ffffff', 4.6) : brand;
  const p = { brand: solid, pop, deep };
  const bgs = { bg: '#ffffff', tint: mix(brand, '#ffffff', 0.84), brand: solid, pop, deep };
  return { ...p, themes: Object.fromEntries(THEMES.map((t) => [t, theme(bgs[t], p)])) };
}

module.exports = { LOOKS, THEMES, tokens, fontUrl };

if (require.main === module) {
  const assert = require('assert');
  for (const look of Object.keys(LOOKS)) for (const primary of [undefined, '#ffe066', '#0a2540', '#ff3d9a', '#ffffff', '#000000', '#7fb800', '#2f6b4f', '#808080']) {
    const t = tokens(look, { primary });
    for (const [name, x] of Object.entries(t.themes)) for (const [a, b, min] of [['ink', 'bg', 4.5], ['muted', 'bg', 4.5], ['mark', 'bg', 3.5], ['on', 'btn', 4.4]]) assert.ok(contrast(x[a], x[b]) >= min, `${look} ${primary} ${name}: ${a} sobre ${b} = ${contrast(x[a], x[b]).toFixed(2)}`);
    assert.ok(contrast(t.pop, t.brand) > 1.25, `${look} ${primary}: pop ${t.pop} se confunde con ${t.brand}`);
  }
  console.log('OK looks.js');
}
