/**
 * Corvy — Modo Reunión:
 *   1. Grabación directa en segundo plano (Audio del PC vía WASAPI Loopback + Micrófono) sin abrir OBS.
 *   2. Vigilante automático de la carpeta Videos (detecta cuando termina una grabación de OBS / Game Bar).
 *   3. Transcripción con marcas de tiempo (faster-whisper) -> Descargas/Corvy/Transcripciones.
 *   4. Resumen ejecutivo y puntos clave -> Descargas/Corvy/Resumenes.
 * Autotest: node src/meeting.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const FFMPEG_BIN = require('../paths').ffmpeg();
const CSC_BIN = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const { WHISPER_ENV } = require('../paths');
const { pythonCommand } = require('../lib/python');
const WHISPER_PY = require('../paths').whisperPython();
const TRANSCRIBE_SCRIPT = path.join(__dirname, 'transcribe-meeting.py');
const WASAPI_CS = path.join(__dirname, 'wasapi-rec.cs');

const VIDEO_EXT_RE = /\.(mp4|mkv|mov|webm)$/i;

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();

function matchIntent(text) {
  const t = norm(text);
  if (!t || t.length > 110) return null;

  if (/^(?:(?:porfa(?:vor)?|oye|corvy)\s+)?(?:inicia(?:r)?|empieza|empezar|comienza|comenzar|activa(?:r)?|prende|graba(?:r)?)\s+(?:el\s+)?(?:modo\s+reunion|(?:la|una)\s+reunion|reunion|grabacion\s+de\s+(?:la\s+)?reunion)(?:\s+(?:de|sobre|con)\s+(.+))?$/.test(t)) {
    const m = t.match(/(?:reunion)\s+(?:de|sobre|con)\s+(.+)$/);
    return { type: 'start', label: m ? m[1].trim() : '' };
  }
  if (/^modo\s+reunion(?:\s+(.+))?$/.test(t)) {
    const m = t.match(/^modo\s+reunion(?:\s+(.+))?$/);
    const arg = (m && m[1] || '').trim();
    if (/^(off|apagar|detener|terminar|parar|fin)$/.test(arg)) return { type: 'stop' };
    return { type: 'start', label: /^(on|activar|iniciar|grabar)$/.test(arg) ? '' : arg };
  }
  if (/^(?:(?:porfa(?:vor)?|oye|corvy|ya)\s+)?(?:termina(?:r)?|deten(?:er)?|para(?:r)?|finaliza(?:r)?|corta(?:r)?|fin(?:\s+de)?|acaba(?:r)?)\s+(?:el\s+)?(?:modo\s+reunion|(?:la\s+)?(?:grabacion(?:\s+de\s+(?:la\s+)?reunion)?|reunion))$/.test(t)
    || /^(?:termina(?:r)?|deten(?:er)?|para(?:r)?)\s+de\s+grabar(?:\s+la\s+reunion)?$/.test(t)) {
    return { type: 'stop' };
  }
  if (/^(?:cual\s+es\s+el\s+)?estado\s+(?:de\s+(?:la\s+)?)?reunion$|^estas\s+grabando(?:\s+(?:la\s+)?reunion)?$/.test(t)) {
    return { type: 'status' };
  }
  if (/^(?:transcribe|procesa|resume)\s+(?:la\s+)?ultima\s+(?:reunion|grabacion)(?:\s+de\s+videos)?$/.test(t)) {
    return { type: 'process_latest' };
  }
  if (/^(?:(?:porfa(?:vor)?|oye|corvy)\s+)?(?:retoma(?:r)?|reanuda(?:r)?|continua(?:r)?)\s+(?:la\s+)?(?:ultima\s+)?(?:transcripcion(?:\s+de\s+(?:la\s+)?reunion)?|reunion(?:\s+pendiente)?)$/.test(t)) {
    return { type: 'resume' };
  }
  return null;
}

function formatStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

function sanitizeSlug(raw) {
  return String(raw || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m} min ${r} s` : `${r} s`;
}

function buildFallbackSummary(segments = [], durationSec = 0, title = 'Reunión') {
  const totalText = segments.map((s) => s.text).join(' ');
  const sentences = totalText.split(/(?<=[.?!])\s+/).filter((x) => x.length > 25);
  const sample = sentences.slice(0, 8);
  const lines = [
    `Resumen de ${title}`,
    `Duración: ${formatDuration(durationSec)}`,
    ``,
    `Puntos principales detectados en la grabación:`
  ];
  if (!sample.length) {
    lines.push('• No se detectó suficiente contenido hablado para extraer puntos clave.');
  } else {
    for (const s of sample) lines.push(`• ${s.trim()}`);
  }
  return lines.join('\n');
}

function ensureWasapiBin(binPath) {
  if (fs.existsSync(binPath)) return Promise.resolve(binPath);
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(CSC_BIN) || !fs.existsSync(WASAPI_CS)) {
      return reject(new Error('Compilador C# o fuente wasapi-rec.cs no disponible.'));
    }
    fs.mkdirSync(path.dirname(binPath), { recursive: true });
    execFile(CSC_BIN, ['/nologo', '/optimize', `/out:${binPath}`, WASAPI_CS], { windowsHide: true, timeout: 15000 }, (err) => {
      if (err || !fs.existsSync(binPath)) reject(new Error('No se pudo compilar wasapi-rec.exe'));
      else resolve(binPath);
    });
  });
}

function runFfmpeg(args, timeout = 300000) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG_BIN, args, { windowsHide: true, timeout }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`FFmpeg falló: ${(stderr || err.message || '').slice(-200)}`));
      else resolve();
    });
  });
}

function isFileLocked(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (e) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    return e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES';
  }
}

function createMeetingManager({
  downloadDir = path.join(__dirname, '..', '..', 'files'),
  dataDir = path.join(__dirname, '..', '..', 'data'),
  workDir = path.join(__dirname, '..', '..', 'workspace'),
  summarizeFn = null,
  isLightFn = () => false,
  onProcessed = null
} = {}) {
  const wasapiBin = path.join(dataDir, 'wasapi-rec.exe');
  const activeSessionDir = path.join(workDir, 'meeting-active');
  let recording = null;
  let processingNow = null;
  let processingPct = null;
  let processingStartedAt = 0;
  let lastProgressAt = 0;
  let whisperProc = null;

  function status() {
    return {
      recording: !!recording,
      startedAt: recording ? recording.startedAt : null,
      elapsedSec: recording ? Math.round((Date.now() - recording.startedAt) / 1000) : 0,
      label: recording ? recording.label : '',
      processing: processingNow,
      pct: processingPct,
      processingStartedAt,
      lastProgressAt
    };
  }

  // Detiene la transcripción en curso. El audio de origen no se borra: se puede retomar.
  function cancelProcessing() {
    if (!whisperProc) return false;
    execFile('taskkill', ['/PID', String(whisperProc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    return true;
  }

  async function startRecording(label = '') {
    if (recording) {
      const elapsed = formatDuration((Date.now() - recording.startedAt) / 1000);
      return {
        ok: false,
        alreadyActive: true,
        message: `Ya estoy grabando una reunión desde hace ${elapsed}. Escribe "terminar reunión" cuando quieras detenerla y transcribirla.`
      };
    }

    await ensureWasapiBin(wasapiBin);
    fs.mkdirSync(activeSessionDir, { recursive: true });
    const stamp = formatStamp();
    const loopWav = path.join(activeSessionDir, `loop-${stamp}.wav`);
    const micWav = path.join(activeSessionDir, `mic-${stamp}.wav`);
    const stopFlag = path.join(activeSessionDir, `stop-${stamp}.flag`);
    try { fs.unlinkSync(stopFlag); } catch {}

    const proc = spawn(wasapiBin, [loopWav, micWav, stopFlag], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const ready = await new Promise((resolve) => {
      let out = '';
      const timer = setTimeout(() => resolve({ ok: !proc.killed && proc.exitCode === null, raw: out }), 2000);
      proc.stdout.on('data', (d) => {
        out += String(d);
        if (out.includes('READY')) {
          clearTimeout(timer);
          resolve({ ok: true, raw: out.trim() });
        }
      });
      proc.on('exit', () => {
        clearTimeout(timer);
        resolve({ ok: false, raw: out });
      });
    });

    if (!ready.ok) {
      try { proc.kill(); } catch {}
      throw new Error('No pude iniciar la captura de audio de Windows.');
    }

    recording = {
      startedAt: Date.now(),
      label: String(label || '').trim(),
      stamp,
      proc,
      loopWav,
      micWav,
      stopFlag
    };

    const tag = recording.label ? ` («${recording.label}»)` : '';
    return {
      ok: true,
      message: `Modo Reunión activo${tag}: estoy grabando el audio del PC y tu micrófono en segundo plano. Cuando termine, escríbeme "terminar reunión" y guardaré la transcripción con tiempos y el resumen en sus carpetas.`
    };
  }

  async function stopRecording({ onStep } = {}) {
    if (!recording) {
      return {
        ok: false,
        message: 'No hay ninguna grabación de reunión activa en este momento. Escribe "iniciar reunión" para empezar a grabar.'
      };
    }

    const session = recording;
    recording = null;
    const durationSec = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));

    onStep?.('Cerrando captura de audio');
    try { fs.writeFileSync(session.stopFlag, 'stop', 'utf8'); } catch {}

    await new Promise((resolve) => {
      if (session.proc.exitCode !== null) return resolve();
      const t = setTimeout(() => {
        try { session.proc.kill(); } catch {}
        resolve();
      }, 4000);
      session.proc.once('exit', () => { clearTimeout(t); resolve(); });
    });

    onStep?.('Mezclando audio del PC y micrófono');
    const hasLoop = fs.existsSync(session.loopWav) && fs.statSync(session.loopWav).size > 200;
    const hasMic = fs.existsSync(session.micWav) && fs.statSync(session.micWav).size > 200;
    if (!hasLoop && !hasMic) {
      throw new Error('La grabación terminó sin datos de audio.');
    }

    const mixedWav = path.join(activeSessionDir, `mixed-${session.stamp}.wav`);
    if (hasLoop && hasMic) {
      await runFfmpeg([
        '-y', '-i', session.loopWav, '-i', session.micWav,
        '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0',
        '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', mixedWav
      ]);
    } else {
      const single = hasLoop ? session.loopWav : session.micWav;
      await runFfmpeg(['-y', '-i', single, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', mixedWav]);
    }

    try { fs.unlinkSync(session.loopWav); } catch {}
    try { fs.unlinkSync(session.micWav); } catch {}
    try { fs.unlinkSync(session.stopFlag); } catch {}

    const result = await processMediaFile(mixedWav, {
      label: session.label,
      stamp: session.stamp,
      durationHintSec: durationSec,
      onStep
    });

    try { fs.unlinkSync(mixedWav); } catch {}
    return result;
  }

  // Retoma la grabación que quedó sin transcribir. El audio no se borra: es la única copia si hay que repetirla.
  async function resumePending({ onStep } = {}) {
    if (processingNow) return { ok: false, message: 'Ya hay una transcripción en curso.' };
    let pending = [];
    try {
      pending = fs.readdirSync(activeSessionDir)
        .filter((n) => /^mixed-.+\.wav$/i.test(n))
        .map((n) => ({ file: path.join(activeSessionDir, n), mtime: fs.statSync(path.join(activeSessionDir, n)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
    } catch {}
    if (!pending.length) return { ok: false, message: 'No hay ninguna reunión pendiente por transcribir.' };
    const stamp = path.basename(pending[0].file, '.wav').replace(/^mixed-/i, '');
    return processMediaFile(pending[0].file, { stamp, onStep });
  }

  async function processMediaFile(inputPath, { label = '', stamp = '', durationHintSec = 0, onStep = null } = {}) {
    const transDir = path.join(downloadDir, 'Transcripciones');
    const resDir = path.join(downloadDir, 'Resumenes');
    fs.mkdirSync(transDir, { recursive: true });
    fs.mkdirSync(resDir, { recursive: true });
    fs.mkdirSync(workDir, { recursive: true });

    const baseName = path.basename(inputPath, path.extname(inputPath));
    const tagSlug = sanitizeSlug(label || baseName.replace(/^(mixed|reunion)-?/i, ''));
    const timeSlug = stamp || formatStamp();
    const finalSlug = tagSlug && !timeSlug.includes(tagSlug) ? `${tagSlug}_${timeSlug}` : timeSlug;

    const transcriptPath = path.join(transDir, `Transcripcion_${finalSlug}.txt`);
    const summaryPath = path.join(resDir, `Resumen_${finalSlug}.md`);
    const tempJson = path.join(workDir, `transcript-${finalSlug}.json`);

    processingNow = path.basename(inputPath);
    processingPct = null;
    processingStartedAt = lastProgressAt = Date.now();
    let wavToUse = inputPath;
    let tempWav = null;

    try {
      const isAlreadyMonoWav = /\.wav$/i.test(inputPath) && path.dirname(inputPath) === activeSessionDir;
      if (!isAlreadyMonoWav) {
        onStep?.('Extrayendo audio de la grabación');
        tempWav = path.join(workDir, `extract-${finalSlug}.wav`);
        await runFfmpeg(['-y', '-i', inputPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', tempWav]);
        wavToUse = tempWav;
      }

      onStep?.('Transcribiendo reunión con Whisper');
      const workers = isLightFn() ? '2' : '4';
      await new Promise((resolve, reject) => {
        const { bin, args } = pythonCommand(TRANSCRIBE_SCRIPT, [wavToUse, transcriptPath, tempJson, workers], { ...WHISPER_ENV, python: WHISPER_PY });
        const py = spawn(bin, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        whisperProc = py;
        let errOut = '';
        const avance = {};
        py.stdout.on('data', (d) => {
          for (const [, chunk, total, pct] of String(d).matchAll(/AVANCE chunk=(\d+)\/(\d+) pct=(\d+)/g)) {
            avance[chunk] = Number(pct);
            const global = Math.floor(Object.values(avance).reduce((a, b) => a + b, 0) / Number(total));
            processingNow = `${path.basename(inputPath)} (${global}%)`;
            processingPct = global;
            lastProgressAt = Date.now();
            onStep?.(`Transcribiendo reunión con Whisper (${global}%)`);
          }
        });
        py.stderr.on('data', (d) => { errOut += String(d); });
        py.on('close', (code) => {
          whisperProc = null;
          if (code !== 0 || !fs.existsSync(transcriptPath)) {
            reject(new Error(`Whisper falló (código ${code}): ${errOut.slice(-200)}`));
          } else resolve();
        });
        py.on('error', reject);
      });

      let parsed = { durationSec: durationHintSec, segments: [] };
      try { parsed = JSON.parse(fs.readFileSync(tempJson, 'utf8')); } catch {}
      const durationSec = parsed.durationSec || durationHintSec;
      const segments = Array.isArray(parsed.segments) ? parsed.segments : [];
      const transcriptText = fs.readFileSync(transcriptPath, 'utf8');
      const title = label || baseName;

      onStep?.('Generando resumen y puntos clave');
      let summaryText = '';
      if (typeof summarizeFn === 'function' && segments.length > 0) {
        try {
          summaryText = String(await summarizeFn(transcriptText, { durationSec, segmentCount: segments.length, title }) || '').trim();
        } catch (e) {
          console.error('Resumen con IA falló:', e.message);
        }
      }
      if (!summaryText) {
        const note = segments.length ? 'No pude generar el resumen con IA. Estas son frases tomadas de la transcripción:\n\n' : '';
        summaryText = note + buildFallbackSummary(segments, durationSec, title);
      }

      fs.writeFileSync(summaryPath, summaryText + '\n', 'utf8');
      try { fs.unlinkSync(tempJson); } catch {}
      if (tempWav) { try { fs.unlinkSync(tempWav); } catch {} }

      const payload = {
        ok: true,
        title,
        durationSec,
        durationFormatted: formatDuration(durationSec),
        segmentCount: segments.length,
        transcriptPath,
        summaryPath,
        summaryText,
        sourcePath: inputPath
      };
      onProcessed?.(payload);
      return payload;
    } finally {
      processingNow = null;
      processingPct = null;
      if (tempWav) { try { fs.unlinkSync(tempWav); } catch {} }
      try { fs.unlinkSync(tempJson); } catch {}
    }
  }

  async function processLatestVideo({ videosDirs, onStep } = {}) {
    const dirs = videosDirs || [path.join(os.homedir(), 'Videos'), path.join(os.homedir(), 'Videos', 'Captures')];
    const candidates = [];
    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      for (const name of fs.readdirSync(d)) {
        if (!VIDEO_EXT_RE.test(name)) continue;
        const full = path.join(d, name);
        try {
          const st = fs.statSync(full);
          if (st.isFile() && st.size > 100 * 1024) candidates.push({ path: full, mtimeMs: st.mtimeMs });
        } catch {}
      }
    }
    if (!candidates.length) {
      return { ok: false, message: 'No encontré grabaciones de video en tu carpeta Videos.' };
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return processMediaFile(candidates[0].path, { onStep });
  }

  function startVideosWatcher({ dirs, isBusy } = {}) {
    const targetDirs = (dirs || [path.join(os.homedir(), 'Videos'), path.join(os.homedir(), 'Videos', 'Captures')])
      .filter((d, i, a) => d && a.indexOf(d) === i && fs.existsSync(d));
    const watchers = [];
    const timers = new Map();
    const lastSize = new Map();
    const processed = new Set();
    const bootTime = Date.now();
    let stopped = false;

    function checkCandidate(filePath) {
      if (stopped || processed.has(filePath)) return;
      let st;
      try { st = fs.statSync(filePath); } catch {
        timers.delete(filePath);
        lastSize.delete(filePath);
        return;
      }
      if (!st.isFile() || st.mtimeMs < bootTime - 2000) return;

      const prevSize = lastSize.get(filePath);
      lastSize.set(filePath, st.size);

      // Si sigue creciendo o el grabador (OBS / Game Bar) aún tiene el archivo abierto, revisamos de nuevo en 4 s.
      if (st.size < 120 * 1024 || prevSize !== st.size || isFileLocked(filePath)) {
        const t = setTimeout(() => checkCandidate(filePath), 4000);
        timers.set(filePath, t);
        return;
      }

      // Jugando: el clip espera (ffmpeg + transcripción traban la partida); se reintenta cada minuto.
      if (isBusy?.()) {
        timers.set(filePath, setTimeout(() => checkCandidate(filePath), 60000));
        return;
      }

      timers.delete(filePath);
      lastSize.delete(filePath);
      processed.add(filePath);
      processMediaFile(filePath).catch((e) => console.error('Auto-reunión Videos:', e.message));
    }

    for (const dir of targetDirs) {
      try {
        const w = fs.watch(dir, { persistent: false }, (_ev, fileName) => {
          if (!fileName || !VIDEO_EXT_RE.test(String(fileName))) return;
          const full = path.join(dir, String(fileName));
          if (processed.has(full)) return;
          clearTimeout(timers.get(full));
          timers.set(full, setTimeout(() => checkCandidate(full), 3500));
        });
        w.on('error', () => {});
        watchers.push(w);
      } catch {}
    }

    return {
      dirs: targetDirs,
      stop() {
        stopped = true;
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
        for (const w of watchers) { try { w.close(); } catch {} }
        watchers.length = 0;
      }
    };
  }

  return {
    status,
    cancelProcessing,
    resumePending,
    startRecording,
    stopRecording,
    processMediaFile,
    processLatestVideo,
    startVideosWatcher
  };
}

module.exports = {
  matchIntent,
  formatDuration,
  createMeetingManager
};

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(matchIntent('iniciar reunión'), { type: 'start', label: '' });
  assert.deepStrictEqual(matchIntent('grabar reunión de práctica SLEP'), { type: 'start', label: 'practica slep' });
  assert.deepStrictEqual(matchIntent('modo reunión'), { type: 'start', label: '' });
  assert.deepStrictEqual(matchIntent('terminar reunión'), { type: 'stop' });
  assert.deepStrictEqual(matchIntent('detén la grabación de la reunión'), { type: 'stop' });
  assert.deepStrictEqual(matchIntent('modo reunión off'), { type: 'stop' });
  assert.deepStrictEqual(matchIntent('estado de la reunión'), { type: 'status' });
  assert.deepStrictEqual(matchIntent('transcribe la última grabación'), { type: 'process_latest' });
  assert.deepStrictEqual(matchIntent('retoma la reunión'), { type: 'resume' });
  assert.deepStrictEqual(matchIntent('continúa la transcripción de la reunión'), { type: 'resume' });
  assert.strictEqual(matchIntent('retoma el proyecto de la reunión'), null);
  assert.strictEqual(matchIntent('hola cómo estás'), null);
  console.log('OK meeting.js autotest');
}
