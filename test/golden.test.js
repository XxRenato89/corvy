/**
 * Frases de referencia (test/golden-phrases.json): una sola tabla para router, fast-path y planner.
 * Informa la tasa de acierto de cada módulo y falla si alguna frase se clasifica distinto de lo esperado.
 * Correr: node --test test/
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { frases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden-phrases.json'), 'utf8'));
const fp = require(path.join(ROOT, 'src', 'ai', 'fast-path.js'));
const router = require(path.join(ROOT, 'src', 'ai', 'router.js'));
const planner = require(path.join(ROOT, 'src', 'ai', 'planner.js'));
fp._setDataDir(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-golden-'))); // sin alias del usuario

const plannerKind = (t) => {
  const m = planner.matchContinuation(t);
  if (!m) return null;
  return m.extra ? 'continue_plus' : 'continue';
};

for (const [mod, got] of [
  ['fastPath', (f) => { const r = fp.matchFastPath(f.frase); return r ? r.intent : null; }],
  ['router', (f) => router.classify(f.frase)],
  ['planner', (f) => plannerKind(f.frase)]
]) {
  const cases = frases.filter((f) => Object.prototype.hasOwnProperty.call(f, mod));
  test(`golden: ${mod} (${cases.length} frases)`, () => {
    const misses = [];
    for (const f of cases) {
      const g = got(f);
      if (g !== f[mod]) misses.push(`"${f.frase}": esperaba ${f[mod]}, salió ${g}`);
      else if (mod === 'fastPath' && f.target) {
        const t = fp.matchFastPath(f.frase).target;
        if (t !== f.target) misses.push(`"${f.frase}": target esperado ${f.target}, salió ${t}`);
      }
    }
    const pct = Math.round(((cases.length - misses.length) / Math.max(1, cases.length)) * 100);
    console.log(`  ${mod}: ${pct}% de acierto (${cases.length - misses.length}/${cases.length})`);
    assert.deepStrictEqual(misses, []);
  });
}
