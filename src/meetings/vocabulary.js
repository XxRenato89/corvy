/**
 * Corvy — Vocabulario del dictado: palabras que el reconocedor de voz escribe mal.
 *   data/vocabulario.json: [{ "term": "Supabase", "oye": ["supa beis"], "auto": true }]
 *   auto true  -> esa forma nunca es una palabra real: se reemplaza siempre (panel en vivo y notas de voz).
 *   auto false -> puede ser una palabra real ("su país"): no se toca; Corvy la interpreta por contexto.
 * Autotest: node src/meetings/vocabulary.js
 */
const fs = require('fs');
const path = require('path');

let FILE = path.join(__dirname, '..', '..', 'data', 'vocabulario.json');

const DEFAULTS = [
  { term: 'Corvy', oye: ['corbi', 'corvi', 'korvy', 'corby'], auto: true },
  { term: 'Inacap', oye: ['inaca'], auto: true },
  { term: 'iCUE', oye: ['ai kiu', 'aikiu', 'i cue'], auto: true },
  { term: 'BioMap', oye: ['bio map'], auto: true },
  { term: 'Forja', oye: ['forha'], auto: true },
  { term: 'Tailscale', oye: ['tail scale', 'teil escel', 'teilskeil'], auto: true },
  { term: 'GitHub', oye: ['git hub', 'guit hub', 'guitjab'], auto: true },
  { term: 'Supabase', oye: ['supa beis', 'supabeis', 'supa base', 'supa veis', 'supabeys'], auto: true },
  { term: 'Supabase', oye: ['su país', 'su base'], auto: false },
  { term: 'API', oye: ['a p i', 'eipiai', 'ei pi ai'], auto: true },
  { term: 'API', oye: ['vicky', 'happy', 'ápi'], auto: false },
  { term: 'Expo', oye: ['ex po'], auto: true },
  { term: 'Vercel', oye: ['ver cel', 'versel'], auto: true }
];

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (Array.isArray(list)) return list.filter((e) => e && typeof e.term === 'string' && Array.isArray(e.oye));
  } catch (e) {
    if (e.code === 'ENOENT') { fs.writeFileSync(FILE, JSON.stringify(DEFAULTS, null, 2), 'utf8'); return DEFAULTS; }
  }
  return DEFAULTS;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// \b no reconoce letras con tilde: se usan límites Unicode.
const formRe = (form) => new RegExp(`(?<![\\p{L}\\d])${escapeRe(String(form).trim()).replace(/\s+/g, '\\s*')}(?![\\p{L}\\d])`, 'giu');

function fix(text, entries = load()) {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  for (const e of entries) if (e.auto) for (const f of e.oye) if (String(f).trim()) out = out.replace(formRe(f), e.term);
  return out;
}

// Pista para Corvy: solo las formas ambiguas que aparecen en este mensaje.
function hints(text, entries = load()) {
  const found = [];
  for (const e of entries) {
    if (e.auto) continue;
    const heard = e.oye.filter((f) => String(f).trim() && formRe(f).test(String(text || '')));
    if (heard.length) found.push(`"${heard.join('", "')}" puede ser ${e.term}`);
  }
  return found.length
    ? `[Si este mensaje fue dictado por voz: ${found.join('; ')}. Interprétalo por el contexto; si eso cambia lo que haces, di en pocas palabras cómo lo entendiste.]`
    : '';
}

const autoEntries = () => load().filter((e) => e.auto);

module.exports = { load, fix, hints, autoEntries, DEFAULTS, _setFile: (f) => { FILE = f; } };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-vocab-')), 'v.json');
  assert.strictEqual(fix('hola corbi revisa inaca y apaga ai kiu'), 'hola Corvy revisa Inacap y apaga iCUE');
  assert.ok(fs.existsSync(FILE), 'crea el archivo con la lista por defecto');
  assert.strictEqual(fix('conecta la tabla en supa beis'), 'conecta la tabla en Supabase');
  assert.strictEqual(fix('vuelvo a su país mañana'), 'vuelvo a su país mañana', 'una palabra real no se toca');
  assert.strictEqual(fix('el corbina es un pez'), 'el corbina es un pez', 'solo palabras completas');
  assert.ok(hints('revisa la Vicky de su país').includes('"vicky" puede ser API') && hints('revisa la Vicky de su país').includes('Supabase'));
  assert.strictEqual(hints('revisa el panel'), '', 'sin pista si no hay palabras ambiguas');
  fs.writeFileSync(FILE, JSON.stringify([{ term: 'Render', oye: ['ren der'], auto: true }]));
  assert.strictEqual(fix('sube a ren der'), 'sube a Render', 'lee lo que el usuario agregó');
  fs.rmSync(path.dirname(FILE), { recursive: true, force: true });
  console.log('OK vocabulary.js');
}
