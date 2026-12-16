/**
 * Corvy — Voz en el PC: "Oye Corvy", transcripción y voz hablada, todo local (src/voice/voice_worker.py).
 *   createVoice(deps) -> { status, configure, install, transcribe, synth, preview, send, onState, shutdown }
 * La orden reconocida entra por /api/chat/send, igual que si la escribieras: mismos atajos, permisos y modelos.
 * Apagado por defecto: el micrófono solo se abre si el usuario enciende "Escuchar Corvy" en Perfil.
 * Autotest: node src/voice/voice.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');

const CATALOG = require('./catalog.json');
const DIR = process.env.CORVY_VOICE_DIR || path.join(__dirname, '..', '..', 'data', 'voice');
const PY = path.join(DIR, 'venv', 'Scripts', 'python.exe');
const MODELS = path.join(DIR, 'models');
const DEFAULTS = {
  enabled: false, voice: CATALOG.voices[0].id, speed: 1, speak: true, orb: true, chime: true,
  mic: '', voiceId: false, voiceIdThreshold: 0.45, followUp: 8, pauseInGame: true
};
const IDLE_EXIT_MS = 10 * 60 * 1000; // con la escucha apagada, los modelos se sueltan de la RAM a los 10 min

const has = (name) => fs.existsSync(path.join(MODELS, name));
const installed = () => fs.existsSync(PY) && has(CATALOG.vad.file) && has(CATALOG.wake.folder) && has(CATALOG.asr.folder);
const voices = () => CATALOG.voices.map((v) => ({ id: v.id, name: v.name, hint: v.hint, mb: v.mb, installed: has(v.folder) }));

/** Configuración válida a partir de lo que mande el panel: ignora claves desconocidas y acota los números. */
function cleanConfig(input = {}, base = DEFAULTS) {
  const out = { ...DEFAULTS, ...base };
  for (const k of ['enabled', 'speak', 'orb', 'chime', 'voiceId', 'pauseInGame']) if (typeof input[k] === 'boolean') out[k] = input[k];
  if (CATALOG.voices.some((v) => v.id === input.voice)) out.voice = input.voice;
  if (typeof input.mic === 'string') out.mic = input.mic.slice(0, 120);
  const num = (k, min, max) => { if (Number.isFinite(input[k])) out[k] = Math.min(max, Math.max(min, input[k])); };
  num('speed', 0.7, 1.5); num('voiceIdThreshold', 0.3, 0.8); num('followUp', 4, 20);
  return out;
}

