/**
 * Corvy — Voz -> texto. Orden: motor local de Corvy (src/voice, sin internet), faster-whisper si está instalado y,
 * solo si no hay ninguno o config.voiceCloud es true, Google Speech Recognition (el audio sale del PC).
 *   transcribe(audio) -> texto limpio con vocabulario de Corvy corregido.
 * Uso: node src/meetings/voice-note.js <audio>
 */
const fs = require('fs');
const LOCALE = require('../locale');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FFMPEG = require('../paths').ffmpeg();
const WHISPER_PY = require('../paths').whisperPython();
const SCRIPT = path.join(__dirname, 'transcribe-meeting.py');
const GOOGLE_SPEECH_URL = `http://www.google.com/speech-api/v2/recognize?client=chromium&lang=${LOCALE}&key=AIzaSyBOti4mM-6x9WDnZIjIeyEU21OpBXqWBgw&pFilter=0`;

const run = (bin, args, timeout) => new Promise((resolve, reject) => {
  execFile(bin, args, { windowsHide: true, timeout }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n').pop())) : resolve(out)));
});

// Términos que el dictado confunde: la lista vive en data/vocabulario.json (src/meetings/vocabulary.js).
const fixVocabulary = (text) => require('./vocabulary').fix(text);

function parseGoogleSpeechResponse(raw) {
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      const alts = obj?.result?.[0]?.alternative;
      if (Array.isArray(alts) && alts.length && alts[0].transcript) {
        return String(alts[0].transcript).trim();
      }
    } catch {}
  }
  return '';
}

// Pausas del audio (ffmpeg silencedetect): [{start, end}] en segundos. Una pasada liviana, sin IA.
function findPauses(audioPath) {
  return new Promise((resolve) => {
    execFile(FFMPEG, ['-hide_banner', '-nostats', '-i', audioPath, '-af', 'silencedetect=noise=-35dB:d=0.3', '-f', 'null', '-'],
      { windowsHide: true, timeout: 20000 }, (e, out, err) => {
        const pauses = [];
        let start = null;
        for (const m of String(err || '').matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
          if (m[1] === 'start') start = Math.max(0, Number(m[2]));
          else if (start !== null) { pauses.push({ start, end: Number(m[2]) }); start = null; }
        }
        resolve(pauses);
      });
  });
}

// Dónde cortar: en el medio de cada pausa, nunca a mitad de palabra. Tramos de al menos 1,2 s (los cortos se juntan
// con el siguiente) y de máximo 14 s (límite de Google): sin pausa a tiempo, se corta en la pausa más larga disponible o a los 14 s.
// Devuelve los cortes y cuánto duró la pausa en cada uno (para decidir coma o punto).
function planCuts(pauses, maxLen = 14, minLen = 1.2) {
  const cuts = [];
  let from = 0;
  for (const p of pauses) {
    const mid = (p.start + p.end) / 2;
    while (mid - from > maxLen) { from += maxLen; cuts.push({ at: from, pause: 0 }); }
    if (mid - from >= minLen) { cuts.push({ at: mid, pause: p.end - p.start }); from = mid; }
    else if (cuts.length && p.end - p.start > cuts[cuts.length - 1].pause && mid - (cuts.length > 1 ? cuts[cuts.length - 2].at : 0) <= maxLen) {
      // Pausa más larga muy cerca del corte anterior: mueve el corte ahí (mejor límite de frase).
      cuts[cuts.length - 1] = { at: mid, pause: p.end - p.start };
      from = mid;
    }
  }
  return cuts;
}

