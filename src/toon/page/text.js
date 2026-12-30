/** Corvy — Letras con tinta, globos, carteles numerados y efectos dibujados encima de la escena. */
import { W, H, INK, YELLOW, clamp, span, easeIn, spring, popIn, rnd, at, ink, line, box, dot } from './ease.js';

export const FAT = 'Corvy Fat'; // negra cursiva
export const PLAIN = 'Corvy Plain';
const font = (c, px, family = FAT) => { c.font = `${px}px "${family}"`; };
const width = (c, s, px, family) => { font(c, px, family); return c.measureText(s).width; };

/** Letras con borde grueso. */
export const inked = (c, s, x, y, px, color, { border = 0.27, edge = INK, family = FAT, align = 'center' } = {}) => {
  font(c, px, family);
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = px * border;
  c.strokeStyle = edge;
  c.strokeText(s, x, y + px * 0.045);
  c.fillStyle = color;
  c.fillText(s, x, y);
};

/** Margen de seguridad: con el rebote incluido, nada pasa de aquí. */
export const SAFE = 488;
export const fit = (e, half) => Math.min(e, SAFE / half);

/** Título de una a tres líneas; la última va en amarillo. */
export const headline = (c, t, lines, a, b, { y = 236, px = 124, colors } = {}) => {
  if (t < a || t > b + 0.15) return;
  let top = y;
  lines.forEach((s, i) => {
    const full = width(c, s, px);
    const size = Math.min(px, (px * 850) / full);
    const half = (full * size) / px / 2 + size * 0.17;
    const last = i === lines.length - 1 && lines.length > 1;
    at(c, W / 2, top, fit(popIn(t, a + i * 0.09, b), half), () => inked(c, s, 0, 0, size, colors?.[i] || (last ? YELLOW : '#fff')), -0.03);
    top += size * 0.62 + (px * 0.56);
  });
};

/** Cartel: círculo con número y nombre. */
export const badge = (c, t, n, text, color, a, b) => {
  const e = popIn(t, a, b, 2.3, 0.45);
  if (t < a || e <= 0.01) return;
  const full = width(c, text, 86);
  const k = Math.min(1, 600 / full);
  const w = full * k + 90;
  at(c, W / 2, 250, fit(e, (w + 185) / 2 + 14), () => {
    const x0 = -(w + 150 - 34) / 2;
    c.beginPath(); c.moveTo(x0 + 70, -72); c.lineTo(x0 + 150 + w, -72); c.lineTo(x0 + 130 + w, 72); c.lineTo(x0 + 70, 72); c.closePath();
    ink(c, '#fff', 16);
    c.save(); c.translate(x0 + 158 + (w - 20) / 2, 4); c.scale(k, k); font(c, 86); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = INK; c.fillText(text, 0, 0); c.restore();
    dot(c, x0 + 70, 0, 104);
    ink(c, color, 18);
    if (n === '★') {
      c.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? 26 : 60; const q = (i * Math.PI) / 5 - Math.PI / 2; c.lineTo(x0 + 70 + Math.cos(q) * r, Math.sin(q) * r); }
      c.closePath(); ink(c, '#fff', 14);
    } else inked(c, n, x0 + 64, 0, n.length > 1 ? 104 : 142, '#fff');
  }, -0.035);
};

/** Globo de diálogo; (x, y) es la punta. side: hacia dónde se abre. */
export const bubble = (c, t, lines, x, y, side, a, b, { px = 58, bg = '#fff', color = INK } = {}) => {
  const e = popIn(t, a, b);
  if (t < a || e <= 0.01) return;
  const w = Math.max(...lines.map((s) => width(c, s, px))) + px * 1.3;
  const h = lines.length * px * 1.14 + px * 0.95;
  const q = clamp(x + side * w * 0.28, w / 2 + 26, W - w / 2 - 26) - x;
  at(c, x, y, e, () => {
    box(c, q - w / 2, -h - 52, w, h, Math.min(h / 2, px * 0.85));
    ink(c, bg, 14);
    c.beginPath(); c.moveTo(side * 34 - 28, -62); c.lineTo(0, 0); c.lineTo(side * 34 + 30, -62);
    ink(c, bg, 14);
    c.fillStyle = bg;
    c.fillRect(side * 34 - 34, -84, 74, 24);
    lines.forEach((s, i) => { font(c, px); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(s, q, -h - 52 + px * 1.06 + i * px * 1.14); });
  });
};