/** Lo que se dice en voz alta: las primeras frases. El resto queda escrito en el chat. */
function spoken(message, max = 320) {
  let t = String(message || '').replace(/```[\s\S]*?```/g, ' ').replace(/^\[OPCION.*$/gm, '').replace(/\[(ARCHIVO|PREGUNTA|IMAGEN)[^\]]*\]/g, '').trim();
  if (!t) return 'Listo, te lo dejé en el chat.';
  const oneLine = t.replace(/\s*\n+\s*/g, (m, i) => (/[.:;!?,]$/.test(t.slice(0, i)) ? ' ' : '. ')).replace(/\s+/g, ' ');
  if (oneLine.length <= max) return oneLine;
  const cut = oneLine.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return `${end > 60 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}.`} El resto está en el chat.`;
}

function findPython() {
  for (const [bin, args] of [['py', ['-3.12']], ['py', ['-3.11']], ['py', ['-3.13']], ['python', []]]) {
    try {
      const v = execFileSync(bin, [...args, '-c', 'import sys;print(sys.version_info[0]*100+sys.version_info[1], sys.maxsize>2**32)'], { encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(' ');
      if (Number(v[0]) >= 310 && Number(v[0]) <= 314 && v[1] === 'True') return [bin, args];
    } catch {}
  }
  return null;
}

function createVoice({ config, saveConfig, ffmpeg = 'ffmpeg', port = 4322, pcDaemon = null, meetingActive = () => false, gameActive = () => false, log = console.log }) {
  let child = null;
  let seq = 1;
  let ready = false;
  let state = 'off';
  let lastText = '';
  let lastError = '';
  let chatId = '';
  let chatAt = 0;
  let turn = 0;
  let restarts = 0;
  let listening = false;
  let install = { running: false, pct: 0, step: '', error: '' };
  let idleTimer = null;
  let closing = false;
  let lastEvent = null;
  const waiting = new Map();
  const listeners = new Set();
  const cfg = () => cleanConfig(config.voice || {});

  function setState(next, extra = {}) {
    state = next;
    if (cfg().orb && pcDaemon?.overlayOrb) pcDaemon.overlayOrb(gameActive() && next === 'idle' ? 'off' : next).catch(() => {});
    publish(extra);
  }
  function publish(extra = {}) {
    const snap = { ...status(), ...extra };
    for (const cb of listeners) { try { cb(snap); } catch {} }
  }

  function start() {
    if (child || closing) return;
    ready = false;
    const c = spawn(PY, ['-u', path.join(__dirname, 'voice_worker.py')], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CORVY_VOICE_DIR: DIR, PYTHONIOENCODING: 'utf-8' }
    });
    child = c;
    try { os.setPriority(c.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
    c.stdin.on('error', () => {});
    let err = '';
    c.stderr.on('data', (d) => { err = (err + d).slice(-600); });
    readline.createInterface({ input: c.stdout }).on('line', (line) => { let m; try { m = JSON.parse(line); } catch { return; } onMessage(m); });
    c.on('error', (e) => { lastError = e.message; });
    c.on('close', () => {
      if (child === c) child = null;
      ready = false;
      listening = false;
      for (const w of waiting.values()) w.reject(new Error('La voz local se detuvo.'));
      waiting.clear();
      if (closing || !cfg().enabled) { setState('off'); return; }
      lastError = err.trim().split('\n').pop() || 'La voz local se detuvo.';
      log(`Voz local: ${lastError}`);
      setState('off');
      // Reintento con espera creciente; si falla 5 veces seguidas se queda quieto hasta que lo enciendas de nuevo.
      if (restarts < 5) setTimeout(() => apply(), 2000 * 2 ** restarts++).unref();
    });
    sendRaw({ cmd: 'config', config: cfg() });
  }

  const sendRaw = (m) => { try { child?.stdin.write(`${JSON.stringify(m)}\n`); } catch {} };
  function call(cmd, args = {}, timeoutMs = 60000) {
    if (!installed()) return Promise.reject(new Error('La voz local no está instalada. Instálala en Perfil → Voz.'));
    start();
    touch();
    return new Promise((resolve, reject) => {
      const id = seq++;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('La voz local tardó demasiado.')); }, timeoutMs);
      waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      sendRaw({ id, cmd, ...args });
    });
  }
  function touch() {
    clearTimeout(idleTimer);
    if (cfg().enabled) return;
    idleTimer = setTimeout(() => { if (!cfg().enabled && !waiting.size) sendRaw({ cmd: 'quit' }); }, IDLE_EXIT_MS);
    idleTimer.unref();
  }

  function onMessage(m) {
    if (m.id) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (w) (m.ok ? w.resolve(m) : w.reject(new Error(m.error || 'Falló la voz local.')));
      return;
    }
    if (m.event === 'ready') { ready = true; publish(); return; }
    if (m.event === 'mic') { if (m.ok) { restarts = 0; lastError = ''; setState('idle'); } return; }
    if (m.event === 'state') {
      // Mientras hay una orden en curso, el "reposo" del micrófono no tapa "pensando".
      if (m.state === 'idle' && ['thinking', 'executing'].includes(state)) return;
      setState(m.state === 'transcribing' ? 'thinking' : listening || m.state === 'speaking' ? m.state : 'off');
      return;
    }
    if (m.event === 'wake') return;
    if (m.event === 'stop') { turn++; setState('idle'); return; }
    if (m.event === 'command') { handleCommand(m).catch((e) => fail(e)); return; }
    if (m.event === 'enroll' || m.event === 'learn') {
      if (m.done && m.ok && m.threshold) save({ voiceId: true, voiceIdThreshold: m.threshold });
      lastEvent = m;
      publish({ training: m });
      return;
    }
    if (m.event === 'error') { lastError = m.message; log(`Voz local: ${m.message}`); publish(); }
  }

  const fail = (e) => { lastError = e.message; say('No pude completar eso.'); };
  async function http(pathname, body) {
    const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000)
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.message || `HTTP ${r.status}`);
    return d;
  }

  async function handleCommand({ text, ms }) {
    const mine = ++turn;
    lastText = require('../meetings/vocabulary').fix(text);
    const t0 = Date.now();
    setState('thinking', { text: lastText });
    // Misma conversación si seguiste hablando hace menos de 10 min; si no, un chat nuevo.
    const sent = await http('/api/chat/send', { value: lastText, chatId: Date.now() - chatAt < 600000 ? chatId : '' });
    chatId = sent.chatId;
    chatAt = Date.now();
    let job = sent;
    for (let wait = 60; ; wait = Math.min(700, wait + 60)) {
      job = await http(`/api/chat/job?id=${encodeURIComponent(sent.jobId)}`);
      if (mine !== turn) return; // dijiste "para" o diste otra orden
      if (!['queued', 'running'].includes(job.status)) break;
      const next = job.step ? 'executing' : 'thinking';
      if (next !== state) setState(next);
      await new Promise((r) => setTimeout(r, wait));
    }
    log(`Voz: "${lastText}" · escuchar ${ms} ms · responder ${Date.now() - t0} ms`);
    // Volumen, pausa, siguiente…: el efecto se nota solo; hablar encima de la música molesta.
    const silent = (job.actions || []).some((a) => /^pc\.(media|volume|brightness|lock)/.test(a)) && job.status === 'done';
    if (silent || !cfg().speak) { setState('executing'); setTimeout(() => { if (mine === turn) setState('idle'); }, 700); return; }
    say(spoken(job.message || (job.status === 'cancelled' ? 'Cancelado.' : '')), /\?\s*$/.test(String(job.message || '').trim()) || job.engine !== 'Fast-Path');
  }

  function say(text, followUp = false) {
    call('speak', { text, followUp: followUp ? cfg().followUp : 0 }, 180000).catch((e) => { lastError = e.message; setState(listening ? 'idle' : 'off'); });
  }

  const shouldListen = () => cfg().enabled && installed() && !meetingActive() && !(cfg().pauseInGame && gameActive());
  function apply() {
    const on = shouldListen();
    if (cfg().enabled && installed()) { start(); sendRaw({ cmd: 'config', config: cfg() }); }
    if (!child || on === listening) { if (!cfg().orb) pcDaemon?.overlayOrb?.('off').catch(() => {}); return; }
    listening = on;
    if (on) { sendRaw({ id: 0, cmd: 'warm' }); sendRaw({ cmd: 'listen', on: true }); }
    else { sendRaw({ cmd: 'listen', on: false }); sendRaw({ cmd: 'stop_speak' }); turn++; setState('off'); touch(); }
  }
  // Reuniones y juegos: suelta el micrófono al empezar y lo retoma al terminar.
  const watch = setInterval(() => { if (cfg().enabled) apply(); }, 4000);
  watch.unref();

  function save(patch) { config.voice = cleanConfig(patch, config.voice || {}); saveConfig(config); }
  function configure(patch) {
    if (patch.enabled === true && !installed()) throw new Error('Primero instala la voz local.');
    if (patch.voiceId === true && !fs.existsSync(path.join(DIR, 'owner.npy'))) throw new Error('Primero graba tu voz para reconocerte.');
    if (patch.voice && !voices().find((v) => v.id === patch.voice)?.installed) throw new Error('Primero descarga esa voz.');
    restarts = 0;
    save(patch);
    if (child) sendRaw({ cmd: 'config', config: cfg() });
    apply();
    publish();
    return status();
  }

  function status() {
    const c = cfg();
    return {
      installed: installed(), installing: install, state: listening || state !== 'off' ? state : 'off', listening, ready,
      paused: c.enabled && installed() && !listening ? (meetingActive() ? 'reunion' : gameActive() ? 'juego' : '') : '',
      config: c, voices: voices(), owner: fs.existsSync(path.join(DIR, 'owner.npy')), text: lastText, error: lastError, training: lastEvent,
      sizeMb: CATALOG.wake.mb + CATALOG.asr.mb + CATALOG.vad.mb + CATALOG.speaker.mb + CATALOG.voices[0].mb + 60
    };
  }

  function runStep(bin, args, onLine) {
    return new Promise((resolve, reject) => {
      const c = spawn(bin, args, { windowsHide: true, env: { ...process.env, CORVY_VOICE_DIR: DIR, PYTHONIOENCODING: 'utf-8' } });
      let err = '';
      let failed = '';
      c.stderr.on('data', (d) => { err = (err + d).slice(-600); });
      readline.createInterface({ input: c.stdout }).on('line', (l) => { try { const m = JSON.parse(l); if (m.error) failed = m.error; onLine?.(m); } catch {} });
      c.on('error', reject);
      c.on('close', (code) => (code ? reject(new Error(failed || err.trim().split('\n').pop() || `código ${code}`)) : resolve()));
    });
  }

  /** Instala el motor (base) o una voz más. Se puede repetir: salta lo que ya está. */
  async function doInstall(voiceId = '') {
    if (install.running) return;
    const step = (pct, text) => { install = { running: true, pct, step: text, error: '', voice: voiceId }; publish(); };
    step(0, 'Preparando');
    try {
      fs.mkdirSync(DIR, { recursive: true });
      if (!fs.existsSync(path.join(DIR, 'venv', '.ok'))) {
        const py = findPython();
        if (!py) throw new Error('Falta Python 3.10 a 3.14 de 64 bits. Instálalo con: winget install Python.Python.3.12');
        step(1, 'Instalando el motor de voz');
        await runStep(py[0], [...py[1], '-m', 'venv', path.join(DIR, 'venv')]);
        await runStep(PY, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '--only-binary', ':all:', ...CATALOG.packages]);
        fs.writeFileSync(path.join(DIR, 'venv', '.ok'), CATALOG.packages.join('\n'));
      }
      await runStep(PY, [path.join(__dirname, 'voice_setup.py'), ...(voiceId ? ['voz', voiceId] : ['base'])], (m) => { if (m.step && !m.done) step(m.pct, m.step); });
      install = { running: false, pct: 100, step: 'Listo', error: '' };
      if (voiceId) configure({ voice: voiceId });
    } catch (e) {
      install = { running: false, pct: 0, step: '', error: `No pude instalar la voz: ${e.message}` };
    }
    publish();
  }

  async function synth(text, { voice = '', speed } = {}) {
    const out = path.join(os.tmpdir(), `corvy-tts-${process.pid}-${seq}.wav`);
    try {
      await call('synth', { text: String(text || '').slice(0, 4000), voice: voice || cfg().voice, speed: speed || cfg().speed, out }, 120000);
      return fs.readFileSync(out);
    } finally { fs.rmSync(out, { force: true }); }
  }

  /** skip: segundo donde termina "Corvy"; con él se devuelve solo la orden. */
  async function transcribe(file, { skip } = {}) {
    const r = await call('transcribe', { path: file, ffmpeg, skip }, 600000);
    return r.text;
  }

  function train(kind, on = true) {
    if (!listening) throw new Error('Enciende "Escuchar Corvy" antes de grabar.');
    lastEvent = null;
    return call(kind === 'voz' ? 'enroll' : 'learn', { on });
  }
  async function forget() { await call('forget'); save({ voiceId: false }); sendRaw({ cmd: 'config', config: cfg() }); publish(); }

  setTimeout(apply, 3000).unref();
  return {
    status, configure, install: doInstall, installed, transcribe, synth, train, forget, say,
    _hear: (file) => call('hear', { path: file, ffmpeg }), // diagnóstico: un archivo en vez del micrófono
    devices: async () => (await call('devices')).mics,
    stop: () => { turn++; sendRaw({ cmd: 'stop_speak' }); if (listening) setState('idle'); },
    listenNow: () => { if (!listening) throw new Error('Enciende "Escuchar Corvy" primero.'); sendRaw({ cmd: 'arm' }); },
    onState: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    shutdown: () => { closing = true; clearInterval(watch); pcDaemon?.overlayOrb?.('off').catch(() => {}); try { child?.stdin.end(); } catch {} try { child?.kill(); } catch {} }
  };
}

module.exports = { createVoice, cleanConfig, spoken, installed, CATALOG };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  assert.strictEqual(cleanConfig().enabled, false, 'el micrófono nace apagado');
  const c = cleanConfig({ enabled: true, voice: 'no-existe', speed: 9, basura: 1, voiceIdThreshold: 'x' });
  assert.deepStrictEqual([c.enabled, c.voice, c.speed, c.basura, c.voiceIdThreshold], [true, CATALOG.voices[0].id, 1.5, undefined, 0.45]);
  assert.strictEqual(cleanConfig({ speak: false }, { voice: 'ald' }).voice, 'ald', 'un cambio no borra lo demás');
  assert.strictEqual(spoken('Son las 15:04.'), 'Son las 15:04.');
  assert.strictEqual(spoken('[ARCHIVO: C:\\x.pdf]'), 'Listo, te lo dejé en el chat.');
  assert.strictEqual(spoken('Encontré dos\nEl primero es largo'), 'Encontré dos. El primero es largo');
  const long = spoken(`${'Una frase bastante normal para leer. '.repeat(30)}`);
  assert.ok(long.length < 360 && long.endsWith('El resto está en el chat.'));
  assert.strictEqual(new Set(CATALOG.voices.map((v) => v.id)).size, CATALOG.voices.length);
  console.log('OK voice.js');
  process.exit(0);
}