// Puntuación sin IA a partir de las pausas: pausa corta = coma, pausa larga o final = punto, y pregunta (¿?) si la
// frase empieza como pregunta. Mayúscula al inicio de cada oración. Google entrega texto sin ningún signo.
// Solo formas con tilde (Google las acentúa cuando suenan a pregunta) y verbos que casi siempre preguntan:
// "que" o "como" sin tilde suelen empezar frases normales ("que traten de…", "como una copia…").
const QUESTION_START = /^(y )?(qué|cómo|cuándo|dónde|adónde|por qué|quién|quiénes|cuál|cuáles|cuánto|cuánta|cuántos|cuántas|puedes|podrías|podrias|sabes si|me ayudas|te parece|es posible|se puede|quieres)(?=\s|$)/i;
// Misma regla que punctuate() de web/src/dictation.js (dictado del PC): si cambias una, cambia la otra.
const SENTENCE_PAUSE = 0.7;
const COMMA_PAUSE = 0.25; // corte forzado a los 14 s sin pausa real: solo un espacio
function punctuate(pieces) {
  const sentences = [];
  let cur = '';
  let prevPause = 0;
  pieces.forEach((p, i) => {
    const t = String(p.text || '').trim();
    if (t) { cur = cur ? `${cur}${prevPause >= COMMA_PAUSE ? ',' : ''} ${t}` : t; prevPause = p.pauseAfter ?? 0; }
    const last = i === pieces.length - 1;
    if (cur && (last || p.pauseAfter >= SENTENCE_PAUSE)) { sentences.push(cur); cur = ''; }
  });
  return sentences.map((raw) => {
    let s = raw.replace(/\s+/g, ' ').trim();
    const ask = QUESTION_START.test(s);
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (/[.!?…]$/.test(s)) return s;
    return ask ? `¿${s}?` : `${s}.`;
  }).join(' ');
}

