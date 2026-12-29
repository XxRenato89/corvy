/**
 * Corvy — Láminas: calcula si un texto cabe en su caja y con qué tamaño de letra (0 tokens, sin LibreOffice).
 * Es una estimación por ancho medio de letra: sirve para achicar a tiempo, no reemplaza mirar la lámina.
 * Autotest: node src/documents/slide-fit.js
 */
const CM_PER_PT = 2.54 / 72;
const PAD_W = 0.3;
const PAD_H = 0.2;
const LINE = 1.33;
// Ancho medio de una letra respecto a su tamaño.
const EM = { body: 0.47, text: 0.5, number: 0.6 };

/** Líneas que ocupa un texto cortando por palabras, como lo hace el programa de presentaciones. */
function lineCount(text, pt, widthCm, em = EM.text) {
  const max = Math.max(1, Math.floor((widthCm - PAD_W) / (pt * CM_PER_PT * em)));
  let lines = 1;
  let used = 0;
  for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
    const need = used ? used + 1 + word.length : word.length;
    if (need <= max) { used = need; continue; }
    if (used) lines++;
    lines += Math.ceil(word.length / max) - 1;
    used = word.length % max || max;
  }
  return lines;
}

/** Alto en cm de varios párrafos: [{ text, pt, em, spacing, after }]. */
const blockHeight = (paras, widthCm) => PAD_H + paras.reduce((sum, p) => sum + lineCount(p.text, p.pt, widthCm, p.em || EM.body) * p.pt * CM_PER_PT * LINE * (p.spacing || 1) + (p.after || 0), 0);

/** Primer tamaño con el que todos los textos caben en una línea, o null. */
const fitOneLine = (texts, sizes, widthCm, em) => sizes.find((pt) => texts.every((t) => lineCount(t, pt, widthCm, em) === 1)) || null;

/** Primer tamaño con el que el bloque cabe en la caja, o null. build(pt) entrega los párrafos. */
const fitBlock = (build, sizes, widthCm, heightCm) => sizes.find((pt) => blockHeight(build(pt), widthCm) <= heightCm) || null;

module.exports = { EM, lineCount, blockHeight, fitOneLine, fitBlock };

if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(lineCount('El motor del norte: Desierto de Atacama', 32, 23), 1);
  assert.strictEqual(lineCount('Desafíos actuales y el rol del almacenamiento', 32, 22.2), 2, 'el título que quedaba tapado');
  assert.strictEqual(fitOneLine(['Desafíos actuales y el rol del almacenamiento'], [32, 28, 24], 22.2), 24);
  assert.strictEqual(lineCount('', 18, 10), 1);
  assert.ok(lineCount('x'.repeat(200), 18, 5) > 5, 'una palabra larguísima también ocupa líneas');
  const build = (pt) => [{ text: 'palabra '.repeat(60), pt }];
  assert.strictEqual(fitBlock(build, [18, 16, 14], 5, 3), null);
  assert.strictEqual(fitBlock(build, [18, 16, 14], 20, 9), 18);
  console.log('OK slide-fit.js');
}
