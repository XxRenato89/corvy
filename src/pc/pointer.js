/**
 * Corvy — Puntero para lienzos y programas de edición o modelado: puntos relativos a la ventana, trazos,
 * figuras, botón central y teclas sostenidas. Lo usa pc-ctl.js (click, drag, stroke, shape, scroll).
 *
 * Puntos:  640,360   pantalla completa, en píxeles
 *          @120,80   píxel dentro de la ventana (el mismo de su `screenshot`)
 *          50%,40%   porcentaje de la ventana
 *
 * Autotest: node src/pc/pointer.js test
 */
const MODS = { ctrl: 0x11, control: 0x11, shift: 0x10, mayus: 0x10, alt: 0x12 };
const BUTTONS = { left: 'left', izquierdo: 'left', right: 'right', derecho: 'right', middle: 'middle', central: 'middle', medio: 'middle' };
const MAX_POINTS = 400;

const isWindowPoint = (raw) => /^@-?\d+\s*,\s*-?\d+$|^\d+(\.\d+)?%\s*,\s*\d+(\.\d+)?%$/.test(String(raw || '').trim());
const isPoint = (raw) => isWindowPoint(raw) || /^-?\d+\s*,\s*-?\d+$/.test(String(raw || '').trim());

/** Punto escrito → píxel de pantalla. Los relativos necesitan la ventana (rect) y no pueden salirse de ella. */
function toScreen(raw, rect = null) {
  const s = String(raw || '').trim();
  if (!isPoint(s)) throw new Error(`Punto inválido: "${raw}". Usa 640,360 (pantalla), @120,80 o 50%,40% (ventana).`);
  const [a, b] = s.replace('@', '').split(',').map((v) => parseFloat(v));
  if (!isWindowPoint(s)) return [Math.round(a), Math.round(b)];
  if (!rect || !(rect.w > 0)) throw new Error('Ese punto es relativo a una ventana: indica cuál con --in <ventana>.');
  const dx = s.includes('%') ? (rect.w - 1) * a / 100 : a;
  const dy = s.includes('%') ? (rect.h - 1) * b / 100 : b;
  if (dx < 0 || dy < 0 || dx >= rect.w || dy >= rect.h) throw new Error(`El punto ${s} queda fuera de la ventana (${rect.w}x${rect.h}).`);
  return [Math.round(rect.x + dx), Math.round(rect.y + dy)];
}

function parseMods(raw) {
  return String(raw || '').toLowerCase().split(/[+,\s]+/).filter(Boolean).map((k) => {
    if (!MODS[k]) throw new Error(`Tecla sostenida desconocida: "${k}". Usa ctrl, shift o alt.`);
    return MODS[k];
  });
}

function parseButton(raw) {
  const b = BUTTONS[String(raw || 'left').toLowerCase()];
  if (!b) throw new Error(`Botón desconocido: "${raw}". Usa left, right o middle.`);
  return b;
}

/** Figuras en píxeles de pantalla: line a b · rect a b · circle|ellipse centro borde · polygon a b c… (cerrado). */
function shapePoints(kind, pts) {
  const k = { linea: 'line', rectangulo: 'rect', circulo: 'circle', elipse: 'ellipse', poligono: 'polygon' }[kind] || kind;
  const need = k === 'polygon' ? 3 : 2;
  if (pts.length < need) throw new Error(`"${kind}" necesita ${need} puntos o más.`);
  const [[x1, y1], [x2, y2]] = pts;
  if (k === 'line') return [pts[0], pts[1]];
  if (k === 'rect') return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
  if (k === 'polygon') return [...pts, pts[0]];
  if (k === 'circle' || k === 'ellipse') {
    const r = Math.hypot(x2 - x1, y2 - y1);
    const [rx, ry] = k === 'circle' ? [r, r] : [Math.abs(x2 - x1), Math.abs(y2 - y1)];
    return Array.from({ length: 49 }, (_, i) => {
      const t = (i / 48) * 2 * Math.PI;
      return [Math.round(x1 + rx * Math.cos(t)), Math.round(y1 + ry * Math.sin(t))];
    });
  }
  throw new Error(`Figura desconocida: "${kind}". Usa line, rect, circle, ellipse o polygon.`);
}

/** Arma la orden del daemon para un trazo ya en píxeles. */
function pathArgs(points, { button, mods, ms } = {}) {
  if (points.length < 2) throw new Error('Un trazo necesita al menos 2 puntos.');
  if (points.length > MAX_POINTS) throw new Error(`Demasiados puntos (máximo ${MAX_POINTS}): divide el trazo.`);
  return { points, button: parseButton(button), mods: parseMods(mods), durationMs: Math.max(40, Math.min(8000, Number(ms) || 300)) };
}

module.exports = { isPoint, isWindowPoint, toScreen, parseMods, parseButton, shapePoints, pathArgs };

if (require.main === module) {
  const assert = require('assert');
  const rect = { x: -1920, y: 100, w: 1000, h: 500 };
  assert.deepStrictEqual(toScreen('640,360'), [640, 360]);
  assert.deepStrictEqual(toScreen('@10,20', rect), [-1910, 120]);
  assert.deepStrictEqual(toScreen('100%,100%', rect), [-921, 599], 'el borde sigue dentro de la ventana');
  assert.throws(() => toScreen('@1000,20', rect), /fuera de la ventana/);
  assert.throws(() => toScreen('50%,50%'), /--in/);
  assert.throws(() => toScreen('Guardar'), /inválido/);
  assert.deepStrictEqual(parseMods('ctrl+shift'), [0x11, 0x10]);
  assert.throws(() => parseMods('win'), /desconocida/);
  assert.strictEqual(parseButton('central'), 'middle');
  assert.strictEqual(parseButton(), 'left');
  assert.deepStrictEqual(shapePoints('rect', [[0, 0], [4, 3]]), [[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]]);
  const c = shapePoints('circulo', [[100, 100], [150, 100]]);
  assert.deepStrictEqual([c[0], c.at(-1), c[12]], [[150, 100], [150, 100], [100, 150]]);
  assert.throws(() => shapePoints('estrella', [[0, 0], [1, 1]]), /desconocida/);
  assert.throws(() => pathArgs([[0, 0]]), /2 puntos/);
  assert.strictEqual(pathArgs([[0, 0], [1, 1]], { ms: 99999 }).durationMs, 8000);
  console.log('pointer: OK');
}
