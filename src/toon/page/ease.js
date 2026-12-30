/** Corvy — Curvas de movimiento y utilidades de lienzo que comparten todas las piezas de las caricaturas. */
export const W = 1080;
export const H = 1920;
export const INK = '#170812';
export const YELLOW = '#ffc20e';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** Avance de 0 a 1 entre los segundos a y b. */
export const span = (t, a, b) => clamp((t - a) / (b - a));
export const mix = (a, b, k) => a + (b - a) * k;
export const easeOut = (x) => 1 - (1 - x) ** 3;
export const easeIn = (x) => x ** 3;
export const smooth = (x) => x * x * (3 - 2 * x);
/** Resorte: parte en t0, se pasa un poco y se asienta en 1. f = rapidez, z = freno. */
export const spring = (t, t0, f = 2.4, z = 0.45) => {
  const x = t - t0;
  if (x <= 0) return 0;
  const w = 2 * Math.PI * f;
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * x) * (Math.cos(wd * x) + ((z * w) / wd) * Math.sin(wd * x));
};
/** Aparece con rebote en a y se va encogiendo en b. */
export const popIn = (t, a, b, f = 2.6, z = 0.44) => (t < a ? 0 : clamp(spring(t, a, f, z), 0, 1.22) * (1 - easeIn(span(t, b, b + 0.13))));
/** Azar fijo: el mismo número para el mismo par, así cada cuadro sale igual. */
export const rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };

export const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
/** Dibuja con el origen en (x, y), a escala s. */
export const at = (c, x, y, s, fn, rot = 0, alpha = 1) => {
  if (s <= 0.01 || alpha <= 0) return;
  c.save();
  c.globalAlpha *= alpha;
  c.translate(x, y);
  c.rotate(rot);
  c.scale(s, s);
  fn();
  c.restore();
};
export const tone = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(clamp(v * k, 0, 255))).join(',')})`;
};
/** Rellena la figura actual y la bordea con tinta. */
export const ink = (c, fill, w = 15) => {
  c.lineJoin = c.lineCap = 'round';
  c.fillStyle = fill;
  c.fill();
  if (w) { c.lineWidth = w; c.strokeStyle = INK; c.stroke(); }
};
export const line = (c, points, w, color = INK) => {
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = w;
  c.strokeStyle = color;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
};
export const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
export const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, 7); };
