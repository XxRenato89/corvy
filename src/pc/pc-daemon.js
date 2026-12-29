/**
 * Corvy — Cliente y gestor del daemon residente en Windows (binario nativo Rust `corvy-daemon.exe`).
 * Mantiene comunicación persistente por stdin/stdout (y TCP local 127.0.0.1:4328 para CLIs externos).
 *
 * Autotest: node src/pc/pc-daemon.js test
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUST_DIR = path.join(ROOT, 'rust-daemon');
const RUST_TARGET_EXE = path.join(RUST_DIR, 'target', 'release', 'corvy-daemon.exe');
const BIN_DIR = path.join(ROOT, 'data', 'bin');
const EXE_PATH = path.join(BIN_DIR, 'corvy-daemon.exe');
const LEGACY_EXE_PATH = path.join(BIN_DIR, 'corvy-pc-daemon.exe');
const DAEMON_PORT = Number(process.env.CORVY_PC_DAEMON_PORT || 4328);

let child = null;
let rl = null;
let reqSeq = 0;
let startingPromise = null;
const pending = new Map();

function findCargoExe() {
  const candidates = [
    'cargo',
    path.join(os.homedir(), '.cargo', 'bin', 'cargo.exe')
  ];
  try {
    const pf = process.env.ProgramFiles || '';
    for (const entry of fs.readdirSync(pf)) {
      if (/^Rust/i.test(entry)) {
        candidates.push(path.join(pf, entry, 'bin', 'cargo.exe'));
      }
    }
  } catch {}
  for (const c of candidates) {
    if (c === 'cargo') {
      try {
        execFileSync('where.exe', ['cargo'], { stdio: 'ignore', windowsHide: true });
        return 'cargo';
      } catch {
        continue;
      }
    }
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function newestRustMtimeMs() {
  let max = 0;
  const srcDir = path.join(RUST_DIR, 'src');
  let sources = [];
  try { sources = fs.readdirSync(srcDir).filter((f) => f.endsWith('.rs')).map((f) => path.join(srcDir, f)); } catch {}
  for (const p of [path.join(RUST_DIR, 'Cargo.toml'), ...sources]) {
    try {
      const m = fs.statSync(p).mtimeMs;
      if (m > max) max = m;
    } catch {}
  }
  return max;
}

function needsBuild() {
  if (!fs.existsSync(EXE_PATH)) return true;
  try {
    return newestRustMtimeMs() > fs.statSync(EXE_PATH).mtimeMs;
  } catch {
    return false;
  }
}

function resolveExecutable({ force = false } = {}) {
  if (!force && fs.existsSync(EXE_PATH) && !needsBuild()) return EXE_PATH;
  const cargo = findCargoExe();
  if (cargo && fs.existsSync(path.join(RUST_DIR, 'Cargo.toml'))) {
    const binDir = path.dirname(cargo);
    const env = cargo === 'cargo'
      ? process.env
      : { ...process.env, PATH: `${binDir};${process.env.PATH || ''}` };
    execFileSync(cargo, ['build', '--release'], {
      cwd: RUST_DIR,
      env,
      windowsHide: true,
      timeout: 300000
    });
    fs.mkdirSync(BIN_DIR, { recursive: true });
    fs.copyFileSync(RUST_TARGET_EXE, EXE_PATH);
    return EXE_PATH;
  }
  if (fs.existsSync(EXE_PATH)) return EXE_PATH;
  if (fs.existsSync(LEGACY_EXE_PATH)) return LEGACY_EXE_PATH;
  throw new Error('No se encontró corvy-daemon.exe ni cargo para compilarlo.');
}

function ensureBuilt(opts = {}) {
  return resolveExecutable(opts);
}

function rejectAllPending(err) {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(err);
  }
  pending.clear();
}

function startResident({ port = DAEMON_PORT } = {}) {
  if (child && !child.killed) return Promise.resolve(child);
  if (startingPromise) return startingPromise;

  startingPromise = new Promise((resolve, reject) => {
    try {
      const exe = resolveExecutable();
      const args = ['--stdio'];
      if (port > 0) args.push('--port', String(port));
      const proc = spawn(exe, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      child = proc;

      rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => {
        if (!line) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        entry.resolve(msg);
      });

      proc.on('error', (err) => {
        if (child === proc) child = null;
        rejectAllPending(err);
      });

      proc.on('exit', (code) => {
        if (child === proc) child = null;
        startingPromise = null;
        try { rl?.close(); } catch {}
        rl = null;
        rejectAllPending(new Error(`Daemon PC finalizó (código ${code})`));
      });

      resolve(proc);
    } catch (e) {
      reject(e);
    }
  });
  // El executor corre sincrónico: un finally adentro limpiaba antes de asignar y startingPromise
  // quedaba apuntando para siempre al primer proceso, así que si el daemon moría nunca se relanzaba.
  const starting = startingPromise;
  starting.finally(() => { if (startingPromise === starting) startingPromise = null; }).catch(() => {});
  return starting;
}

function callResident(cmd, args = {}, { timeoutMs = 10000 } = {}) {
  return startResident().then((proc) => new Promise((resolve, reject) => {
    const id = `r${++reqSeq}`;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout en daemon PC (${cmd})`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      proc.stdin.write(JSON.stringify({ id, cmd, args }) + '\n', 'utf8');
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(e);
    }
  }));
}

function callTcp(cmd, args = {}, { port = DAEMON_PORT, timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const id = `t${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let buf = '';
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => done(new Error(`Timeout TCP daemon PC (${cmd})`)), timeoutMs);
    sock.setTimeout(Math.min(1500, timeoutMs));
    sock.on('error', (err) => done(err));
    sock.on('timeout', () => done(new Error('Socket timeout')));
    sock.on('connect', () => {
      sock.write(JSON.stringify({ id, cmd, args }) + '\n', 'utf8');
    });
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const idx = buf.indexOf('\n');
      if (idx === -1) return;
      const line = buf.slice(0, idx).trim();
      try {
        done(null, JSON.parse(line));
      } catch (e) {
        done(e);
      }
    });
  });
}

async function call(cmd, args = {}, opts = {}) {
  if (child && !child.killed) {
    return callResident(cmd, args, opts);
  }
  if (!opts.forceResident && DAEMON_PORT > 0) {
    try {
      return await callTcp(cmd, args, { port: DAEMON_PORT, timeoutMs: opts.timeoutMs || 5000 });
    } catch {}
  }
  return callResident(cmd, args, { ...opts, port: 0 });
}

function shutdown() {
  if (child && !child.killed) {
    try { child.stdin.end(); } catch {}
    try { child.kill(); } catch {}
  }
  child = null;
}

if (typeof process !== 'undefined' && process.on) {
  process.on('exit', shutdown);
}

module.exports = {
  EXE_PATH,
  DAEMON_PORT,
  ensureBuilt,
  startResident,
  call,
  shutdown,
  ping: () => call('ping'),
  windows: async () => (await call('windows')).windows || [],
  processes: async () => (await call('processes')).processes || [],
  topProcesses: async (limit = 8) => (await call('top_processes', { limit })).processes || [],
  focus: (args) => call('focus', args),
  close: (args) => call('close', args),
  move: (args) => call('move', args),
  media: (key, steps = 1) => call('media', { key, steps }),
  clipboardGet: () => call('clipboard_get'),
  clipboardSet: (text) => call('clipboard_set', { text }),
  monitorsStatus: (flagPath) => call('monitors_status', { flagPath }),
  monitorsSet: (id, on, flagPath) => call('monitors_set', { id, on, flagPath }, { timeoutMs: 20000 }),
  powerIdle: () => call('power_idle'),
  powerScreenOff: () => call('power_screen_off'),
  powerLock: () => call('power_lock'),
  powerActiveGuid: () => call('power_active_guid'),
  powerSetPlan: (guid) => call('power_set_plan', { guid }),
  mouseMove: (x, y) => call('mouse_move', { x, y }),
  mouseClick: (x, y, button = 'left', double = false, overlay = true, mods = []) => call('mouse_click', { x, y, button, double, overlay, mods }),
  mouseDrag: (x1, y1, x2, y2, overlay = true) => call('mouse_drag', { x1, y1, x2, y2, overlay }),
  mousePath: (args) => call('mouse_path', args, { timeoutMs: 15000 }),
  mouseScroll: (delta = -3, mods = []) => call('mouse_scroll', { delta, mods }),
  keyType: (text, opts = {}) => call('key_type', { text, ...opts }),
  hotkey: (vks) => call('hotkey', { vks }),
  overlayPulse: (x, y, w = 48, h = 48, durationMs = 280) => call('overlay_pulse', { x, y, w, h, durationMs }),
  overlayStatus: (text, visible = true, ttlMs = 6000) => call('overlay_status', { text, visible, ttlMs }),
  overlayOrb: (state) => call('overlay_orb', { state }),
  volume: (args = {}) => call('volume', args),
  brightness: (args = {}) => call('brightness', args),
  snapshotUi: (args = {}) => call('snapshot_ui', args, { timeoutMs: 12000 }),
  uiaAct: (args = {}) => call('uia_act', args, { timeoutMs: 15000 }),
  screenshot: (args = {}) => call('screenshot', args, { timeoutMs: 12000 }),
  launch: (target, args = '') => call('launch', { target, args }),
  ocrScreen: (args = {}) => call('ocr_screen', args, { timeoutMs: 15000 }),
  ocrClick: (args = {}) => call('ocr_click', args, { timeoutMs: 15000 }),
  composite: (steps, stopOnError = true) => call('composite', { steps, stopOnError }, { timeoutMs: 20000 })
};

if (require.main === module) {
  const arg = process.argv[2] || 'test';
  if (arg === 'build') {
    const out = ensureBuilt({ force: true });
    console.log(`Compilado: ${out}`);
    process.exit(0);
  }
  if (arg === 'test') {
    (async () => {
      const assert = require('assert');
      ensureBuilt();
      const t0 = Date.now();
      const p = await call('ping', {}, { forceResident: true });
      assert.strictEqual(p.ok, true);
      const t1 = Date.now();
      const wins = await module.exports.windows();
      const t2 = Date.now();
      assert.ok(Array.isArray(wins));
      const ocr = await module.exports.ocrScreen({ monitor: 1 });
      const t3 = Date.now();
      assert.strictEqual(ocr.ok, true);
      assert.ok(Array.isArray(ocr.lines));
      console.log(`OK pc-daemon.js [${p.backend || 'cs'}] (ping=${t1 - t0}ms, windows=${t2 - t1}ms [${wins.length} ventanas], ocr=${t3 - t2}ms [${ocr.lines.length} líneas])`);
      shutdown();
      process.exit(0);
    })().catch((e) => {
      console.error(e);
      shutdown();
      process.exit(1);
    });
  }
}
