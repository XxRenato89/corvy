#!/usr/bin/env node
/**
 * Corvy — Controlador nativo de escritorio Windows (equivalente a browser-ctl.js para apps de PC, 0 tokens).
 *
 *   node src/pc/pc-ctl.js windows
 *   node src/pc/pc-ctl.js focus <pid|nombre>
 *   node src/pc/pc-ctl.js move <pid|nombre> <monitor1|monitor2|left|right|max|min|center|x,y,w,h>
 *   node src/pc/pc-ctl.js snapshot [pid|nombre]          (UI Automation: botones/inputs con refs u1, u2…)
 *   node src/pc/pc-ctl.js click <uN|x,y> [--right|--double]
 *   node src/pc/pc-ctl.js drag <x1,y1> <x2,y2>
 *   node src/pc/pc-ctl.js type "<texto>" [--enter]
 *   node src/pc/pc-ctl.js hotkey <ctrl+s|alt+tab|win+d|...>
 *   node src/pc/pc-ctl.js scroll <up|down> [pasos]
 *   node src/pc/pc-ctl.js selftest
 */
const fs = require('fs');
const path = require('path');
const pcDaemon = require('./pc-daemon');
const pcCache = require('./pc-cache');

const ROOT = path.join(__dirname, '..', '..');
const REFS_FILE = path.join(ROOT, 'data', 'pc-ui-refs.json');

function resolveMiniTarget(argv = []) {
  let forceMini = !!process.env.MINI_CORVY_URL;
  let miniUrl = (process.env.MINI_CORVY_URL || 'http://127.0.0.1:4329').replace(/\/+$/, '');
  let miniToken = process.env.MINI_CORVY_TOKEN || '';
  const rest = [];
  for (const a of argv) {
    if (a === '--mini' || a === '--remote') { forceMini = true; continue; }
    if (a.startsWith('--remote=')) { forceMini = true; miniUrl = a.slice(9).trim().replace(/\/+$/, ''); continue; }
    if (a.startsWith('--mini=')) { forceMini = true; miniUrl = a.slice(7).trim().replace(/\/+$/, ''); continue; }
    if (a.startsWith('--token=')) { miniToken = a.slice(8).trim(); continue; }
    rest.push(a);
  }
  if (!miniToken) {
    for (const p of [
      path.join(ROOT, 'data', 'mini-remote.json'),
      path.join(ROOT, 'mini-corvy', 'remote-auth.json'),
    ]) {
      try {
        const d = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (d.remoteToken) { miniToken = String(d.remoteToken); break; }
      } catch {}
    }
  }
  return { forceMini, miniUrl, miniToken, rest };
}

function runPs(script, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
    const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout, windowsHide: true, maxBuffer: 6 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'PowerShell error').trim()));
        resolve((stdout || '').trim());
      }
    );
  });
}

const psQuote = (s) => `'${String(s || '').replace(/'/g, "''")}'`;

function parseCoords(raw) {
  const m = String(raw || '').trim().match(/^(-?\d+)\s*[,x]\s*(-?\d+)$/i);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

const VK_MAP = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B, meta: 0x5B,
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20,
  backspace: 0x08, delete: 0x2E, del: 0x2E, home: 0x24, end: 0x23,
  pgup: 0x21, pgdn: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B
};

function parseHotkey(combo) {
  const parts = String(combo || '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Atajo vacío. Ej: ctrl+s, alt+tab, win+d');
  return parts.map((p) => {
    if (VK_MAP[p]) return VK_MAP[p];
    if (/^[a-z0-9]$/.test(p)) return p.toUpperCase().charCodeAt(0);
    throw new Error(`Tecla desconocida en atajo: "${p}"`);
  });
}

async function listWindows() {
  return pcCache.getWindows({ maxAgeMs: 1200 });
}

