/**
 * Corvy — Avance de un trabajo largo (grabar un video, por ejemplo) para la barra del panel. Lo escribe la herramienta,
 * que corre en otro proceso; lo lee el panel según el pedido del chat que la lanzó.
 *   data/progress/<pedido>.json   se borra al terminar; si deja de latir, se ignora
 * Autotest: node src/lib/progress.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./atomic-write');

let DIR = path.join(__dirname, '..', '..', 'data', 'progress');
const DEAD_MS = 45000;
const valid = (id) => /^[\w-]{1,60}$/.test(String(id || ''));
const fileOf = (id) => path.join(DIR, `${id}.json`);

/** stages: [{ id, name, weight }]. Sin un pedido del chat en curso no escribe nada. */
function start({ title, stages, id }) {
  const target = id || require('../ai/request-log').findActive('')?.id;
  const whole = stages.reduce((n, s) => n + s.weight, 0);
  const now = { title, stages: stages.map((s) => ({ name: s.name, state: 'wait' })), pct: 0, detail: '', eta: null };
  let at = -1;
  let since = Date.now();
  const save = () => { if (!valid(target)) return; try { fs.mkdirSync(DIR, { recursive: true }); writeFileAtomic(fileOf(target), JSON.stringify({ ...now, updatedAt: Date.now() }), 'utf8'); } catch {} };
  const beat = setInterval(save, 10000);
  beat.unref();
  return {
    /** part: de 0 a 1 dentro de la etapa. */
    set(stage, part = 0, detail = '') {
      const i = stages.findIndex((s) => s.id === stage);
      if (i < 0) return;
      if (i !== at) { at = i; since = Date.now(); }
      now.stages.forEach((s, k) => { s.state = k < i ? 'done' : k === i ? 'now' : 'wait'; });
      const before = stages.slice(0, i).reduce((n, s) => n + s.weight, 0);
      now.pct = Math.max(now.pct, Math.min(99, Math.round(((before + stages[i].weight * Math.min(1, part)) / whole) * 100)));
      now.detail = detail;
      // El tiempo que falta se calcula con el ritmo real, y solo cuando ya hay de dónde.
      const spent = (Date.now() - since) / 1000;
      const after = stages.slice(i + 1).reduce((n, s) => n + (s.seconds || 0), 0);
      now.eta = part >= 0.04 && spent > 5 ? Math.round((spent * (1 - part)) / part + after) : null;
      save();
    },
    end() { clearInterval(beat); if (valid(target)) fs.rmSync(fileOf(target), { force: true }); }
  };
}

function read(id) {
  if (!valid(id)) return null;
  try {
    const p = JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
    return Date.now() - p.updatedAt < DEAD_MS ? p : null;
  } catch { return null; }
}

module.exports = { start, read };

if (require.main === module) {
  const assert = require('assert');
  DIR = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-progress-'));
  try {
    const p = start({ id: 'j1', title: 'Video', stages: [{ id: 'a', name: 'Voz', weight: 1 }, { id: 'b', name: 'Dibujo', weight: 3 }] });
    p.set('b', 0.5, 'Escena 2 de 4');
    const r = read('j1');
    assert.deepStrictEqual([r.pct, r.detail, r.stages.map((s) => s.state)], [63, 'Escena 2 de 4', ['done', 'now']]);
    p.set('b', 0.1);
    assert.strictEqual(read('j1').pct, 63, 'la barra nunca retrocede');
    p.end();
    assert.strictEqual(read('j1'), null);
    assert.strictEqual(read('../x'), null);
    fs.writeFileSync(path.join(DIR, 'j2.json'), JSON.stringify({ pct: 5, updatedAt: Date.now() - DEAD_MS - 1 }));
    assert.strictEqual(read('j2'), null, 'si el programa murió, no queda una barra pegada');
  } finally { fs.rmSync(DIR, { recursive: true, force: true }); }
  console.log('OK progress.js');
}
