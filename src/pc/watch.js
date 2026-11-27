/**
 * Corvy — "Avísame cuando termine…" (0 tokens): vigila una descarga en curso o un programa y avisa al terminar.
 *   "avísame cuando termine la descarga"      -> espera a que desaparezcan los .crdownload/.part de Descargas
 *   "avísame cuando se cierre blender"        -> espera a que ese proceso termine
 *   "avísame cuando termine el render"        -> busca el texto en títulos de ventana y nombres de proceso
 * Autotest: node src/watch.js
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let POLL_MS = 5000; // la prueba lo acorta
const PARTIAL = /\.(crdownload|part|partial|download|opdownload)$/i;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const STOP = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'mi', 'un', 'una', 'que', 'esta', 'este', 'programa', 'proceso', 'app']);
const active = new Map(); // id -> { id, label, startedAt, timer }

const AVISA = '(?:avisame|notificame|dime|me avisas)';
const APAGA = '(?:apaga(?:r|me)?|apagate)(?: el)?(?: pc| computador| equipo)?';

/**
 * "avísame cuando termine X" · "apaga el pc cuando termine la descarga" · "apaga cuando la gpu baje de 60"
 * · "cancela el apagado". then = 'shutdown' si al terminar hay que apagar.
 */
function matchIntent(text) {
  const t = norm(text).replace(/[.!?¡¿,]/g, '').replace(/^corvy\s+/, '').trim();
  if (/^(cancela|anula|deten|para|no)( el)? apagado$/.test(t)) return { kind: 'cancel' };
  let m = t.match(new RegExp(`^(${AVISA}|${APAGA})\\s+cuando\\s+la\\s+(?:gpu|grafica|tarjeta(?: de video| grafica)?)\\s+(?:baje|este|quede)\\s+(?:de|bajo|por debajo de|a menos de)\\s+(\\d{2,3})(?:\\s*(?:grados|°|c))?$`));
  if (m) return { kind: 'gpu', below: Number(m[2]), then: /^apag/.test(m[1]) ? 'shutdown' : null };
  m = t.match(new RegExp(`^(${AVISA}|${APAGA})\\s+cuando\\s+(?:termine|acabe|finalice|se cierre|se complete|este lista?o?)\\s+(.+)$`));
  if (!m) return null;
  const target = m[2].trim();
  return { kind: /\bdescargas?\b/.test(target) ? 'download' : 'process', target, then: /^apag/.test(m[1]) ? 'shutdown' : null };
}

// Apagado con 60 s de margen: Windows muestra el aviso y "cancela el apagado" (o shutdown /a) lo detiene.
const shutdownSoon = (reason) => new Promise((resolve) => execFile('shutdown', ['/s', '/t', '60', '/c', `Corvy: ${reason}. Escribe "cancela el apagado" para detenerlo.`.slice(0, 500)], { windowsHide: true }, (e) => resolve(!e)));
const cancelShutdown = () => new Promise((resolve) => execFile('shutdown', ['/a'], { windowsHide: true }, (e) => resolve(!e)));

function partials(dirs) {
  const out = [];
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) if (PARTIAL.test(n)) out.push(path.join(d, n));
  }
  return out;
}

// Mejor proceso para el texto pedido: coincide con el nombre del proceso o el título de su ventana.
function pickProcess(target, procs) {
  const words = norm(target).split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
  if (!words.length) return null;
  let best = null;
  for (const p of procs) {
    const name = norm(p.ProcessName);
    const title = norm(p.MainWindowTitle);
    const score = words.reduce((s, w) => s + (name.includes(w) ? 3 : 0) + (title.includes(w) ? 2 : 0), 0);
    if (score && (!best || score > best.score)) best = { ...p, score };
  }
  return best;
}

const listProcs = () => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-Command', 'Get-Process | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress'],
    { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 }, (e, out) => {
      try { const j = JSON.parse(out); resolve(Array.isArray(j) ? j : [j]); } catch { resolve([]); }
    });
});

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function track(label, check, onDone, { off = false } = {}) {
  const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const startedAt = Date.now();
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    let done = false;
    try { done = await check(); } catch {}
    busy = false;
    if (!done || !active.has(id)) return;
    clearInterval(timer);
    active.delete(id);
    const min = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    onDone(label, min);
  }, POLL_MS);
  active.set(id, { id, label, startedAt, timer, off });
  return id;
}

/**
 * Empieza a vigilar. Devuelve el texto de confirmación para el chat; onDone(titulo, cuerpo) se llama al terminar.
 * gpuTemp: async () => °C actual (para kind 'gpu'). Si intent.then === 'shutdown', al terminar apaga con 60 s de margen.
 */
