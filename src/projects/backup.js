/**
 * Corvy — Respaldo de Proyectos y de los datos de Corvy (chats, memoria, misiones) a otro disco, con robocopy, incremental.
 * Nunca borra en el destino: si algo se elimina por error en el SSD, sigue en el respaldo.
 * Omite carpetas que se regeneran (node_modules, venv, builds).
 *   node src/backup.js            respalda ahora
 * Autotest: node src/backup.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const STATE_PATH = path.join(__dirname, '..', '..', 'data', 'backup-state.json');
const PROYECTOS = require('../paths').projectsDir();
const DEFAULT_DEST = require('../paths').backupDir();
const SKIP_DIRS = ['node_modules', '.venv', 'venv', '__pycache__', '.next', '.expo', '.gradle', '.cache', 'markitdown-venv', 'doccache'];

// Los datos de Corvy van al lado de los proyectos. Fuera: lo que se regenera solo y la copia de «deshaz».
const DATA_SRC = path.join(__dirname, '..', '..', 'data');
const DATA_SKIP = ['bin', 'doccache', 'undo', 'emulator-logs', 'serve-logs', 'mini-staging'];
const dataDest = (dest) => path.join(/^proyectos$/i.test(path.basename(dest)) ? path.dirname(dest) : dest, 'Datos de Corvy');

const loadState = () => { try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { return {}; } };
const saveState = (s) => writeFileAtomic(STATE_PATH, JSON.stringify(s, null, 2), 'utf8');

// /E sin /PURGE ni /MIR: copia lo nuevo y lo cambiado, nunca borra. /XJ evita bucles de enlaces.
const robocopyArgs = (src, dst, skip = []) => [src, dst, '/E', '/XJ', '/R:1', '/W:1', '/MT:8', '/NP', '/NFL', '/NDL', '/XD', ...SKIP_DIRS, ...skip, '/XF', '*.tmp', '~$*'];

const run = (src, dst, skip) => new Promise((resolve) => {
  execFile('robocopy', robocopyArgs(src, dst, skip), { windowsHide: true, timeout: 3 * 3600000, maxBuffer: 32 * 1024 * 1024 }, (e, out) => {
    // robocopy: 0-7 = bien (con o sin copias), 8+ = fallos.
    const code = e ? (typeof e.code === 'number' ? e.code : 16) : 0;
    const copied = Number((String(out).match(/Files\s*:\s*\d+\s+(\d+)/) || [])[1] || 0);
    resolve({ ok: code < 8, code, copied });
  });
});

let running = false;
async function backup({ source = PROYECTOS, dest = DEFAULT_DEST, dataSource = DATA_SRC } = {}) {
  if (running) return { ok: false, message: 'Ya hay un respaldo en curso.' };
  running = true;
  const t0 = Date.now();
  try {
    if (!fs.existsSync(path.parse(dest).root)) throw new Error(`No encuentro el disco ${path.parse(dest).root}`);
    fs.mkdirSync(dest, { recursive: true });
    const r = await run(source, dest);
    const d = dataSource && fs.existsSync(dataSource) ? await run(dataSource, dataDest(dest), DATA_SKIP) : { ok: true, copied: 0, code: 0 };
    if (!d.ok) Object.assign(r, { ok: false, code: d.code });
    else r.copied += d.copied;
    const state = { ...loadState(), lastRun: new Date().toISOString(), lastCode: r.code, dest };
    if (r.ok) state.lastOk = state.lastRun;
    saveState(state);
    const min = Math.max(1, Math.round((Date.now() - t0) / 60000));
    return r.ok
      ? { ok: true, copied: r.copied, message: `Respaldo listo en ${min} min: ${r.copied} archivo(s) nuevo(s) o cambiado(s).` }
      : { ok: false, message: `El respaldo terminó con errores (robocopy ${r.code}).` };
  } catch (e) {
    saveState({ ...loadState(), lastRun: new Date().toISOString(), lastError: e.message });
    return { ok: false, message: `No pude respaldar: ${e.message}` };
  } finally {
    running = false;
  }
}

const daysSinceOk = (now = Date.now()) => { const s = loadState(); return s.lastOk ? Math.floor((now - Date.parse(s.lastOk)) / 86400000) : null; };

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!.]/g, '').trim();
function matchIntent(text) {
  const t = norm(text);
  if (/^(respalda|haz un respaldo de|respaldar|backup de|haz backup de)( mis| los)? proyectos( ahora)?$/.test(t)) return { type: 'run' };
  if (/^(cuando fue el ultimo respaldo|estado del respaldo|como va el respaldo)$/.test(t)) return { type: 'status' };
  return null;
}

module.exports = { backup, loadState, daysSinceOk, matchIntent, robocopyArgs, DEFAULT_DEST };

if (require.main === module) {
  if (process.argv[2] === 'test') {
    const assert = require('assert');
    const a = robocopyArgs('C:\\a', 'D:\\b');
    assert.ok(!a.includes('/MIR') && !a.includes('/PURGE'), 'jamás borra en el destino');
    assert.ok(a.includes('node_modules'));
    assert.deepStrictEqual(matchIntent('Respalda mis proyectos'), { type: 'run' });
    assert.deepStrictEqual(matchIntent('¿Cuándo fue el último respaldo?'), { type: 'status' });
    // Respaldo real de una carpeta temporal a otra.
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-bk-src-'));
    const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-bk-dst-'));
    fs.mkdirSync(path.join(src, 'app', 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(src, 'app', 'index.js'), 'x');
    fs.writeFileSync(path.join(src, 'app', 'node_modules', 'big.js'), 'x');
    run(src, dst).then((r) => {
      assert.ok(r.ok);
      assert.ok(fs.existsSync(path.join(dst, 'app', 'index.js')));
      assert.ok(!fs.existsSync(path.join(dst, 'app', 'node_modules')), 'node_modules no se copia');
      fs.rmSync(src, { recursive: true, force: true });
      fs.rmSync(dst, { recursive: true, force: true });
      console.log('OK backup.js');
    });
  } else {
    backup().then((r) => console.log(r.message));
  }
}