const note = (c, color) => {
  for (const [w, k] of [[22, INK], [9, color]]) line(c, [[-22, 34], [-22, -30], [30, -44], [30, 20]], w, k);
  line(c, [[-22, -14], [30, -28]], 9, color);
  for (const [x, y] of [[-34, 36], [18, 22]]) { c.beginPath(); c.ellipse(x, y, 19, 14, -0.3, 0, 7); ink(c, color, 9); }
};

/** Efectos: cada uno recibe el segundo, el lugar del pasajero y cuánto lleva encendido. */
export const EFFECTS = {
  zzz: (c, t, u, [x, y]) => { for (let i = 0; i < 4; i++) { const f = (u * 0.32 + i / 4) % 1; at(c, x - 40 - 110 * f + 14 * Math.sin(f * 8), y + 40 - 330 * f, 0.5 + 0.7 * f, () => inked(c, 'Z', 0, 0, 84, '#fff'), 0.1, clamp(f * 6) * (1 - f) * 1.6); } },
  notes: (c, t, u, [x, y]) => {
    const color = ['#ffe14a', '#4ad8ff', '#b6f04a', '#fff', '#ffe14a'][Math.floor(u / 1.25) % 5];
    for (let i = 0; i < 6; i++) { const f = (u * 0.42 + i / 6) % 1; at(c, x + (i % 2 ? 1 : -1) * (90 + 330 * f) + 180 * f + 40 * Math.sin(f * 7 + i), y + 420 - 420 * f + 40 * Math.sin(i * 2 + f * 9), 0.75 + 0.35 * rnd(i, 3), () => note(c, color), 0.25 * Math.sin(t * 5 + i), clamp(f * 8) * clamp((1 - f) * 5)); }
  },
  disco: (c, t, u) => { const f = u % 1.25; if (u < 0.5 || f > 0.4) return; c.fillStyle = ['#ffc20e', '#3fe08a', '#4ad8ff', '#ff8a3a'][Math.floor(u / 1.25) % 4]; c.globalAlpha = 0.34 * (1 - f / 0.4); c.fillRect(0, 0, W, H); c.globalAlpha = 1; },
  crumbs: (c, t, u, [x, y]) => {
    for (let i = 0; i < 70; i++) {
      const born = i * 0.055;
      if (u < born) continue;
      const f = (u - born) % 1.9;
      const px = x + 175 + (rnd(i, 1) - 0.32) * 420 * Math.min(1, f * 1.7);
      const py = y + 235 - 190 * f * rnd(i, 2) + 420 * f * f;
      const stop = y + 505 - 45 * rnd(i, 4); // el tablero: adentro del auto, no sobre el capó
      dot(c, px, Math.min(py, stop), (7 + 5 * rnd(i, 5)) * clamp((1.9 - f) * 5));
      ink(c, i % 3 ? '#ffb84a' : '#e8923a', 5);
    }
  },
  smoke: (c, t, u, [x, y]) => { for (let i = 9; i >= 0; i--) { const f = (u * 0.3 + i / 10) % 1; at(c, x + 200 + 60 * Math.sin(i * 2 + f * 5), y + 520 - 620 * f, 0.5 + 1.2 * f, () => { dot(c, 0, 0, 62); ink(c, '#c9c2d8', 11); }, 0, clamp((1 - f) * 2) * clamp(f * 8)); } },
  hearts: (c, t, u, [x, y]) => { for (let i = 0; i < 6; i++) { const f = (u * 0.4 + i / 6) % 1; at(c, x + 200 * (rnd(i, 1) - 0.5) + 30 * Math.sin(f * 9), y + 160 - 420 * f, 0.6 + 0.6 * rnd(i, 2), () => { c.beginPath(); c.moveTo(0, 40); c.bezierCurveTo(-70, -10, -40, -62, 0, -26); c.bezierCurveTo(40, -62, 70, -10, 0, 40); c.closePath(); ink(c, '#ff4f7a', 11); }, 0.2 * Math.sin(t * 4 + i), clamp((1 - f) * 3)); } },
  sparkles: (c, t, u) => { for (let i = 0; i < 7; i++) { const s = Math.abs(Math.sin(u * 3 + i * 1.3)); at(c, 120 + 840 * rnd(i, 1), 620 + 760 * rnd(i, 2), s, () => { c.beginPath(); for (let k = 0; k < 8; k++) { const r = k % 2 ? 13 : 46; c.lineTo(Math.cos((k * Math.PI) / 4) * r, Math.sin((k * Math.PI) / 4) * r); } c.closePath(); ink(c, '#fff', 9); }); } },
  sweat: (c, t, u, [x, y]) => { for (let i = 0; i < 4; i++) { const f = (u * 0.9 + i / 4) % 1; const q = i % 2 ? 1 : -1; at(c, x + q * (150 + 90 * f), y + 90 - 70 * f + 160 * f * f, 0.9, () => { c.beginPath(); c.moveTo(0, -26); c.quadraticCurveTo(24, 10, 0, 18); c.quadraticCurveTo(-24, 10, 0, -26); ink(c, '#8fe0ff', 8); }, q * 0.5, clamp((1 - f) * 3)); } },
  rain: (c, t) => { for (let i = 0; i < 70; i++) { const f = (t * (1.3 + rnd(i, 1) * 0.5) + rnd(i, 2)) % 1; const x = 1200 * rnd(i, 3) - 60 - 60 * f; line(c, [[x, H * f], [x - 12, H * f + 70]], 6, 'rgba(200,235,255,.65)'); } }
};