async function start(intent, { downloadDirs = [], onDone, procs = null, gpuTemp = null, shutdown = shutdownSoon } = {}) {
  if (intent.kind === 'cancel') {
    stopShutdownWatches();
    return (await cancelShutdown()) ? 'Apagado cancelado.' : 'No había ningún apagado programado. Ya no vigilo nada para apagar.';
  }
  const off = intent.then === 'shutdown';
  const finish = (title, body) => {
    if (!off) return onDone(title, body);
    shutdown(title);
    onDone(`${title}: apago el PC en 60 s`, `${body}\nEscribe "cancela el apagado" para detenerlo.`);
  };
  const verb = off ? 'Apago el PC' : 'Te aviso';
  if (intent.kind === 'gpu') {
    if (typeof gpuTemp !== 'function' || (await gpuTemp()) == null) return 'No puedo leer la temperatura de la GPU ahora.';
    // Estable = 2 lecturas seguidas bajo el límite (10 s), para no cortar por un bajón momentáneo.
    let ok = 0;
    track(`GPU < ${intent.below} °C`, async () => { const c = await gpuTemp(); ok = c != null && c < intent.below ? ok + 1 : 0; return ok >= 2; },
      (l, min) => finish(`GPU bajo ${intent.below} °C`, `Se enfrió tras ${min} min.`), { off });
    return `${verb} cuando la GPU baje de ${intent.below} °C (ahora ${Math.round(await gpuTemp())} °C).`;
  }
  if (intent.kind === 'download') {
    const files = partials(downloadDirs);
    if (!files.length) return 'No veo ninguna descarga en curso en Descargas.';
    const names = files.map((f) => path.basename(f).replace(PARTIAL, ''));
    track(names.join(', '), () => files.every((f) => !fs.existsSync(f)), (label, min) =>
      finish('Descarga terminada', `${label} (${min} min)`), { off });
    return `${verb} cuando termine${files.length > 1 ? `n las ${files.length} descargas` : ` ${names[0]}`}.`;
  }
  const p = pickProcess(intent.target, procs || await listProcs());
  if (!p) return `No encontré ningún programa abierto que coincida con "${intent.target}".`;
  const label = p.MainWindowTitle ? `${p.ProcessName} (${p.MainWindowTitle.slice(0, 60)})` : p.ProcessName;
  track(label, () => !pidAlive(p.Id), (l, min) => finish(`Terminó ${p.ProcessName}`, `${l} se cerró tras ${min} min.`), { off });
  return `${verb} cuando se cierre ${label}.`;
}

function stopShutdownWatches() {
  for (const [id, w] of active) if (w.off) { clearInterval(w.timer); active.delete(id); }
}

const list = () => [...active.values()].map(({ id, label, startedAt }) => ({ id, label, startedAt }));
function stopAll() { for (const w of active.values()) clearInterval(w.timer); active.clear(); }

module.exports = { matchIntent, start, list, stopAll, pickProcess, partials };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  assert.deepStrictEqual(matchIntent('Avísame cuando termine la descarga'), { kind: 'download', target: 'la descarga', then: null });
  assert.deepStrictEqual(matchIntent('avisame cuando se cierre blender.'), { kind: 'process', target: 'blender', then: null });
  assert.deepStrictEqual(matchIntent('Apaga el PC cuando termine la descarga'), { kind: 'download', target: 'la descarga', then: 'shutdown' });
  assert.deepStrictEqual(matchIntent('apaga cuando la GPU baje de 60 grados'), { kind: 'gpu', below: 60, then: 'shutdown' });
  assert.deepStrictEqual(matchIntent('avísame cuando la gráfica baje de 55'), { kind: 'gpu', below: 55, then: null });
  assert.deepStrictEqual(matchIntent('Cancela el apagado'), { kind: 'cancel' });
  assert.strictEqual(matchIntent('qué hora es'), null);
  const procs = [{ Id: 1, ProcessName: 'blender', MainWindowTitle: 'Render - escena.blend' }, { Id: 2, ProcessName: 'chrome', MainWindowTitle: 'YouTube' }];
  assert.strictEqual(pickProcess('el render', procs).Id, 1);
  assert.strictEqual(pickProcess('chrome', procs).Id, 2);
  assert.strictEqual(pickProcess('el programa', procs), null);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-watch-'));
  fs.writeFileSync(path.join(tmp, 'video.mp4.crdownload'), 'x');
  fs.writeFileSync(path.join(tmp, 'listo.pdf'), 'x');
  assert.deepStrictEqual(partials([tmp]).map((f) => path.basename(f)), ['video.mp4.crdownload']);
  fs.rmSync(tmp, { recursive: true, force: true });
  // GPU que se enfría + apagado simulado (no apaga nada de verdad).
  POLL_MS = 50;
  const temps = [70, 58, 72, 59, 57];
  let off = 0;
  start({ kind: 'gpu', below: 60, then: 'shutdown' }, { gpuTemp: async () => temps.shift() ?? 50, shutdown: () => { off++; }, onDone: (title) => {
    assert.strictEqual(off, 1, 'apaga una sola vez');
    assert.ok(/apago el PC en 60 s/.test(title));
    assert.strictEqual(list().length, 0);
    console.log('OK watch.js');
  } }).then((msg) => assert.ok(msg.startsWith('Apago el PC cuando la GPU baje de 60')));
}
