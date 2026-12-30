/**
 * Corvy — Voz natural de Gemini para los videos: una persona chilena creada a medida, no una locutora de catálogo.
 * Todas las frases van en un solo pedido (el cupo gratis es corto) y aquí se cortan por sus pausas.
 * Autotest (sin internet): node src/voice/gemini-voice.js
 */
const fs = require('fs');
const path = require('path');

const API = 'https://generativelanguage.googleapis.com/v1beta/';
const FILE = path.join(__dirname, '..', '..', 'data', 'gemini-voices.json');
const PEOPLE = {
  female: { gender: 'female', input: 'Mujer chilena de unos 28 años, de Santiago. Voz natural y cercana, como una amiga que cuenta algo divertido, no como locutora. Tono medio, un poco de aire, sonrisa en la voz, ritmo relajado con pausas humanas y acento chileno suave.' },
  male: { gender: 'male', input: 'Hombre chileno de unos 30 años, de Santiago. Voz natural y cercana, como un amigo que cuenta algo divertido, no como locutor. Tono medio, sonrisa en la voz, ritmo relajado con pausas humanas y acento chileno suave.' }
};

const saved = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (all) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(all, null, 1)); };

async function call(route, body, timeout = 90000) {
  const { key } = require('../ai/gemini').resolveApiKey();
  if (!key) throw new Error('Corvy no tiene clave de Gemini.');
  const r = await fetch(API + route, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(r.status === 429 ? 'Se acabó por hoy el cupo gratis de la voz de Gemini.' : `Gemini: ${j.error?.message || r.status}`); e.status = r.status; throw e; }
  return j;
}

/** Identidad de la voz: se crea una vez y queda guardada en la cuenta (dura un año). */
async function voiceId(kind) {
  const all = saved();
  if (all[kind]) return all[kind];
  const p = PEOPLE[kind];
  const j = await call('voices', { store: true, voice: { model: 'gemini-3.8-flash-tts', type: 'prompted', display_name: `Corvy ${kind}`, gender: p.gender, language_code: 'es-CL', prompted: { input: p.input } } });
  if (!j.id) throw new Error('Gemini no creó la voz.');
  save({ ...saved(), [kind]: j.id });
  return j.id;
}

const findAudio = (o) => {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'audio' && o.data) return o.data;
  for (const v of Object.values(o)) { const r = findAudio(v); if (r) return r; }
  return null;
};

function readWav(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF') throw new Error('Gemini entregó un sonido que no entiendo.');
  let at = 12;
  let rate = 24000;
  while (at + 8 <= b.length) {
    const id = b.toString('latin1', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(at + 12);
    if (id === 'data') { const end = Math.min(b.length, at + 8 + size); const d = b.subarray(at + 8, end - ((end - at) % 2)); return { rate, x: Int16Array.from({ length: d.length >> 1 }, (_, i) => d.readInt16LE(i * 2)) }; }
    at += 8 + size + (size % 2);
  }
  throw new Error('Gemini entregó un sonido vacío.');
}
function writeWav(file, x, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + x.length * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(x.length * 2, 40);
  const d = Buffer.alloc(x.length * 2);
  x.forEach((v, i) => d.writeInt16LE(v, i * 2));
  fs.writeFileSync(file, Buffer.concat([h, d]));
}

/** Corta la grabación en tantas partes como frases, por las pausas más largas. null si el corte no calza con los textos. */
function split({ x, rate }, texts) {
  const step = Math.round(rate / 100);
  const level = [];
  for (let i = 0; i + step <= x.length; i += step) { let s = 0; for (let k = i; k < i + step; k++) s += x[k] * x[k]; level.push(Math.sqrt(s / step)); }
  const limit = Math.max(...level) * 0.035;
  const loud = level.map((v) => v > limit);
  const first = loud.indexOf(true);
  const last = loud.lastIndexOf(true);
  if (first < 0) return null;
  const gaps = [];
  for (let i = first; i <= last; i++) if (!loud[i]) { const a = i; while (!loud[i]) i++; gaps.push([a, i]); }
  if (gaps.length < texts.length - 1) return null;
  // Entre todas las pausas se elige la combinación que mejor calza: pausas largas y partes que duran lo que pide su texto.
  const size = (t) => t.replace(/[^\p{L}\p{N} ]/gu, '').length + 3;
  const talk = loud.filter(Boolean).length;
  const pace = talk / texts.reduce((n, t) => n + size(t), 0);
  const spoken = [0];
  loud.forEach((v, k) => spoken.push(spoken[k] + (v ? 1 : 0)));
  const off = (a, b, t) => Math.log(Math.max(1, spoken[b] - spoken[a]) / (size(t) * pace)) ** 2;
  let best = gaps.map(([a]) => ({ cost: off(first, a, texts[0]), cuts: [] }));
  if (texts.length === 1) return [x.slice(Math.max(0, first - 2) * step, Math.min(x.length, (last + 7) * step))];
  best = best.map((q, g) => ({ cost: q.cost - Math.min(1.5, (gaps[g][1] - gaps[g][0]) / 40), cuts: [g] }));
  for (let t = 1; t < texts.length - 1; t++) {
    best = gaps.map(([a, b], g) => {
      let win = { cost: Infinity, cuts: [] };
      for (let h = 0; h < g; h++) { const cost = best[h].cost + off(gaps[h][1], a, texts[t]) - Math.min(1.5, (b - a) / 40); if (cost < win.cost) win = { cost, cuts: [...best[h].cuts, g] }; }
      return win;
    });
  }
  let win = { cost: Infinity, cuts: [] };
  best.forEach((q, g) => { const cost = q.cost + off(gaps[g][1], last + 1, texts[texts.length - 1]); if (cost < win.cost) win = { cost, cuts: q.cuts }; });
  const cuts = win.cuts.map((g) => gaps[g]);
  const parts = texts.map((_, k) => [k ? cuts[k - 1][1] : first, k < cuts.length ? cuts[k][0] : last + 1]);
  if (cuts.length !== texts.length - 1 || cuts.some(([a, b]) => b - a < 12) || parts.some(([a, b], k) => off(a, b, texts[k]) > 1.7)) return null;
  return parts.map(([a, b]) => x.slice(Math.max(0, a - 2) * step, Math.min(x.length, (b + 6) * step)));
}

const sentences = (t) => t.match(/[^.!?…]+[.!?…]*/g).map((s) => s.trim()).filter(Boolean);

async function take(voice, texts) {
  const j = await call('interactions', { model: 'gemini-3.8-flash-tts', input: [{ type: 'user_input', content: [{ type: 'text', text: texts.join('\n\n<long pause>\n\n') }] }], response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice }] } });
  const data = findAudio(j);
  if (!data) throw new Error('Gemini no entregó la voz.');
  return readWav(Buffer.from(data, 'base64'));
}