/** Estallido con palabra, para un golpe o una sorpresa. */
export const burst = (c, t, text, a, b) => {
  const e = popIn(t, a, b, 3, 0.4);
  if (t < a || e <= 0.01) return;
  at(c, W / 2, 380, e, () => {
    for (const [r1, r2, color, turn] of [[360, 230, '#ff3b3b', 0.12], [280, 170, '#ffe22e', 0]]) {
      c.beginPath();
      for (let i = 0; i < 24; i++) { const r = (i % 2 ? r2 : r1) * (0.9 + 0.2 * rnd(i, 6)); const q = (i * Math.PI) / 12 + turn; c.lineTo(Math.cos(q) * r * 1.15, Math.sin(q) * r); }
      c.closePath();
      ink(c, color, 16);
    }
    inked(c, text, 0, 0, Math.min(130, (130 * 560) / width(c, text, 130)), '#fff');
  }, -0.04 + 0.02 * Math.sin(t * 30) * clamp(1 - (t - a) * 2));
};

/** Pastilla con texto (botón o aviso). */
export const pill = (c, text, x, y, px, bg, color, { edge = 0, family = PLAIN, scale = 1 } = {}) => at(c, x, y, scale, () => {
  const w = width(c, text, px, family) + px * 1.3;
  const h = px * 1.85;
  box(c, -w / 2, -h / 2, w, h, h / 2);
  if (edge) ink(c, bg, edge); else { c.fillStyle = bg; c.fill(); }
  font(c, px, family); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(text, 0, px * 0.04);
});
export const plain = (c, text, x, y, px, color, { family = PLAIN, align = 'center', max = 0 } = {}) => { const s = max ? Math.min(px, (px * max) / width(c, text, px, family)) : px; font(c, s, family); c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(text, x, y); };
export const mark = (c, ok, x, y, s) => at(c, x, y, s, () => { dot(c, 0, 0, 46); ink(c, ok ? '#2fbf7f' : '#e23b3b', 12); line(c, ok ? [[-19, 2], [-5, 17], [21, -15]] : [[-15, -15], [15, 15]], 13, '#fff'); if (!ok) line(c, [[15, -15], [-15, 15]], 13, '#fff'); });
export const appear = (t, a) => clamp(spring(t, a, 2.4, 0.5), 0, 1.15);
export const gone = (t, b) => 1 - easeIn(span(t, b, b + 0.13));
