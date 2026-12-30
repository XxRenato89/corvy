/** Corvy — Colores: mezclar, medir contraste y ajustar hasta que un texto se lea. Autotest: node src/lib/color.js */
const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => `#${c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;
/** t = 0 deja a; t = 1 deja b. */
const mix = (a, b, t) => { const [x, y] = [parse(a), parse(b)]; return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const luminance = (hex) => { const [r, g, b] = parse(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Acerca el color a negro o blanco hasta que contraste con el fondo. */
function readable(hex, bg, min = 4.5) {
  const goal = luminance(bg) > 0.18 ? '#000000' : '#ffffff';
  for (let t = 0; t <= 1; t += 0.04) { const c = mix(hex, goal, t); if (contrast(c, bg) >= min) return c; }
  return goal;
}

module.exports = { mix, contrast, luminance, readable, parse, toHex };

if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(mix('#000000', '#ffffff', 0.5), '#808080');
  assert.strictEqual(Math.round(contrast('#000000', '#ffffff')), 21);
  for (const c of ['#ffe066', '#123456', '#ff3d9a', '#ffffff', '#000000']) for (const bg of ['#ffffff', '#101010', c]) assert.ok(contrast(readable(c, bg), bg) >= 4.5, `${c} sobre ${bg}`);
  console.log('OK color.js');
}