/** jobs: [{ text, out }] → deja out.wav y out.json ([[desde, hasta, palabra]…]) por frase. */
async function record(kind, jobs) {
  const pieces = jobs.flatMap((j) => sentences(j.text).map((text) => ({ job: j, text })));
  const texts = pieces.map((p) => p.text);
  const voice = await voiceId(kind);
  let sound = null;
  let cut = null;
  for (let i = 0; i < 2 && !cut; i++) { sound = await take(voice, texts); cut = split(sound, texts); }
  if (!cut && process.env.CORVY_VOICE_DUMP) writeWav(process.env.CORVY_VOICE_DUMP, sound.x, sound.rate);
  if (!cut) throw new Error('No pude separar las frases de la voz de Gemini.');
  const { rate } = sound;
  for (const j of jobs) {
    const words = [];
    const all = [];
    let at = 0;
    pieces.forEach((p, i) => {
      if (p.job !== j) return;
      const long = cut[i].length / rate;
      const list = p.text.replace(/[¿?¡!.,…]/g, '').split(/\s+/).filter(Boolean);
      const chars = list.reduce((n, w) => n + w.length + 1, 0);
      let k = at + 0.02;
      for (const w of list) { const d = ((long - 0.08) * (w.length + 1)) / chars; words.push([Number(k.toFixed(3)), Number((k + d).toFixed(3)), w]); k += d; }
      all.push(cut[i], new Int16Array(Math.round(rate * 0.12)));
      at += long + 0.12;
    });
    all.pop();
    const x = new Int16Array(all.reduce((n, a) => n + a.length, 0));
    all.reduce((n, a) => { x.set(a, n); return n + a.length; }, 0);
    writeWav(`${j.out}.wav`, x, rate);
    fs.writeFileSync(`${j.out}.json`, JSON.stringify(words));
  }
}

module.exports = { record, split, readWav, sentences };

if (require.main === module) {
  const assert = require('assert');
  const rate = 24000;
  const tone = (s) => Array.from({ length: s * rate }, (_, i) => Math.round(9000 * Math.sin(i / 9)));
  const hush = (s) => new Array(Math.round(s * rate)).fill(0);
  const x = Int16Array.from([...hush(0.3), ...tone(0.4), ...hush(0.6), ...tone(0.5), ...hush(0.1), ...tone(0.6), ...hush(0.7), ...tone(0.4), ...hush(0.2)]);
  const parts = split({ x, rate }, ['Uno.', 'El que se duerme.', 'Dos.']);
  assert.deepStrictEqual(parts.map((p) => Math.round(p.length / rate * 10) / 10), [0.5, 1.3, 0.5], 'la pausa corta dentro de una frase no la parte');
  assert.strictEqual(split({ x: Int16Array.from(tone(1)), rate }, ['Uno.', 'Dos.']), null);
  assert.deepStrictEqual(sentences('Arrienda fácil. Arrienda ya. Arriendo Mi Auto Ya.'), ['Arrienda fácil.', 'Arrienda ya.', 'Arriendo Mi Auto Ya.']);
  console.log('OK gemini-voice.js');
}
