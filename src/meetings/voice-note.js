/**
 * Corvy — Voz -> texto con Google Speech Recognition (idioma del sistema, <1s) y respaldo local faster-whisper.
 *   transcribe(audio) -> texto limpio con vocabulario de Corvy corregido.
 * Uso: node src/meetings/voice-note.js <audio>
 */
const fs = require('fs');
const LOCALE = require('../locale');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const FFMPEG = fs.existsSync('C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe')
  ? 'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe'
  : 'ffmpeg';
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

async function transcribeGoogle(audioPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-gvoz-'));
  try {
    const pattern = path.join(tmp, 'chunk-%03d.flac');
    await run(FFMPEG, [
      '-y', '-i', audioPath,
      '-ac', '1', '-ar', '16000', '-sample_fmt', 's16',
      '-f', 'segment', '-segment_time', '14',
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
    // Un tramo fallido se reintenta una vez; Whisper queda solo para cuando Google no entrega nada.
    const parts = await Promise.all(chunks.map(async (f) => {
      const bytes = fs.readFileSync(path.join(tmp, f));
      try { return await recognize(bytes); } catch { return recognize(bytes).catch(() => ''); }
    }));
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function transcribeWhisper(audioPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-voz-'));
  try {
    const wav = path.join(tmp, 'nota.wav');
    await run(FFMPEG, ['-y', '-i', audioPath, '-ac', '1', '-ar', '16000', '-t', '300', wav], 60000);
    const json = path.join(tmp, 'nota.json');
    await run(WHISPER_PY, [SCRIPT, wav, path.join(tmp, 'nota.txt'), json, '1'], 240000);
    const { segments = [] } = JSON.parse(fs.readFileSync(json, 'utf8'));
    return segments.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function transcribe(audioPath) {
  try {
    const g = await transcribeGoogle(audioPath);
    if (g) return fixVocabulary(g);
  } catch {}
  const w = await transcribeWhisper(audioPath);
  return fixVocabulary(w);
}

module.exports = { transcribe, transcribeGoogle, transcribeWhisper, fixVocabulary };

if (require.main === module) {
  const target = process.argv[2];
  if (!target || target === 'test') {
    const assert = require('assert');
    assert.strictEqual(parseGoogleSpeechResponse('{"result":[]}\n{"result":[{"alternative":[{"transcript":"hola mundo"}]}]}'), 'hola mundo');
    console.log('OK voice-note.js');
    process.exit(0);
  }
  transcribe(target).then((t) => console.log(t || '(sin voz)')).catch((e) => { console.error(e.message); process.exit(1); });
}
