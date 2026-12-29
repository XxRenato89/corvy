/**
 * Corvy — Buscador de audios (WhatsApp y otros) en Descargas: los transcribe de a uno con Whisper local cuando el PC
 * está tranquilo y guarda el texto en data/audio-index.json. "busca el audio que habla del cesfam" responde sin IA.
 * Autotest: node src/audio-index.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const INDEX_PATH = path.join(__dirname, '..', '..', 'data', 'audio-index.json');
const AUDIO_RE = /\.(ogg|oga|opus|m4a|mp3|wav|aac)$/i;
const MAX_FILES = 60; // solo los más recientes: los viejos casi nunca se buscan
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const STOP = new Set(['audio', 'audios', 'whatsapp', 'que', 'habla', 'hablan', 'hablen', 'sobre', 'donde', 'del', 'los', 'las', 'una', 'uno', 'con', 'para', 'por', 'esta', 'este', 'dice', 'dicen', 'menciona', 'mencionan']);

const load = () => { try { const d = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')); return Array.isArray(d.items) ? d : { items: [] }; } catch { return { items: [] }; } };
const save = (d) => writeFileAtomic(INDEX_PATH, JSON.stringify(d), 'utf8');
const sig = (st) => `${st.size}:${Math.floor(st.mtimeMs)}`;

function listAudio(dirs) {
  const out = [];
  for (const d of [...new Set(dirs.filter(Boolean))]) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      if (!AUDIO_RE.test(n)) continue;
      // El MP3 que Corvy hace de un .ogg es el mismo audio: se indexa solo el original.
      if (/-corvy\.mp3$/i.test(n) && names.some((o) => o !== n && o.replace(/\.[^.]+$/, '') === n.replace(/-corvy\.mp3$/i, ''))) continue;
      const p = path.join(d, n);
      try { const st = fs.statSync(p); if (st.isFile() && st.size > 0) out.push({ path: p, name: n, sig: sig(st), mtime: st.mtimeMs }); } catch {}
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
}

const pending = (dirs, idx = load()) => { const done = new Set(idx.items.map((i) => `${i.path}|${i.sig}`)); return listAudio(dirs).filter((f) => !done.has(`${f.path}|${f.sig}`)); };

/** Transcribe el siguiente audio sin indexar. transcribe(path) -> texto. Devuelve el ítem o null. */
async function indexNext(dirs, transcribe) {
  const next = pending(dirs)[0];
  if (!next) return null;
  let text = '';
  try { text = await transcribe(next.path); } catch (e) { text = ''; }
  const idx = load();
  idx.items = idx.items.filter((i) => i.path !== next.path && fs.existsSync(i.path));
  const item = { path: next.path, name: next.name, sig: next.sig, mtime: next.mtime, text, at: new Date().toISOString() };
  idx.items.push(item);
  save(idx);
  return item;
}

// Texto ya transcrito de un audio (null si no está en el índice).
function textOf(p, idx = load()) {
  const it = idx.items.find((i) => path.resolve(i.path) === path.resolve(p));
  return it ? it.text : null;
}

function put(p, text) {
  const idx = load();
  let st = null;
  try { st = fs.statSync(p); } catch {}
  idx.items = idx.items.filter((i) => path.resolve(i.path) !== path.resolve(p));
  idx.items.push({ path: p, name: path.basename(p), sig: st ? sig(st) : '', mtime: st ? st.mtimeMs : 0, text: String(text || ''), at: new Date().toISOString() });
  save(idx);
}

function search(query, { items = load().items, k = 5 } = {}) {
  const words = norm(query).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !STOP.has(w));
  if (!words.length) return [];
  return items
    .map((i) => {
      const t = norm(`${i.text} ${i.name}`);
      const hits = words.filter((w) => t.includes(w)).length;
      return { ...i, score: hits / words.length };
    })
    .filter((i) => i.score >= 0.5)
    .sort((a, b) => b.score - a.score || b.mtime - a.mtime)
    .slice(0, k)
    .map((i) => {
      const t = i.text || '';
      const pos = Math.max(0, norm(t).indexOf(words.find((w) => norm(t).includes(w)) || ''));
      return { ...i, snippet: t.slice(Math.max(0, pos - 60), pos + 120).trim() };
    });
}

function matchIntent(text) {
  const t = norm(text).replace(/[¿?¡!.]/g, '').trim();
  const m = t.match(/^(?:busca(?:me)?|encuentra|pasame|dame|cual es)(?: el| los| un)? audios?(?: de whatsapp)?(?: que| donde| en que)?(?: se)? (?:habla[n]?|hablen|dice[n]?|mencionan?|sobre|de|del)\s+(?:de |del |sobre |la |el )?(.{3,120})$/);
  return m ? { query: m[1] } : null;
}

function answer(intent, idx = load(), dirs = []) {
  const hits = search(intent.query, { items: idx.items });
  const left = dirs.length ? pending(dirs, idx).length : 0;
  const tail = left ? `\n(Aún me faltan ${left} audio(s) por transcribir; los voy haciendo cuando el PC está tranquilo.)` : '';
  if (!hits.length) return `No encontré audios que hablen de "${intent.query}".${tail}`;
  // [AUDIO: ruta | frase] lo dibuja el chat como tarjeta con reproductor y la frase donde se menciona.
  const clean = (s) => String(s || '').replace(/[\[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${hits.length === 1 ? 'Este habla de eso' : `Estos ${hits.length} hablan de eso`}:\n${hits.map((h) => `[AUDIO: ${h.path} | ${clean(h.snippet)}]`).join('\n')}${tail}`;
}

module.exports = { listAudio, pending, indexNext, search, matchIntent, answer, textOf, put, INDEX_PATH };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(matchIntent('Busca el audio que habla del cesfam'), { query: 'cesfam' });
  assert.deepStrictEqual(matchIntent('búscame los audios de whatsapp sobre la referencia de Víctor'), { query: 'referencia de victor' });
  assert.strictEqual(matchIntent('busca un video de gatos'), null);
  const items = [
    { path: 'a.ogg', name: 'PTT-1.ogg', text: 'Oye, mañana voy al Cesfam a dejar los papeles', mtime: 2 },
    { path: 'b.ogg', name: 'PTT-2.ogg', text: 'Te mando la referencia de Víctor para la práctica', mtime: 1 },
    { path: 'c.ogg', name: 'PTT-3.ogg', text: 'nada que ver', mtime: 3 }
  ];
  assert.deepStrictEqual(search('cesfam', { items }).map((h) => h.path), ['a.ogg']);
  assert.deepStrictEqual(search('referencia de victor', { items }).map((h) => h.path), ['b.ogg']);
  assert.ok(answer({ query: 'cesfam' }, { items }).includes('[AUDIO: a.ogg | Oye, mañana voy al Cesfam'));
  assert.strictEqual(textOf('b.ogg', { items }), items[1].text);
  assert.strictEqual(textOf('zzz.ogg', { items }), null);
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-aud-'));
  fs.writeFileSync(path.join(tmp, 'PTT-1.ogg'), 'x');
  fs.writeFileSync(path.join(tmp, 'PTT-1-corvy.mp3'), 'x');
  fs.writeFileSync(path.join(tmp, 'doc.pdf'), 'x');
  assert.deepStrictEqual(listAudio([tmp]).map((f) => f.name), ['PTT-1.ogg']);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK audio-index.js');
}
