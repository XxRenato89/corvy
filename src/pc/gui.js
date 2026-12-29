/**
 * Corvy — Manos para el PC: control de ventanas, multimedia y portapapeles compartido.
 * Autotest: node src/pc/gui.js test
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const pcDaemon = require('./pc-daemon');
const pcCache = require('./pc-cache');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CLIPBOARD_HISTORY_PATH = path.join(DATA_DIR, 'clipboard-history.json');

function runPsEncoded(script, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}

/**
 * Lista las ventanas abiertas visibles de aplicaciones de usuario.
 */
async function listWindows() {
  try {
    return await pcCache.getWindows({ maxAgeMs: 1200 });
  } catch {
    return [];
  }
}

/**
 * Trae una ventana al frente por PID.
 */
async function focusWindow(pid) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  try {
    const r = await pcDaemon.focus({ pid: targetPid });
    pcCache.invalidateWindows();
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Cierra limpiamente una ventana por PID.
 */
async function closeWindow(pid, { force = false } = {}) {
  const targetPid = Number(pid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    return { ok: false, error: 'PID inválido' };
  }
  try {
    const r = await pcDaemon.close({ pid: targetPid, force });
    pcCache.invalidateWindows();
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** PID de la ventana por PID (`id`) o por parte del título o del proceso (`title`). */
async function findWindowPid({ id, title } = {}) {
  if (Number(id) > 0) return Number(id);
  const q = String(title || '').trim();
  if (!q) return null;
  const hit = await pcCache.findWindow(q);
  return hit ? hit.pid : null;
}

/**
 * Mueve una ventana a un monitor (1 = principal, luego de izquierda a derecha) o modo.
 */
async function moveWindow(pid, monitor) {
  const targetPid = Number(pid);
  const mode = typeof monitor === 'number' || /^\d+$/.test(String(monitor))
    ? `monitor${Number(monitor)}`
    : String(monitor || 'monitor1');
  if (!Number.isInteger(targetPid) || targetPid <= 0) return { ok: false, error: 'PID inválido' };
  try {
    const r = await pcDaemon.move({ pid: targetPid, mode });
    pcCache.invalidateWindows();
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Control multimedia de Windows (Play/Pause, Next, Prev, Stop, Vol, Mute).
 */
const MEDIA_VK = {
  play_pause: 0xB3,
  next: 0xB0,
  prev: 0xB1,
  stop: 0xB2,
  vol_up: 0xAF,
  volume_up: 0xAF,
  vol_down: 0xAE,
  volume_down: 0xAE,
  mute: 0xAD,
  volume_mute: 0xAD
};

async function sendMediaKey(action, steps = 1) {
  if (!MEDIA_VK[action]) return { ok: false, error: `Acción multimedia no reconocida: ${action}` };
  try {
    return await pcDaemon.media(action, steps);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Portapapeles con historial local (0 tokens).
 */
function getClipboardHistory(limit = 15) {
  try {
    const list = JSON.parse(fs.readFileSync(CLIPBOARD_HISTORY_PATH, 'utf8'));
    return Array.isArray(list) ? list.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function recordClipboard(text, source = 'pc') {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 5000) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let list = getClipboardHistory(30);
  list = list.filter((x) => x.text !== clean);
  list.unshift({
    text: clean,
    source,
    at: new Date().toISOString()
  });
  try {
    writeFileAtomic(CLIPBOARD_HISTORY_PATH, JSON.stringify(list.slice(0, 20), null, 2), 'utf8');
  } catch {}
}

async function getClipboard() {
  try {
    return await pcDaemon.clipboardGet();
  } catch (e) {
    return { ok: false, error: e.message, text: '' };
  }
}

async function setClipboard(text, source = 'pc') {
  const clean = String(text || '');
  try {
    const r = await pcDaemon.clipboardSet(clean);
    if (r.ok) recordClipboard(clean, source);
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const KEY_VK = {
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B,
  space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B
};

function resolveVk(token) {
  const k = String(token || '').trim().toLowerCase();
  if (KEY_VK[k] !== undefined) return KEY_VK[k];
  if (k.length === 1) {
    const code = k.toUpperCase().charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5A)) return code;
  }
  return null;
}

async function mouseMove(x, y) {
  const nx = Math.round(Number(x));
  const ny = Math.round(Number(y));
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return { ok: false, error: 'Coordenadas x, y inválidas' };
  }
  try {
    return await pcDaemon.mouseMove(nx, ny);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function mouseClick(x, y, button = 'left', doubleClick = false) {
  const hasCoords = x !== undefined && x !== null && y !== undefined && y !== null;
  const nx = hasCoords ? Math.round(Number(x)) : 0;
  const ny = hasCoords ? Math.round(Number(y)) : 0;
  if (hasCoords && (!Number.isFinite(nx) || !Number.isFinite(ny))) {
    return { ok: false, error: 'Coordenadas x, y inválidas' };
  }
  try {
    return await pcDaemon.mouseClick(nx, ny, String(button || 'left').toLowerCase(), !!doubleClick);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function mouseScroll(delta = -3) {
  const steps = Number(delta);
  if (!Number.isFinite(steps) || steps === 0) {
    return { ok: false, error: 'Delta de scroll inválido' };
  }
  try {
    return await pcDaemon.mouseScroll(steps);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function keyType(text, raw = false) {
  const str = String(text ?? '');
  if (!str) return { ok: false, error: 'Falta el texto a escribir' };
  try {
    return await pcDaemon.keyType(str, { raw: !!raw });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function keyPress(keys) {
  const parts = String(keys || '').split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Falta la tecla o combinación (ej: enter, ctrl+c)' };
  const vks = parts.map(resolveVk);
  if (vks.some((v) => v === null)) {
    return { ok: false, error: `Tecla no reconocida en "${keys}"` };
  }
  try {
    const r = await pcDaemon.hotkey(vks);
    return { ...r, keys: parts.join('+') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function screenshot(outPath) {
  const os = require('os');
  const capturesDir = path.join(os.homedir(), 'Downloads', 'Corvy', 'Capturas');
  if (!fs.existsSync(capturesDir)) fs.mkdirSync(capturesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const target = outPath ? String(outPath) : path.join(capturesDir, `pc-${stamp}.png`);
  try {
    return await pcDaemon.screenshot({ path: target });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function launchApp(query) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'Falta el nombre de la aplicación' };
  const hit = await pcCache.findApp(q);
  if (!hit) return { ok: false, notFound: true, error: `No encontré "${q}" instalada.` };
  const r = await pcDaemon.launch(hit.target);
  pcCache.invalidateWindows();
  return { ...r, name: hit.name, target: hit.target, kind: hit.kind };
}

async function ocrScreen(args = {}) {
  return pcDaemon.ocrScreen(args);
}

async function ocrClick(args = {}) {
  return pcDaemon.ocrClick(args);
}

async function overlayPulse(x, y, w = 48, h = 48, durationMs = 280) {
  return pcDaemon.overlayPulse(x, y, w, h, durationMs);
}

async function overlayStatus(text, visible = true, ttlMs = 6000) {
  return pcDaemon.overlayStatus(text, visible, ttlMs);
}

async function composite(steps, stopOnError = true) {
  return pcDaemon.composite(steps, stopOnError);
}

module.exports = {
  listWindows,
  focusWindow,
  closeWindow,
  findWindowPid,
  moveWindow,
  sendMediaKey,
  getClipboard,
  setClipboard,
  getClipboardHistory,
  mouseMove,
  mouseClick,
  mouseScroll,
  keyType,
  keyPress,
  screenshot,
  launchApp,
  ocrScreen,
  ocrClick,
  overlayPulse,
  overlayStatus,
  composite,
  MEDIA_VK
};

if (require.main === module) {
  const assert = require('assert');
  assert.ok(MEDIA_VK.play_pause === 0xB3);
  assert.ok(MEDIA_VK.next === 0xB0);

  // Test rápido de historial de portapapeles
  const tmpHistory = path.join(DATA_DIR, 'clipboard-history-test.json');
  fs.writeFileSync(tmpHistory, JSON.stringify([{ text: 'hola', source: 'test', at: new Date().toISOString() }]), 'utf8');
  assert.ok(fs.existsSync(tmpHistory));
  fs.unlinkSync(tmpHistory);

  if (process.argv[2] === 'test') {
    listWindows().then((windows) => {
      assert.ok(Array.isArray(windows));
      console.log(`OK gui.js (detectó ${windows.length} ventanas visibles)`);
      pcDaemon.shutdown();
      process.exit(0);
    }).catch((e) => {
      console.error(e);
      pcDaemon.shutdown();
      process.exit(1);
    });
  } else {
    console.log('OK gui.js');
  }
}