async function transcribeGoogle(audioPath, { punctuation = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-gvoz-'));
  try {
    const pattern = path.join(tmp, 'chunk-%03d.flac');
    // Sin puntuación (tramos del dictado del PC, ya cortados en pausas por el navegador) no hace falta buscar pausas: un ffmpeg menos.
    const cuts = punctuation ? planCuts(await findPauses(audioPath)) : [];
    await run(FFMPEG, [
      '-y', '-i', audioPath,
      '-ac', '1', '-ar', '16000', '-sample_fmt', 's16',
      '-f', 'segment',
      ...(cuts.length ? ['-segment_times', cuts.map((c) => c.at.toFixed(2)).join(',')] : ['-segment_time', '14']),
      pattern
    ], 30000);
    const chunks = fs.readdirSync(tmp).filter((f) => f.endsWith('.flac')).sort();
    if (!chunks.length) return '';
    const recognize = async (bytes) => {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 6000);
      try {
        const res = await fetch(GOOGLE_SPEECH_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'audio/x-flac; rate=16000' },
          body: bytes,
          signal: ac.signal
        });
        if (!res.ok) throw new Error(`Google Speech HTTP ${res.status}`);
        return parseGoogleSpeechResponse(await res.text());
      } finally {
        clearTimeout(t);
      }
    };
    // De a 4 a la vez (muchos juntos hacen que Google rechace algunos y se pierda texto). Un tramo fallido se
    // reintenta una vez tras una pausa; si igual falla queda "[…]" para que se note, en vez de borrarse en silencio.
    // Whisper queda solo para cuando Google no entrega nada.
    const parts = new Array(chunks.length).fill('');
    let failed = 0;
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const i = next++;
        const bytes = fs.readFileSync(path.join(tmp, chunks[i]));
        try { parts[i] = await recognize(bytes); }
        catch {
          await new Promise((r) => setTimeout(r, 600));
          try { parts[i] = await recognize(bytes); } catch { parts[i] = '[…]'; failed++; }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
    if (failed === chunks.length) throw new Error('Google no respondió');
    if (!parts.some((p) => p && p !== '[…]')) return '';
    if (!punctuation) return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    return punctuate(parts.map((text, i) => ({ text, pauseAfter: i < cuts.length ? cuts[i].pause : 99 })));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Limpia alucinaciones típicas de Whisper en silencios y marcadores rotos.
const HALLUCINATION_RE = /^(gracias por ver( el v[ií]deo)?|subt[ií]tulos realizados por.*|suscr[ií]bete.*|amara\.org.*|\[\u2026\]|\.{2,})$/i;
function cleanTranscript(raw) {
  const s = String(raw || '').replace(/\[…\]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || HALLUCINATION_RE.test(s)) return '';
  return fixVocabulary(s);
}

async function transcribeWhisper(audioPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-voz-'));
  try {
    const wav = path.join(tmp, 'nota.wav');
    // Normaliza volumen y filtra ruido grave (<80 Hz) para micrófonos de celular/notebook.
    await run(FFMPEG, ['-y', '-i', audioPath, '-ac', '1', '-ar', '16000', '-af', 'highpass=f=80,dynaudnorm=f=150:g=11', '-t', '300', wav], 60000);
    const json = path.join(tmp, 'nota.json');
    await run(WHISPER_PY, [SCRIPT, wav, path.join(tmp, 'nota.txt'), json, '2'], 240000);
    const { segments = [] } = JSON.parse(fs.readFileSync(json, 'utf8'));
    return segments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const hasWhisper = () => Boolean(WHISPER_PY && fs.existsSync(WHISPER_PY) && fs.existsSync(SCRIPT));

// Motor local residente: lo conecta bot.js al arrancar (setLocal). Sin instalar, todo sigue como antes.
let local = null;
const setLocal = (engine) => { local = engine; };

// Tramos del dictado en vivo: sin la mayúscula ni el punto que el modelo pone a cada pedazo (el panel puntúa por pausas).
function tidy(text, punctuation) {
  if (punctuation || !text) return text;
  const t = text.replace(/[.,;:!?¡¿…]+/g, '').replace(/\s+/g, ' ').trim();
  return /^\p{Lu}\p{Ll}/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

// punctuation:false para tramos sueltos del dictado en vivo del PC (prioriza velocidad <1 s con Google).
// Notas completas y comandos de voz: prioriza Whisper local (beam_size=3 + vocabulario) si está instalado; Google como respaldo.
async function transcribe(audioPath, { punctuation = true, preferWhisper = punctuation } = {}) {
  if (local?.installed()) {
    // Respondió, aunque sea vacío: el audio no sale del PC.
    try { return tidy(cleanTranscript(await local.transcribe(audioPath)), punctuation); } catch (e) { console.error('Transcripción local:', e.message); }
  }
  if (preferWhisper && hasWhisper()) {
    try {
      const w = cleanTranscript(await transcribeWhisper(audioPath));
      if (w) return w;
    } catch {}
  }
  try {
    const g = cleanTranscript(await transcribeGoogle(audioPath, { punctuation }));
    if (g) return g;
  } catch {}
  if (hasWhisper()) {
    const w = cleanTranscript(await transcribeWhisper(audioPath));
    if (w) return w;
  }
  return '';
}

module.exports = { transcribe, transcribeGoogle, transcribeWhisper, fixVocabulary, planCuts, punctuate, setLocal };

if (require.main === module) {
  const target = process.argv[2];
  if (!target || target === 'test') {
    const assert = require('assert');
    assert.strictEqual(parseGoogleSpeechResponse('{"result":[]}\n{"result":[{"alternative":[{"transcript":"hola mundo"}]}]}'), 'hola mundo');
    // Cortes en el medio de cada pausa, nunca tramos de más de 14 s ni de menos de 1,2 s.
    assert.deepStrictEqual(planCuts([{ start: 3, end: 3.4 }, { start: 3.6, end: 3.9 }, { start: 9, end: 10 }]).map((c) => c.at), [3.2, 9.5]);
    assert.deepStrictEqual(planCuts([{ start: 20, end: 20.5 }]).map((c) => c.at), [14, 20.25]);
    assert.ok(planCuts([]).length === 0);
    // Pausa corta = coma, larga = punto, pregunta con ¿?.
    assert.strictEqual(punctuate([{ text: 'hola corvy', pauseAfter: 0.4 }, { text: 'mira esto', pauseAfter: 1.2 }, { text: 'cómo lo hago', pauseAfter: 99 }]), 'Hola corvy, mira esto. ¿Cómo lo hago?');
    assert.strictEqual(punctuate([{ text: 'puedes revisar el correo', pauseAfter: 99 }]), '¿Puedes revisar el correo?');
    assert.strictEqual(punctuate([{ text: 'que traten de copiarlo', pauseAfter: 0.3 }, { text: '', pauseAfter: 99 }]), 'Que traten de copiarlo.');
    assert.strictEqual(punctuate([{ text: 'y qué te dijo', pauseAfter: 99 }]), '¿Y qué te dijo?');
    assert.strictEqual(punctuate([{ text: 'hablé de corrido', pauseAfter: 0 }, { text: 'sin parar', pauseAfter: 99 }]), 'Hablé de corrido sin parar.', 'corte a los 14 s: sin coma');
    assert.strictEqual(tidy('Hola, ¿cómo estás?', false), 'hola cómo estás');
    assert.strictEqual(tidy('API de prueba.', false), 'API de prueba');
    assert.strictEqual(tidy('Hola.', true), 'Hola.');
    console.log('OK voice-note.js');
    process.exit(0);
  }
  transcribe(target).then((t) => console.log(t || '(sin voz)')).catch((e) => { console.error(e.message); process.exit(1); });
}