async function resolveTargetWindow(target) {
  if (!target) return null;
  const hit = await pcCache.findWindow(target);
  if (hit) return hit;
  if (/^\d+$/.test(String(target))) return { pid: Number(target), hwnd: 0 };
  throw new Error(`No encontré una ventana abierta que coincida con "${target}".`);
}

async function focusWindow(target) {
  const win = await resolveTargetWindow(target);
  const r = await pcDaemon.focus({ pid: win.pid, hwnd: win.hwnd });
  pcCache.invalidateWindows();
  if (!r.ok) throw new Error(r.error || `No pude enfocar la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd };
}

async function closeWindow(target, { force = false } = {}) {
  const win = await resolveTargetWindow(target);
  const r = await pcDaemon.close({ pid: win.pid, hwnd: win.hwnd, force });
  pcCache.invalidateWindows();
  if (!r.ok) throw new Error(r.error || `No pude cerrar la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd };
}

async function launchApp(target) {
  const hit = await pcCache.findApp(target);
  if (!hit) throw new Error(`No encontré "${target}" instalada.`);
  const r = await pcDaemon.launch(hit.target);
  pcCache.invalidateWindows();
  if (!r.ok) throw new Error(r.error || `No pude abrir ${hit.name}`);
  return { ok: true, name: hit.name, target: hit.target, pid: r.pid || 0 };
}

