/** Corvy — Rutas del panel. Voz local, notas de voz y dictado. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const tasks = require('../../agenda/tasks');
const voiceNote = require('../../meetings/voice-note');
const dictationPipeline = require('../../meetings/dictation-pipeline');
const vocabulary = require('../../meetings/vocabulary');
const practica = require('../../academic/practice');
const { readRaw } = require('../panel/files');
const { isLocalDesktop } = require('../panel/auth');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, brain, sendJson, readBody, voice } = ctx;
  let chatDictateArmedUntil = 0; // el próximo audio es dictado para el chat

  return async function handle(req, res, { urlObj, pathname }) {
    // Voz local del PC ("Oye Corvy"): src/voice/voice.js.
    if (voice && pathname.startsWith('/api/voice/')) {
      const act = pathname.slice('/api/voice/'.length);
      if (req.method === 'GET' && act === 'status') return sendJson(res, 200, { ok: true, ...voice.status() });
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: 'Método no permitido.' });
      // El teléfono oyó "Oye Corvy" y manda esa frase: aquí se transcribe mejor que allá. Devuelve solo la orden.
      if (act === 'order') {
        if (!voice.installed()) return sendJson(res, 409, { ok: false, message: 'La voz local no está instalada en el PC.' });
        const tmp = path.join(os.tmpdir(), `corvy-orden-${crypto.randomBytes(6).toString('hex')}.wav`);
        try {
          fs.writeFileSync(tmp, await readRaw(req, 2 * 1024 * 1024));
          const skip = Math.min(20, Math.max(0, Number(urlObj.searchParams.get('skip')) || 0));
          return sendJson(res, 200, { ok: true, text: await voice.transcribe(tmp, { skip }) });
        } catch (e) { return sendJson(res, 409, { ok: false, message: e.message }); } finally { fs.rmSync(tmp, { force: true }); }
      }
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      try {
        if (act === 'tts') {
          const wav = await voice.synth(body.text, { voice: body.voice, speed: body.speed });
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
          return res.end(wav);
        }
        if (act === 'stop') { voice.stop(); return sendJson(res, 200, { ok: true }); }
        if (act === 'devices') return sendJson(res, 200, { ok: true, mics: await voice.devices() });
        // Abrir el micrófono, grabar la huella o instalar programas solo se decide sentado frente al PC.
        if (!isLocalDesktop(req)) return sendJson(res, 403, { ok: false, message: 'Esto se cambia desde el PC donde corre Corvy.' });
        if (act === 'config') return sendJson(res, 200, { ok: true, ...voice.configure(body) });
        if (act === 'install') { voice.install(String(body.voice || '')); return sendJson(res, 200, { ok: true, ...voice.status() }); }
        if (act === 'train') { await voice.train(body.kind === 'voz' ? 'voz' : 'palabra', body.on !== false); return sendJson(res, 200, { ok: true }); }
        if (act === 'forget') { await voice.forget(); return sendJson(res, 200, { ok: true, message: 'Borré tu huella de voz.' }); }
      } catch (e) { return sendJson(res, 400, { ok: false, message: e.message }); }
      return sendJson(res, 404, { ok: false, message: 'Acción de voz desconocida.' });
    }
    // ---- Nota de voz y Dictado Google Speech (idioma del sistema) + respaldo Whisper local ----
    if (req.method === 'POST' && pathname === '/api/voice-note/arm-chat') {
      chatDictateArmedUntil = Date.now() + 90000;
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/api/vocabulario') {
      return sendJson(res, 200, { ok: true, entries: vocabulary.autoEntries() });
    }
    if (req.method === 'POST' && pathname === '/api/dictation/format') {
      const body = JSON.parse(await readBody(req) || '{}');
      const raw = String(body.text || '').trim();
      if (!raw) return sendJson(res, 200, { ok: true, text: '', stage: 1, intent: 'chat', mode: 'clean', model: '', ms: 0 });
      try {
        const result = await dictationPipeline.processDictation(raw, {
          allowLlm: body.allowLlm !== false,
          forceLlm: Boolean(body.force)
        });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        const fallback = dictationPipeline.cleanDeterministic(raw);
        return sendJson(res, 200, { ok: true, text: fallback.text, raw, stage: 1, intent: dictationPipeline.classifyDictationIntent(fallback.text), mode: 'clean', model: '', ms: 0 });
      }
    }
    if (req.method === 'POST' && pathname === '/api/voice-note') {
      const isDictate = urlObj.searchParams.get('mode') === 'dictate' || Date.now() < chatDictateArmedUntil;
      chatDictateArmedUntil = 0;
      const ext = (path.extname(urlObj.searchParams.get('name') || '') || '.m4a').replace(/[^.a-z0-9]/gi, '').slice(0, 6);
      const dir = path.join(config.downloadDir, 'Notas de voz');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `nota-${Date.now()}${ext}`);
      try { fs.writeFileSync(file, await readRaw(req, 25 * 1024 * 1024)); } catch (e) { return sendJson(res, 413, { ok: false, message: e.message }); }
      let text = '';
      // Los tramos de 3,5 s del dictado en vivo del PC son pedazos de frase: sin puntuación propia.
      const isChunk = /^tramo\./.test(urlObj.searchParams.get('name') || '');
      try { text = await voiceNote.transcribe(file, { punctuation: !isChunk }); } catch (e) { return sendJson(res, 500, { ok: false, message: `No pude transcribir: ${e.message}` }); }
      if (isDictate) {
        try { fs.unlinkSync(file); } catch {}
        if (!text) return sendJson(res, 200, { ok: true, mode: 'dictate', text: '', stage: 1, message: 'No escuché voz clara.' });
        // Tramos en vivo: solo Etapa 1 determinista (0 ms, 0 tokens). Dictado completo: pipeline híbrido 2 etapas (0 cuota principal).
        if (isChunk) {
          const clean = dictationPipeline.cleanDeterministic(text).text;
          return sendJson(res, 200, { ok: true, mode: 'dictate', text: clean, stage: 1, message: clean || 'No escuché voz clara.' });
        }
        const processed = await dictationPipeline.processDictation(text);
        return sendJson(res, 200, {
          ok: true,
          mode: 'dictate',
          text: processed.text,
          raw: text,
          stage: processed.stage,
          intent: processed.intent,
          model: processed.model,
          ms: processed.ms,
          message: processed.text || 'No escuché voz clara.'
        });
      }
      if (!text) return sendJson(res, 200, { ok: true, text: '', message: 'No escuché nada en la nota.' });
      text = dictationPipeline.cleanDeterministic(text).text || text;
      // "Bitácora: hoy configuré…" dictado va directo a la bitácora de práctica.
      const prac = practica.matchIntent(text);
      if (prac?.type === 'log') {
        practica.add(prac.text);
        brain.logTurn(`(nota de voz) ${text}`, 'bitácora', { task: 'chat', engine: 'Whisper local' });
        return sendJson(res, 200, { ok: true, text, message: `Anotado en la bitácora: ${prac.text}` });
      }
      // Whisper a veces escribe "Recuerda mañana…" en vez de "Recuérdame…": se prueba también como recordatorio.
      const intent = tasks.matchIntent(text) || tasks.matchIntent(`recuérdame ${text.replace(/^(recu[eé]rda(me)?|an[oó]ta(me)?|ap[uú]nta(me)?)\s+(que\s+)?/i, '')}`);
      const teach = intent ? null : brain.matchTeach(text);
      const message = intent ? tasks.apply(intent) : teach ? brain.applyTeach(teach) : tasks.apply({ type: 'add', text: text.replace(/[.\s]+$/, '') });
      brain.logTurn(`(nota de voz) ${text}`, message, { task: 'chat', engine: 'Whisper local' });
      return sendJson(res, 200, { ok: true, text, message });
    }

    return NEXT;
  };
};