async function moveWindow(target, mode) {
  const win = await resolveTargetWindow(target);
  const m = String(mode || 'monitor1').trim().toLowerCase();
  const r = await pcDaemon.move({ pid: win.pid, hwnd: win.hwnd, mode: m });
  pcCache.invalidateWindows();
  if (!r.ok) throw new Error(r.error || `No pude mover la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd, mode: m };
}

/**
 * Snapshot de controles accesibles (UI Automation) de la ventana activa o del PID indicado.
 * Guarda refs u1, u2... en data/pc-ui-refs.json para hacer clic sin adivinar coordenadas.
 */
async function snapshotUi(target) {
  const win = target ? await resolveTargetWindow(target) : null;
  const data = await pcDaemon.snapshotUi(win ? { pid: win.pid, hwnd: win.hwnd } : {});
  if (!data.ok) throw new Error(data.error || 'Sin ventana accesible');
  const items = Array.isArray(data.items) ? data.items : [];
  fs.mkdirSync(path.dirname(REFS_FILE), { recursive: true });
  fs.writeFileSync(REFS_FILE, JSON.stringify({ window: data.window, at: new Date().toISOString(), items }, null, 2));
  return { window: data.window, items };
}

async function clickAt(target, { right = false, doubleClick = false } = {}) {
  let coords = parseCoords(target);
  let label = '';
  if (!coords && /^u\d+$/i.test(String(target || ''))) {
    const saved = JSON.parse(fs.readFileSync(REFS_FILE, 'utf8'));
    const hit = (saved.items || []).find((i) => i.ref.toLowerCase() === String(target).toLowerCase());
    if (!hit) throw new Error(`Ref ${target} no encontrada. Ejecuta primero: pc-ctl.js snapshot`);
    coords = { x: hit.x, y: hit.y };
    label = `${hit.type} "${hit.name}"`;
  }
  if (!coords) throw new Error('Indica una ref (u1) o coordenadas x,y');

  const r = await pcDaemon.mouseClick(coords.x, coords.y, right ? 'right' : 'left', !!doubleClick);
  if (!r.ok) throw new Error(r.error || 'No pude hacer clic');
  return { ok: true, x: coords.x, y: coords.y, label, right, doubleClick };
}

async function dragFromTo(fromStr, toStr) {
  const a = parseCoords(fromStr);
  const b = parseCoords(toStr);
  if (!a || !b) throw new Error('Uso: drag x1,y1 x2,y2');
  const r = await pcDaemon.mouseDrag(a.x, a.y, b.x, b.y);
  if (!r.ok) throw new Error(r.error || 'No pude arrastrar');
  return { ok: true, from: a, to: b };
}

async function typeText(text, { pressEnter = false } = {}) {
  const r = await pcDaemon.keyType(String(text ?? ''), { enter: !!pressEnter });
  if (!r.ok) throw new Error(r.error || 'No pude escribir texto');
  return { ok: true, chars: String(text || '').length, pressEnter };
}

async function sendHotkey(combo) {
  const vks = parseHotkey(combo);
  const r = await pcDaemon.hotkey(vks);
  if (!r.ok) throw new Error(r.error || 'No pude enviar atajo');
  return { ok: true, combo };
}

async function scrollWheel(dir = 'down', steps = 4) {
  const n = Math.max(1, Math.min(30, Number(steps) || 4));
  const delta = String(dir).toLowerCase() === 'up' ? n : -n;
  const r = await pcDaemon.mouseScroll(delta);
  if (!r.ok) throw new Error(r.error || 'No pude hacer scroll');
  return { ok: true, dir, steps: n };
}

async function ocrScreen({ query = '', target = '' } = {}) {
  const args = {};
  if (query) args.query = query;
  if (target) args.target = target;
  const r = await pcDaemon.ocrScreen(args);
  if (!r.ok) throw new Error(r.error || 'Error en OCR de pantalla');
  return r;
}

async function ocrClick(query, { target = '', right = false, doubleClick = false } = {}) {
  if (!query) throw new Error('Indica el texto a buscar con OCR');
  const r = await pcDaemon.ocrClick({ query, target, button: right ? 'right' : 'left', double: !!doubleClick });
  if (!r.ok) throw new Error(r.error || `No encontré "${query}" en pantalla`);
  return r;
}

function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(parseCoords('120,340'), { x: 120, y: 340 });
  assert.deepStrictEqual(parseCoords('-50x200'), { x: -50, y: 200 });
  assert.strictEqual(parseCoords('u12'), null);
  assert.deepStrictEqual(parseHotkey('ctrl+s'), [0x11, 83]);
  assert.deepStrictEqual(parseHotkey('alt+f4'), [0x12, 0x73]);
  assert.deepStrictEqual(parseHotkey('win+d'), [0x5B, 68]);
  console.log('OK pc-ctl.js');
}

module.exports = {
  parseCoords,
  parseHotkey,
  listWindows,
  focusWindow,
  closeWindow,
  launchApp,
  moveWindow,
  snapshotUi,
  clickAt,
  dragFromTo,
  typeText,
  sendHotkey,
  scrollWheel,
  ocrScreen,
  ocrClick
};

async function callMiniServer(action, params = {}, miniCfg = {}) {
  const baseUrl = (miniCfg.miniUrl || 'http://127.0.0.1:4329').replace(/\/+$/, '');
  const token = miniCfg.miniToken || '';
  if (!token) throw new Error('Falta MINI_CORVY_TOKEN (--token=...) para conectar con Mini-Corvy.');
  const r = await fetch(`${baseUrl}/api/pc/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-mini-token': token, 'x-corvy-token': token },
    body: JSON.stringify({ action, params }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  if (!r.ok || d.ok === false) throw new Error(d.message || d.error || `HTTP ${r.status}`);
  return action === 'windows' && d.data?.windows ? d.data.windows : d.data;
}

async function callServer(action, params = {}, miniCfg = {}) {
  if (miniCfg.forceMini) {
    return callMiniServer(action, params, miniCfg);
  }
  try {
    const r = await fetch('http://127.0.0.1:4322/api/pc/ctl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, params }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d?.ok ? d.data : null;
  } catch {
    if (miniCfg.miniToken) {
      return callMiniServer(action, params, miniCfg).catch(() => null);
    }
    return null;
  }
}

if (require.main === module) {
  const miniCfg = resolveMiniTarget(process.argv.slice(2));
  const args = miniCfg.rest;
  const forceLocal = args.includes('--local');
  const asJson = args.includes('--json');
  const cleanArgs = args.filter((a) => a !== '--local' && a !== '--json');
  const cmd = cleanArgs.shift();
  const emitJson = (data) => console.log(JSON.stringify({ ok: true, data, error: null }));
  (async () => {
    if (cmd === 'selftest') return selftest();
    if (cmd === 'windows') {
      const list = (!forceLocal && (await callServer('windows', {}, miniCfg))) || (await listWindows());
      if (asJson) return emitJson(list);
      for (const w of list) console.log(`[${w.pid}] (M${w.monitor}) ${w.process} — ${w.title} (${w.x},${w.y} ${w.w}x${w.h})`);
      return;
    }
    if (cmd === 'focus') {
      const r = (!forceLocal && (await callServer('focus', { target: cleanArgs[0] }, miniCfg))) || (await focusWindow(cleanArgs[0]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'move') {
      const r = (!forceLocal && (await callServer('move', { target: cleanArgs[0], mode: cleanArgs[1] }, miniCfg))) || (await moveWindow(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'snapshot') {
      const s = (!forceLocal && (await callServer('snapshot', { target: cleanArgs[0] }, miniCfg))) || (await snapshotUi(cleanArgs[0]));
      if (asJson) return emitJson(s);
      console.log(`VENTANA: ${s.window}`);
      for (const i of s.items) console.log(`[${i.ref}] ${i.type} "${i.name}" (${i.x},${i.y})`);
      return;
    }
    if (cmd === 'click') {
      const right = cleanArgs.includes('--right');
      const doubleClick = cleanArgs.includes('--double');
      const target = cleanArgs.find((a) => !a.startsWith('--'));
      const r = (!forceLocal && (await callServer('click', { target, right, doubleClick }, miniCfg))) || (await clickAt(target, { right, doubleClick }));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'drag') {
      const r = (!forceLocal && (await callServer('drag', { from: cleanArgs[0], to: cleanArgs[1] }, miniCfg))) || (await dragFromTo(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'type') {
      const pressEnter = cleanArgs.includes('--enter');
      const txt = cleanArgs.filter((a) => a !== '--enter').join(' ');
      const r = (!forceLocal && (await callServer('type', { text: txt, pressEnter }, miniCfg))) || (await typeText(txt, { pressEnter }));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'hotkey') {
      const r = (!forceLocal && (await callServer('hotkey', { combo: cleanArgs[0] }, miniCfg))) || (await sendHotkey(cleanArgs[0]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'scroll') {
      const r = (!forceLocal && (await callServer('scroll', { dir: cleanArgs[0], steps: cleanArgs[1] }, miniCfg))) || (await scrollWheel(cleanArgs[0], cleanArgs[1]));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'close') {
      const force = cleanArgs.includes('--force');
      const target = cleanArgs.find((a) => !a.startsWith('--'));
      const r = await closeWindow(target, { force });
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'launch') {
      const r = await launchApp(cleanArgs.join(' '));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'ocr') {
      const doClick = cleanArgs.includes('--click');
      const right = cleanArgs.includes('--right');
      const doubleClick = cleanArgs.includes('--double');
      const targetArg = cleanArgs.find((a) => a.startsWith('--target='));
      const target = targetArg ? targetArg.slice(9) : '';
      const query = cleanArgs.filter((a) => !a.startsWith('--')).join(' ');
      const r = doClick ? await ocrClick(query, { target, right, doubleClick }) : await ocrScreen({ query, target });
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    console.log('Uso: pc-ctl.js windows | focus | close | launch | move | snapshot | ocr | click | drag | type | hotkey | scroll | selftest [--json] [--mini|--remote=<url> --token=<tok>]');
  })().then(() => {
    pcDaemon.shutdown();
    process.exit(0);
  }).catch((e) => {
    if (asJson) console.log(JSON.stringify({ ok: false, data: null, error: e.message }));
    else console.error('ERROR:', e.message);
    pcDaemon.shutdown();
    process.exit(1);
  });
}
