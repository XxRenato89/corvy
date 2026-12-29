#!/usr/bin/env node
/**
 * Corvy — Controlador nativo de escritorio Windows (equivalente a browser-ctl.js para apps de PC, 0 tokens).
 *
 *   node src/pc/pc-ctl.js windows
 *   node src/pc/pc-ctl.js focus <pid|nombre>
 *   node src/pc/pc-ctl.js move <pid|nombre> <monitor1|monitor2|left|right|max|min|center|x,y,w,h>
 *   node src/pc/pc-ctl.js snapshot [ventana] [--find texto] [--all]   (controles con refs u1, u2…)
 *   node src/pc/pc-ctl.js click <uN|"Texto del botón"|x,y|x y> [--in ventana] [--right|--double|--mouse]
 *   node src/pc/pc-ctl.js dblclick|rightclick <…>                       (atajos de click --double / --right)
 *   node src/pc/pc-ctl.js type "<texto>" [--in <uN|campo>] [--enter]
 *   node src/pc/pc-ctl.js fill "Campo=valor" … [--in ventana]            (escribe en campos por su nombre)
 *   node src/pc/pc-ctl.js key <ctrl+s|enter|tab*3|alt+f4…>              (alias: hotkey, press)
 *   node src/pc/pc-ctl.js scroll <up|down> [pasos] [--mods ctrl] [--at 50%,50%]
 *   node src/pc/pc-ctl.js drag|stroke <punto> <punto> [más puntos] [--in ventana] [--button middle] [--mods shift] [--ms 400]
 *   node src/pc/pc-ctl.js shape <line|rect|circle|ellipse|polygon> <puntos> [--in ventana]
 *        puntos: 640,360 (pantalla) · @120,80 (píxel de la ventana) · 50%,40% (porcentaje de la ventana)
 *   node src/pc/pc-ctl.js wait "<texto>" [--in ventana] [--timeout 10]   (espera a que aparezca, sin Start-Sleep)
 *   node src/pc/pc-ctl.js do "click Guardar" "type hola" "key enter" [--in ventana]
 *   node src/pc/pc-ctl.js screenshot [ventana] [ruta.png]
 *   node src/pc/pc-ctl.js ocr [texto] [--click] [--target=ventana]
 *   node src/pc/pc-ctl.js selftest
 *
 * Las acciones (click, type, fill, key, scroll, do) imprimen al final cómo quedó la ventana:
 * no hace falta otro snapshot ni Start-Sleep. --no-state lo omite.
 * Los botones, menús, enlaces y casillas se accionan por UI Automation: no mueve el mouse
 * ni necesita la ventana al frente. --mouse fuerza un clic real.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');
const pcDaemon = require('./pc-daemon');
const pcCache = require('./pc-cache');
const pointer = require('./pointer');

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

/** "120,340", "120x340" o los dos números sueltos ("120", "340"). */
function parseCoords(raw, next) {
  const m = String(raw || '').trim().match(/^(-?\d+)\s*[,x]\s*(-?\d+)$/i);
  if (m) return { x: Number(m[1]), y: Number(m[2]) };
  if (/^-?\d+$/.test(String(raw || '').trim()) && /^-?\d+$/.test(String(next ?? '').trim())) {
    return { x: Number(raw), y: Number(next) };
  }
  return null;
}

const VK_MAP = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, mayus: 0x10, win: 0x5B, meta: 0x5B, cmd: 0x5B, windows: 0x5B,
  enter: 0x0D, return: 0x0D, intro: 0x0D, tab: 0x09, tabulador: 0x09, esc: 0x1B, escape: 0x1B,
  space: 0x20, espacio: 0x20, backspace: 0x08, retroceso: 0x08, borrar: 0x08,
  delete: 0x2E, del: 0x2E, supr: 0x2E, suprimir: 0x2E, insert: 0x2D, ins: 0x2D,
  home: 0x24, inicio: 0x24, end: 0x23, fin: 0x23,
  pgup: 0x21, pageup: 0x21, repag: 0x21, pgdn: 0x22, pagedown: 0x22, avpag: 0x22,
  up: 0x26, arriba: 0x26, down: 0x28, abajo: 0x28, left: 0x25, izquierda: 0x25, right: 0x27, derecha: 0x27,
  capslock: 0x14, printscreen: 0x2C, prtsc: 0x2C, impr: 0x2C, menu: 0x5D, apps: 0x5D,
  plus: 0xBB, minus: 0xBD, comma: 0xBC, coma: 0xBC, period: 0xBE, punto: 0xBE,
  volumeup: 0xAF, volumedown: 0xAE, mute: 0xAD, playpause: 0xB3, nexttrack: 0xB0, prevtrack: 0xB1,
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

/** "tab*3" o "tab x3" → { combo: 'tab', times: 3 }. */
function parseKeySpec(spec, times) {
  const m = String(spec || '').trim().match(/^(.+?)\s*(?:\*|\s+x)\s*(\d+)$/i);
  const n = Number(times) || (m ? Number(m[2]) : 1);
  return { combo: m ? m[1] : String(spec || '').trim(), times: Math.max(1, Math.min(50, n)) };
}

/** Minúsculas, sin tildes y con espacios colapsados, para comparar nombres de controles. */
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Tipos que se accionan por UI Automation (sin mouse). ListItem/TreeItem no: en apps como Discord "seleccionar" no es lo mismo que hacer clic. */
const INVOKE_TYPES = new Set(['Button', 'MenuItem', 'Hyperlink', 'SplitButton', 'TabItem', 'CheckBox', 'RadioButton']);
const FIELD_TYPES = new Set(['Edit', 'ComboBox']);

/**
 * Elige el control que mejor calza con el texto: nombre exacto > empieza con > contiene,
 * y entre iguales el habilitado y del tipo preferido. Devuelve { item, matches } o null.
 */
function matchControl(items, query, { prefer = null } = {}) {
  const q = norm(query);
  if (!q) return null;
  let best = null;
  let matches = 0;
  for (const it of items || []) {
    const n = norm(it.name);
    let score = n === q ? 30 : n.startsWith(q) ? 20 : n.includes(q) ? 10 : 0;
    if (!score) continue;
    matches++;
    if (!it.disabled) score += 4;
    if (prefer && prefer.has(it.type)) score += 2;
    if (!best || score > best.score) best = { item: it, score };
  }
  return best ? { item: best.item, matches } : null;
}

function formatItem(i) {
  let s = `[${i.ref}] ${i.type} "${i.name}"`;
  if (i.value !== undefined) s += ` = "${i.value}"`;
  if (i.checked !== undefined) s += i.checked ? ' [x]' : ' [ ]';
  if (i.disabled) s += ' (desactivado)';
  return `${s} (${i.x},${i.y})`;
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

/** Última ventana del usuario que no es de Corvy (la que tiene delante). */
async function foregroundWindow() {
  try {
    const r = await pcDaemon.call('foreground');
    return r.ok ? r.window : null;
  } catch {
    return null;
  }
}

async function windowOrForeground(target) {
  const win = target ? await resolveTargetWindow(target) : await foregroundWindow();
  if (!win) throw new Error('No hay una ventana activa; indica cuál con --in <ventana>.');
  return win;
}

async function focusWindow(target) {
  const win = await resolveTargetWindow(target);
  const r = await pcDaemon.focus({ pid: win.pid, hwnd: win.hwnd });
  pcCache.invalidateWindows();
  if (!r.ok) throw new Error(r.error || `No pude enfocar la ventana PID ${win.pid}.`);
  return { ok: true, pid: win.pid, hwnd: win.hwnd };
}

/** Trae la ventana al frente solo si no lo está (el clic real cae donde esté el puntero). */
async function ensureFront(hwnd) {
  if (!hwnd) return;
  const fg = await foregroundWindow();
  if (fg && fg.hwnd === hwnd) return;
  await pcDaemon.focus({ hwnd });
  pcCache.invalidateWindows();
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
 * Snapshot de controles accesibles (UI Automation) de la ventana indicada o la que el usuario tiene delante.
 * Guarda refs u1, u2... en data/pc-ui-refs.json para hacer clic sin adivinar coordenadas.
 * find: filtra por nombre o valor (busca en hasta 400 controles, no solo los primeros 70).
 */
async function snapshotUi(target, { find = '', all = false, limit = 0 } = {}) {
  const win = await windowOrForeground(target);
  const max = limit || (find || all ? 400 : 70);
  const data = await pcDaemon.snapshotUi({ hwnd: win.hwnd, pid: win.hwnd ? 0 : win.pid, force: true, limit: max });
  if (!data.ok) throw new Error(data.error || 'Sin ventana accesible');
  const items = Array.isArray(data.items) ? data.items : [];
  fs.mkdirSync(path.dirname(REFS_FILE), { recursive: true });
  writeFileAtomic(REFS_FILE, JSON.stringify({ window: data.window, hwnd: win.hwnd || 0, at: new Date().toISOString(), items }, null, 2));
  const q = norm(find);
  const shown = q ? items.filter((i) => norm(i.name).includes(q) || norm(i.value).includes(q)) : items;
  return { window: data.window, hwnd: win.hwnd || 0, process: win.process || '', items: shown, total: items.length };
}

function readRefs() {
  try {
    return JSON.parse(fs.readFileSync(REFS_FILE, 'utf8'));
  } catch {
    return { items: [] };
  }
}

/**
 * Resuelve el control al que apunta el usuario: ref uN del último snapshot o texto del botón/campo.
 * Devuelve { item, hwnd, matches } o null si no hay control con ese nombre.
 */
async function locateControl(target, { window: winTarget = '', prefer = null } = {}) {
  const t = String(target || '').trim();
  if (/^u\d+$/i.test(t)) {
    const saved = readRefs();
    const item = (saved.items || []).find((i) => i.ref.toLowerCase() === t.toLowerCase());
    if (!item) throw new Error(`Ref ${t} no encontrada. Ejecuta primero: pc-ctl.js snapshot`);
    return { item, hwnd: saved.hwnd || 0, matches: 1 };
  }
  let snap = await snapshotUi(winTarget, { all: true });
  let hit = matchControl(readRefs().items, t, { prefer });
  if (!hit && winTarget && snap.hwnd) {
    // Chrome/Electron (Discord, Brave, VS Code…) vacían sus controles cuando la ventana está tapada:
    // la trae al frente, como haría el usuario, y busca de nuevo.
    const fg = await foregroundWindow();
    if (!fg || fg.hwnd !== snap.hwnd) {
      await ensureFront(snap.hwnd);
      await new Promise((r) => setTimeout(r, 400));
      snap = await snapshotUi(winTarget, { all: true });
      hit = matchControl(readRefs().items, t, { prefer });
    }
  }
  return hit ? { ...hit, hwnd: snap.hwnd } : null;
}

/** Ventana con 0 controles que no está al frente: casi siempre una app Chrome/Electron tapada. */
async function hiddenHint(snap) {
  if (snap.total || !snap.hwnd) return '';
  const fg = await foregroundWindow();
  return fg && fg.hwnd !== snap.hwnd
    ? '(0 controles: la ventana está tapada y apps como Discord o Brave no muestran sus controles así. Usa focus primero, o click/fill --in <ventana>, que la traen al frente solos.)'
    : '(sin controles accesibles: usa ocr o screenshot para ver la ventana)';
}

/** Acción directa por UI Automation; null si el control no tiene patrón (hay que usar el mouse). */
async function uiaAct(hwnd, item, action = 'invoke', value = '') {
  const r = await pcDaemon.uiaAct({ hwnd, type: item.type, name: item.name, x: item.x, y: item.y, action, value });
  if (r.ok) return r;
  if (/^No encontr|no respondi/i.test(r.error || '')) throw new Error(r.error);
  return null;
}

/**
 * Clic en una ref (u3), un texto ("Guardar") o coordenadas (x,y o x y).
 * Botones, menús, enlaces y casillas: por UI Automation, sin mover el mouse.
 * Lo demás, --right, --double o --mouse: clic real (trae la ventana al frente antes).
 * Si el texto no es un control accesible, lo busca con OCR en pantalla.
 */
async function clickAt(target, { right = false, doubleClick = false, mouse = false, window: winTarget = '', y = undefined } = {}) {
  const button = right ? 'right' : 'left';
  const coords = parseCoords(target, y);
  if (coords) {
    const r = await pcDaemon.mouseClick(coords.x, coords.y, button, !!doubleClick);
    if (!r.ok) throw new Error(r.error || 'No pude hacer clic');
    return { ok: true, method: 'mouse', x: coords.x, y: coords.y, right, doubleClick };
  }
  if (!String(target || '').trim()) throw new Error('Indica una ref (u1), el texto del botón o coordenadas x,y');

  const found = await locateControl(target, { window: winTarget, prefer: INVOKE_TYPES });
  if (!found) {
    const win = winTarget ? await resolveTargetWindow(winTarget) : await foregroundWindow();
    if (win?.hwnd) await ensureFront(win.hwnd);
    const r = await pcDaemon.ocrClick({ query: String(target), hwnd: win?.hwnd || 0, button, double: !!doubleClick });
    if (!r.ok) throw new Error(`No encontré "${target}" ni como botón ni como texto en la ventana. Revisa con snapshot --find o screenshot.`);
    return { ok: true, method: 'ocr', label: `texto "${r.matched}"`, x: r.x, y: r.y, hwnd: win?.hwnd || 0, right, doubleClick };
  }

  const { item, hwnd, matches } = found;
  const label = `${item.type} "${item.name}"${matches > 1 ? ` (había ${matches} parecidos; elegí este)` : ''}`;
  if (!right && !doubleClick && !mouse && INVOKE_TYPES.has(item.type) && hwnd) {
    const r = await uiaAct(hwnd, item, 'invoke');
    if (r) {
      return {
        ok: true, method: r.method, label, x: r.x, y: r.y, hwnd,
        ...(r.pending ? { note: 'Abrió algo que sigue esperando respuesta (probablemente un diálogo).' } : {}),
        ...(item.disabled ? { note: 'El control figuraba desactivado.' } : {})
      };
    }
  }
  await ensureFront(hwnd);
  const r = await pcDaemon.mouseClick(item.x, item.y, button, !!doubleClick);
  if (!r.ok) throw new Error(r.error || 'No pude hacer clic');
  return { ok: true, method: 'mouse', label, x: item.x, y: item.y, hwnd, right, doubleClick, ...(item.disabled ? { note: 'El control figuraba desactivado.' } : {}) };
}

/** Puntos escritos → píxeles de pantalla. Si hay ventana, la trae al frente para que el trazo caiga en ella. */
async function resolvePoints(raws, winTarget) {
  let rect = null;
  let hwnd = 0;
  if (winTarget || raws.some(pointer.isWindowPoint)) {
    const win = await windowOrForeground(winTarget);
    await ensureFront(win.hwnd);
    hwnd = win.hwnd;
    rect = (await listWindows()).find((w) => w.hwnd === win.hwnd) || win;
  }
  return { hwnd, points: raws.map((p) => pointer.toScreen(p, rect)) };
}

/** Arrastra pasando por todos los puntos; con shape, dibuja la figura que definen. */
async function strokePath(raws, { window: winTarget = '', shape = '', button, mods, ms } = {}) {
  if (raws.length < 2) throw new Error('Uso: drag <punto> <punto> [más puntos] · shape circle <centro> <borde>');
  const { hwnd, points } = await resolvePoints(raws, winTarget);
  const track = shape ? pointer.shapePoints(shape, points) : points;
  const r = await pcDaemon.mousePath(pointer.pathArgs(track, { button, mods, ms }));
  if (!r.ok) throw new Error(/desconocido/i.test(r.error || '') ? 'El daemon de escritorio es de una versión anterior: reinicia Corvy.' : r.error || 'No pude arrastrar');
  return { ok: true, from: points[0], to: points.at(-1), points: track.length, hwnd };
}

const dragFromTo = (from, to, opts) => strokePath([from, to].map((p) => String(p || '').trim().replace(/^(-?\d+)x(-?\d+)$/i, '$1,$2')), opts);

/** Clic en un punto con botón central o teclas sostenidas (Shift+clic, Ctrl+clic en lienzos). */
async function clickPoint(raw, { window: winTarget = '', button, mods, doubleClick = false } = {}) {
  const { hwnd, points: [[x, y]] } = await resolvePoints([raw], winTarget);
  const r = await pcDaemon.mouseClick(x, y, pointer.parseButton(button), !!doubleClick, true, pointer.parseMods(mods));
  if (!r.ok) throw new Error(r.error || 'No pude hacer clic');
  return { ok: true, method: 'mouse', x, y, hwnd };
}

/**
 * Escribe donde está el cursor, o en el campo indicado con into (ref o nombre):
 * lo enfoca primero (UI Automation o clic) y escribe al final de lo que tenga.
 */
async function typeText(text, { pressEnter = false, into = '', window: winTarget = '' } = {}) {
  let hwnd = 0;
  let label = '';
  if (into) {
    const found = await locateControl(into, { window: winTarget, prefer: FIELD_TYPES });
    if (!found) throw new Error(`No encontré el campo "${into}". Revisa con snapshot --find.`);
    hwnd = found.hwnd;
    label = `${found.item.type} "${found.item.name}"`;
    await ensureFront(hwnd);
    const r = await uiaAct(hwnd, found.item, 'focus');
    if (!r) await pcDaemon.mouseClick(found.item.x, found.item.y, 'left', false);
  } else if (winTarget) {
    const win = await resolveTargetWindow(winTarget);
    hwnd = win.hwnd;
    await ensureFront(hwnd);
  }
  const r = await pcDaemon.keyType(String(text ?? ''), { enter: !!pressEnter });
  if (!r.ok) throw new Error(r.error || 'No pude escribir texto');
  return { ok: true, chars: String(text || '').length, pressEnter, ...(label ? { label } : {}), ...(hwnd ? { hwnd } : {}) };
}

/**
 * Llena campos por su nombre ("Usuario=ana"). Reemplaza el contenido por UI Automation
 * (sin teclado); si el campo no lo permite, lo enfoca, selecciona todo y escribe.
 * Devuelve { filled, missing } sin enviar nada.
 */
async function fillFields(pairs, { window: winTarget = '' } = {}) {
  let snap = await snapshotUi(winTarget, { all: true });
  if (!snap.total && winTarget && snap.hwnd) {
    await ensureFront(snap.hwnd);
    await new Promise((r) => setTimeout(r, 400));
    snap = await snapshotUi(winTarget, { all: true });
  }
  const items = readRefs().items;
  const filled = [];
  const missing = [];
  for (const raw of pairs) {
    const i = String(raw).indexOf('=');
    if (i <= 0) { missing.push(`${raw} (usa Campo=valor)`); continue; }
    const field = String(raw).slice(0, i).trim();
    const value = String(raw).slice(i + 1);
    const fields = items.filter((it) => FIELD_TYPES.has(it.type));
    const hit = /^u\d+$/i.test(field)
      ? { item: items.find((it) => it.ref.toLowerCase() === field.toLowerCase()) }
      : matchControl(fields, field);
    if (!hit?.item) { missing.push(field); continue; }
    const r = await uiaAct(snap.hwnd, hit.item, 'set_value', value);
    if (r) { filled.push(`${field} (directo)`); continue; }
    await ensureFront(snap.hwnd);
    const f = await uiaAct(snap.hwnd, hit.item, 'focus');
    if (!f) await pcDaemon.mouseClick(hit.item.x, hit.item.y, 'left', false);
    await pcDaemon.hotkey(parseHotkey('ctrl+a'));
    await pcDaemon.keyType(value, { enter: false });
    filled.push(`${field} (teclado)`);
  }
  return { ok: missing.length === 0, hwnd: snap.hwnd, filled, missing };
}

async function sendHotkey(combo, { times } = {}) {
  const spec = parseKeySpec(combo, times);
  const vks = parseHotkey(spec.combo);
  for (let n = 0; n < spec.times; n++) {
    const r = await pcDaemon.hotkey(vks);
    if (!r.ok) throw new Error(r.error || 'No pude enviar atajo');
  }
  return { ok: true, combo: spec.combo, ...(spec.times > 1 ? { times: spec.times } : {}) };
}

async function scrollWheel(dir = 'down', steps = 4, { mods, at, window: winTarget = '' } = {}) {
  // La rueda actúa bajo el puntero: --at lo lleva primero al lienzo o panel.
  if (at) { const { points: [[x, y]] } = await resolvePoints([at], winTarget); await pcDaemon.mouseMove(x, y); }
  const n = Math.max(1, Math.min(30, Number(steps) || 4));
  const delta = /^(up|arriba)$/i.test(String(dir)) ? n : -n;
  const r = await pcDaemon.mouseScroll(delta, pointer.parseMods(mods));
  if (!r.ok) throw new Error(r.error || 'No pude hacer scroll');
  return { ok: true, dir, steps: n };
}

/** Espera a que aparezca un texto (control accesible u OCR cada ~1,5 s). Reemplaza a Start-Sleep. */
async function waitFor(text, { window: winTarget = '', timeoutMs = 10000 } = {}) {
  const q = norm(text);
  if (!q) throw new Error('Indica el texto a esperar');
  const t0 = Date.now();
  const deadline = t0 + Math.max(500, Math.min(60000, timeoutMs));
  let round = 0;
  for (;;) {
    round++;
    let win = null;
    try {
      win = await windowOrForeground(winTarget);
      const data = await pcDaemon.snapshotUi({ hwnd: win.hwnd, force: true, limit: 400 });
      const hit = (data.items || []).find((i) => norm(i.name).includes(q) || norm(i.value).includes(q));
      if (hit) return { ok: true, found: `${hit.type} "${hit.name}"`, ms: Date.now() - t0 };
      if (round % 3 === 0) {
        const o = await pcDaemon.ocrScreen({ hwnd: win.hwnd || 0, query: String(text) });
        if (o.ok && o.match) return { ok: true, found: `texto "${o.match.text}"`, ms: Date.now() - t0 };
      }
    } catch {}
    if (Date.now() >= deadline) return { ok: false, error: `No apareció "${text}" en ${Math.round((Date.now() - t0) / 1000)} s.` };
    await new Promise((r) => setTimeout(r, 450));
  }
}

/** Captura de una ventana (o la que tiene delante) en PNG. */
async function screenshotWindow(target, outPath = '') {
  const win = await windowOrForeground(target);
  const full = (await listWindows()).find((w) => w.hwnd === win.hwnd) || win;
  const args = full.w > 20 && full.h > 20 ? { x: full.x, y: full.y, w: full.w, h: full.h } : {};
  if (outPath) args.path = outPath;
  const r = await pcDaemon.screenshot(args);
  if (!r.ok) throw new Error(r.error || 'No pude capturar la pantalla');
  return { ok: true, path: r.path, w: r.w, h: r.h, window: full.title || full.process || '' };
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

/** Separa un paso de "do" respetando comillas: 'type "hola mundo" --enter' → ['type','hola mundo','--enter']. */
function splitArgs(step) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(step || '')))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Banderas comunes: --in/--target ventana, --right, --double, --mouse, --enter, --timeout, --times. */
function parseFlags(args) {
  const o = { pos: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--in' || a === '--window' || a === '--win') o.window = args[++i];
    else if (/^--(in|window|win|target)=/.test(a)) o.window = a.slice(a.indexOf('=') + 1);
    else if (a === '--find') o.find = args[++i];
    else if (a === '--timeout') o.timeout = Number(args[++i]);
    else if (a === '--times') o.times = Number(args[++i]);
    else if (a === '--button') o.button = args[++i];
    else if (a === '--mods') o.mods = args[++i];
    else if (a === '--ms') o.ms = Number(args[++i]);
    else if (a === '--at') o.at = args[++i];
    else if (a === '--right') o.right = true;
    else if (a === '--double') o.doubleClick = true;
    else if (a === '--mouse') o.mouse = true;
    else if (a === '--enter') o.pressEnter = true;
    else if (a === '--all') o.all = true;
    else if (a === '--click') o.click = true;
    else o.pos.push(a);
  }
  return o;
}

/** Ejecuta una acción de escritorio (comando + argumentos ya separados). Usado por la CLI y por "do". */
async function runAction(cmd, args, defaults = {}) {
  const c = String(cmd || '').toLowerCase();
  const f = parseFlags(args);
  const window = f.window || defaults.window || '';
  if (c === 'click' || c === 'dblclick' || c === 'doubleclick' || c === 'rightclick') {
    if (pointer.isWindowPoint(f.pos[0]) || (pointer.isPoint(f.pos[0]) && (f.button || f.mods))) {
      return clickPoint(f.pos[0], { window, mods: f.mods, button: f.right || c === 'rightclick' ? 'right' : f.button, doubleClick: f.doubleClick || c === 'dblclick' || c === 'doubleclick' });
    }
    return clickAt(f.pos[0], {
      y: f.pos[1],
      right: f.right || c === 'rightclick',
      doubleClick: f.doubleClick || c === 'dblclick' || c === 'doubleclick',
      mouse: f.mouse,
      window
    });
  }
  if (c === 'type' || c === 'write' || c === 'escribe') {
    // --in en type es el campo donde escribir; la ventana viene de do --in.
    return typeText(f.pos.join(' '), { pressEnter: f.pressEnter, into: f.window || '', window: defaults.window || '' });
  }
  if (c === 'key' || c === 'hotkey' || c === 'press' || c === 'tecla') return sendHotkey(f.pos.join(' '), { times: f.times });
  if (c === 'scroll') return scrollWheel(f.pos[0], f.pos[1], { mods: f.mods, at: f.at, window });
  if (c === 'fill') return fillFields(f.pos, { window });
  if (c === 'wait' || c === 'espera') return waitFor(f.pos.join(' '), { window, timeoutMs: (f.timeout || 10) * 1000 });
  if (c === 'focus') return focusWindow(f.pos.join(' '));
  if (c === 'drag' && f.pos.length === 2) return dragFromTo(f.pos[0], f.pos[1], { window, button: f.button, mods: f.mods, ms: f.ms });
  if (c === 'drag' || c === 'stroke') return strokePath(f.pos, { window, button: f.button, mods: f.mods, ms: f.ms });
  if (c === 'shape') return strokePath(f.pos.slice(1), { shape: String(f.pos[0] || '').toLowerCase(), window, button: f.button, mods: f.mods, ms: f.ms });
  throw new Error(`Acción desconocida: "${cmd}". Usa click, type, key, fill, wait, scroll, focus, drag, stroke o shape.`);
}

function actionSummary(cmd, r) {
  if (!r) return `${cmd}: sin resultado`;
  if (r.ok === false) return `${cmd}: FALLÓ ${r.error || ''}${r.missing?.length ? ` (SIN_CAMPO: ${r.missing.join(', ')})` : ''}`.trim();
  const parts = [`${cmd}: OK`];
  if (r.label) parts.push(r.label);
  if (r.method) parts.push(r.method === 'mouse' ? `clic real en ${r.x},${r.y}` : r.method === 'ocr' ? `por OCR en ${r.x},${r.y}` : `por UI Automation (${r.method}, sin mover el mouse)`);
  if (r.chars !== undefined) parts.push(`${r.chars} caracteres${r.pressEnter ? ' + Enter' : ''}`);
  if (r.combo) parts.push(`${r.combo}${r.times ? ` ×${r.times}` : ''}`);
  if (r.filled?.length) parts.push(`llené ${r.filled.join(', ')}`);
  if (r.missing?.length) parts.push(`SIN_CAMPO: ${r.missing.join(', ')}`);
  if (r.found) parts.push(`apareció ${r.found} en ${r.ms} ms`);
  if (r.points) parts.push(`trazo de ${r.from.join(',')} a ${r.to.join(',')}`);
  if (r.dir) parts.push(`${r.dir} ${r.steps}`);
  if (r.note) parts.push(r.note);
  return parts.join(' · ');
}

/**
 * Estado tras una acción: la ventana que el usuario tiene delante (si la acción abrió un diálogo, ese),
 * o la ventana sobre la que se actuó en segundo plano. Máximo 40 controles.
 */
async function stateAfter({ hwnd = 0, beforeFg = 0 } = {}) {
  await new Promise((r) => setTimeout(r, 350));
  const fg = await foregroundWindow();
  const useHwnd = hwnd && (!fg || fg.hwnd === beforeFg) ? hwnd : (fg?.hwnd || hwnd);
  if (!useHwnd) return '';
  const data = await pcDaemon.snapshotUi({ hwnd: useHwnd, force: true, limit: 70 });
  if (!data.ok) return `--- VENTANA AHORA: no pude leerla (${data.error || 'sin acceso'}) ---`;
  const items = data.items || [];
  fs.mkdirSync(path.dirname(REFS_FILE), { recursive: true });
  writeFileAtomic(REFS_FILE, JSON.stringify({ window: data.window, hwnd: useHwnd, at: new Date().toISOString(), items }, null, 2));
  const lines = [`--- VENTANA AHORA: ${data.window || '(sin título)'} (no hace falta snapshot) ---`];
  for (const i of items.slice(0, 40)) lines.push(formatItem(i));
  if (items.length > 40) lines.push(`… ${items.length - 40} controles más: snapshot --find <texto> para buscar uno.`);
  if (!items.length) lines.push('(sin controles accesibles: usa screenshot u ocr para ver la ventana)');
  return lines.join('\n');
}

/** Varias acciones seguidas en una sola llamada; se detiene en la primera que falla. */
async function doSteps(steps, { window = '' } = {}) {
  const results = [];
  let lastHwnd = 0;
  for (const step of steps) {
    const [cmd, ...args] = splitArgs(step);
    try {
      const r = await runAction(cmd, args, { window });
      results.push({ step, ok: r?.ok !== false, summary: actionSummary(cmd, r) });
      if (r?.hwnd) lastHwnd = r.hwnd;
      if (r?.ok === false) break;
    } catch (e) {
      results.push({ step, ok: false, summary: `${cmd}: FALLÓ ${e.message}` });
      break;
    }
  }
  return { ok: results.every((r) => r.ok) && results.length === steps.length, results, hwnd: lastHwnd };
}

async function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(parseCoords('120,340'), { x: 120, y: 340 });
  assert.deepStrictEqual(parseCoords('-50x200'), { x: -50, y: 200 });
  assert.deepStrictEqual(parseCoords('-667', '327'), { x: -667, y: 327 });
  assert.strictEqual(parseCoords('u12'), null);
  assert.strictEqual(parseCoords('120'), null);
  assert.deepStrictEqual(parseHotkey('ctrl+s'), [0x11, 83]);
  assert.deepStrictEqual(parseHotkey('alt+f4'), [0x12, 0x73]);
  assert.deepStrictEqual(parseHotkey('win+d'), [0x5B, 68]);
  assert.deepStrictEqual(parseHotkey('ctrl + shift + m'), [0x11, 0x10, 77]);
  assert.deepStrictEqual(parseHotkey('supr'), [0x2E]);
  assert.deepStrictEqual(parseKeySpec('tab*3'), { combo: 'tab', times: 3 });
  assert.deepStrictEqual(parseKeySpec('down x2'), { combo: 'down', times: 2 });
  assert.deepStrictEqual(parseKeySpec('enter'), { combo: 'enter', times: 1 });
  assert.deepStrictEqual(splitArgs('type "hola mundo" --enter'), ['type', 'hola mundo', '--enter']);
  assert.deepStrictEqual(splitArgs("click 'Guardar como'"), ['click', 'Guardar como']);
  const f = parseFlags(['Guardar', '--in', 'notepad', '--right']);
  assert.deepStrictEqual([f.pos, f.window, f.right], [['Guardar'], 'notepad', true]);

  const items = [
    { ref: 'u1', type: 'Button', name: 'Guardar como…', x: 1, y: 1 },
    { ref: 'u2', type: 'Button', name: 'Guardar', x: 2, y: 2, disabled: true },
    { ref: 'u3', type: 'MenuItem', name: 'Guardar', x: 3, y: 3 },
    { ref: 'u4', type: 'Edit', name: 'Correo electrónico', value: 'a@b.c', x: 4, y: 4 },
    { ref: 'u5', type: 'CheckBox', name: 'Recordarme', checked: false, x: 5, y: 5 }
  ];
  assert.strictEqual(matchControl(items, 'guardar').item.ref, 'u3', 'exacto y habilitado gana');
  assert.strictEqual(matchControl(items, 'guardar').matches, 3);
  assert.strictEqual(matchControl(items, 'correo electronico').item.ref, 'u4', 'sin tildes');
  assert.strictEqual(matchControl(items, 'correo').item.ref, 'u4');
  assert.strictEqual(matchControl(items, 'nada'), null);
  assert.strictEqual(formatItem(items[3]), '[u4] Edit "Correo electrónico" = "a@b.c" (4,4)');
  assert.strictEqual(formatItem(items[4]), '[u5] CheckBox "Recordarme" [ ] (5,5)');
  assert.strictEqual(formatItem(items[1]), '[u2] Button "Guardar" (desactivado) (2,2)');
  assert.match(actionSummary('click', { ok: true, method: 'invoke', label: 'Button "Guardar"' }), /UI Automation \(invoke, sin mover el mouse\)/);
  assert.match(actionSummary('fill', { ok: false, filled: [], missing: ['Nombre'] }), /SIN_CAMPO: Nombre/);

  // Flujo con daemon simulado: no toca la pantalla real.
  const calls = [];
  const fakeWin = { hwnd: 77, pid: 9, process: 'notepad', title: 'Sin título' };
  const fakeItems = [
    { ref: 'u1', type: 'Button', name: 'Guardar', x: 10, y: 20 },
    { ref: 'u2', type: 'ListItem', name: 'abandonado', x: 30, y: 40 },
    { ref: 'u3', type: 'Edit', name: 'Nombre', value: '', x: 50, y: 60 },
    { ref: 'u4', type: 'Edit', name: 'Notas', value: '', x: 70, y: 80 }
  ];
  const real = { ...pcDaemon };
  const savedRefs = fs.existsSync(REFS_FILE) ? fs.readFileSync(REFS_FILE) : null;
  Object.assign(pcDaemon, {
    call: async (cmd) => (cmd === 'foreground' ? { ok: true, window: fakeWin } : { ok: false }),
    snapshotUi: async (a) => { calls.push(['snapshot', a.hwnd]); return { ok: true, window: 'Sin título', items: fakeItems }; },
    uiaAct: async (a) => {
      calls.push(['uia', a.action, a.name, a.value]);
      if (a.action === 'set_value' && a.name === 'Notas') return { ok: false, error: 'El campo no acepta texto directo' };
      if (a.name === 'Fantasma') return { ok: false, error: 'No encontré el control' };
      return { ok: true, method: a.action, x: a.x, y: a.y, pending: false };
    },
    mouseClick: async (x, y, b, d) => { calls.push(['mouse', x, y, b, d]); return { ok: true }; },
    focus: async (a) => { calls.push(['focus', a.hwnd]); return { ok: true }; },
    keyType: async (t, o) => { calls.push(['type', t, !!o.enter]); return { ok: true }; },
    hotkey: async (v) => { calls.push(['hotkey', v.join('+')]); return { ok: true }; },
    ocrClick: async (a) => { calls.push(['ocr', a.query]); return a.query === 'Aceptar' ? { ok: true, matched: 'Aceptar', x: 5, y: 6 } : { ok: false }; }
  });
  try {
    let r = await clickAt('Guardar');
    assert.strictEqual(r.method, 'invoke');
    assert.ok(!calls.some((c) => c[0] === 'mouse'), 'un botón no mueve el mouse');
    calls.length = 0;
    r = await clickAt('abandonado');
    assert.strictEqual(r.method, 'mouse', 'ListItem usa clic real');
    assert.deepStrictEqual(calls.find((c) => c[0] === 'mouse'), ['mouse', 30, 40, 'left', false]);
    calls.length = 0;
    r = await clickAt('Guardar', { right: true });
    assert.deepStrictEqual(calls.find((c) => c[0] === 'mouse'), ['mouse', 10, 20, 'right', false]);
    calls.length = 0;
    r = await clickAt('Aceptar');
    assert.strictEqual(r.method, 'ocr', 'sin control accesible cae a OCR');
    await assert.rejects(clickAt('Inexistente'), /ni como botón ni como texto/);
    calls.length = 0;
    r = await clickAt('-667', { y: '327' });
    assert.deepStrictEqual(calls, [['mouse', -667, 327, 'left', false]]);

    calls.length = 0;
    r = await fillFields(['Nombre=Ana', 'Notas=hola', 'Apellido=x']);
    assert.deepStrictEqual(r.filled, ['Nombre (directo)', 'Notas (teclado)']);
    assert.deepStrictEqual(r.missing, ['Apellido']);
    assert.ok(calls.some((c) => c[0] === 'hotkey' && c[1] === '17+65'), 'ctrl+a antes de escribir');
    assert.ok(calls.some((c) => c[0] === 'type' && c[1] === 'hola'));

    calls.length = 0;
    r = await doSteps(['click Guardar', 'type "hola mundo" --enter', 'key tab*2', 'click Fantasma', 'key enter']);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.results.length, 4, 'se detiene en el que falla');
    assert.ok(calls.some((c) => c[0] === 'type' && c[1] === 'hola mundo' && c[2] === true));
    assert.strictEqual(calls.filter((c) => c[0] === 'hotkey' && c[1] === '9').length, 2, 'tab*2');

    // Ventana Electron tapada: 0 controles hasta que se trae al frente.
    const realInvalidate = pcCache.invalidateWindows;
    pcCache.invalidateWindows = () => {};
    pcCache._setWindowsForTest([{ hwnd: 88, pid: 5, process: 'discord', title: 'Discord', monitor: 1, x: 0, y: 0, w: 800, h: 600 }]);
    let raised = false;
    pcDaemon.snapshotUi = async (a) => ({ ok: true, window: 'Discord', items: a.hwnd === 88 && !raised ? [] : fakeItems });
    pcDaemon.focus = async (a) => { calls.push(['focus', a.hwnd]); if (a.hwnd === 88) raised = true; return { ok: true }; };
    calls.length = 0;
    r = await clickAt('Guardar', { window: 'discord' });
    assert.ok(calls.some((c) => c[0] === 'focus' && c[1] === 88), 'trae al frente la ventana tapada');
    assert.strictEqual(r.method, 'invoke');
    pcDaemon.snapshotUi = async () => ({ ok: true, window: 'Sin título', items: fakeItems });
    pcCache.invalidateWindows = realInvalidate;
    pcCache.invalidateWindows();

    r = await waitFor('Notas', { timeoutMs: 600 });
    assert.strictEqual(r.ok, true);
    const st = await stateAfter({ hwnd: 77, beforeFg: 77 });
    assert.match(st, /VENTANA AHORA: Sin título/);
    assert.match(st, /\[u3\] Edit "Nombre" = ""/);
  } finally {
    Object.assign(pcDaemon, real);
    if (savedRefs) fs.writeFileSync(REFS_FILE, savedRefs);
  }
  console.log('OK pc-ctl.js');
}

module.exports = {
  parseCoords,
  parseHotkey,
  parseKeySpec,
  matchControl,
  listWindows,
  focusWindow,
  closeWindow,
  launchApp,
  moveWindow,
  snapshotUi,
  clickAt,
  dragFromTo,
  strokePath,
  typeText,
  fillFields,
  sendHotkey,
  scrollWheel,
  waitFor,
  screenshotWindow,
  ocrScreen,
  ocrClick,
  runAction,
  doSteps,
  stateAfter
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

/** Comandos que cambian algo en pantalla: al terminar imprimen el estado de la ventana. */
const STATE_CMDS = new Set(['write', 'click', 'dblclick', 'doubleclick', 'rightclick', 'type', 'key', 'hotkey', 'press', 'scroll', 'fill', 'do', 'drag', 'stroke', 'shape']);

if (require.main === module) {
  const miniCfg = resolveMiniTarget(process.argv.slice(2));
  const args = miniCfg.rest;
  const asJson = args.includes('--json');
  const noState = args.includes('--no-state');
  const cleanArgs = args.filter((a) => a !== '--local' && a !== '--json' && a !== '--no-state');
  const cmd = String(cleanArgs.shift() || '').toLowerCase();
  const emitJson = (data) => console.log(JSON.stringify({ ok: true, data, error: null }));
  const remote = miniCfg.forceMini;
  (async () => {
    if (cmd === 'selftest') return selftest();
    if (remote) {
      // Mini-Corvy remoto: solo las acciones básicas que entiende su API.
      const f = parseFlags(cleanArgs);
      const map = {
        windows: {}, focus: { target: f.pos[0] }, move: { target: f.pos[0], mode: f.pos[1] }, snapshot: { target: f.pos[0] },
        click: { target: f.pos[0], right: !!f.right, doubleClick: !!f.doubleClick }, drag: { from: f.pos[0], to: f.pos[1] },
        type: { text: f.pos.join(' '), pressEnter: !!f.pressEnter }, hotkey: { combo: f.pos[0] }, scroll: { dir: f.pos[0], steps: f.pos[1] }
      };
      if (!map[cmd]) throw new Error(`"${cmd}" no está disponible en Mini-Corvy remoto.`);
      const r = await callMiniServer(cmd, map[cmd], miniCfg);
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'windows') {
      const list = await listWindows();
      if (asJson) return emitJson(list);
      for (const w of list) console.log(`[${w.pid}] (M${w.monitor}) ${w.process} — ${w.title} (${w.x},${w.y} ${w.w}x${w.h})`);
      return;
    }
    if (cmd === 'focus') {
      const r = await focusWindow(cleanArgs.join(' '));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'move') {
      const r = await moveWindow(cleanArgs[0], cleanArgs[1]);
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'snapshot') {
      const f = parseFlags(cleanArgs);
      const s = await snapshotUi(f.window || f.pos.join(' '), { find: f.find, all: f.all });
      if (asJson) return emitJson(s);
      console.log(`VENTANA: ${s.window}`);
      for (const i of s.items) console.log(formatItem(i));
      const hint = await hiddenHint(s);
      if (hint) console.log(hint);
      else if (f.find && !s.items.length) console.log(`(ningún control con "${f.find}" entre ${s.total}: prueba ocr "${f.find}" o screenshot)`);
      if (!f.find && !f.all && s.total >= 70) console.log('… puede haber más: snapshot --find <texto> o --all');
      return;
    }
    if (cmd === 'screenshot') {
      const outArg = cleanArgs.find((a) => /\.png$/i.test(a)) || '';
      const target = cleanArgs.filter((a) => a !== outArg).join(' ');
      const r = await screenshotWindow(target, outArg);
      return asJson ? emitJson(r) : console.log(`CAPTURA: ${r.path} (${r.w}x${r.h}) ${r.window}`);
    }
    if (cmd === 'close') {
      const force = cleanArgs.includes('--force');
      const target = cleanArgs.filter((a) => !a.startsWith('--')).join(' ');
      const r = await closeWindow(target, { force });
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'launch') {
      const r = await launchApp(cleanArgs.join(' '));
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'ocr') {
      const f = parseFlags(cleanArgs);
      const query = f.pos.join(' ');
      const target = f.window || '';
      const r = f.click ? await ocrClick(query, { target, right: f.right, doubleClick: f.doubleClick }) : await ocrScreen({ query, target });
      return asJson ? emitJson(r) : console.log(JSON.stringify(r));
    }
    if (cmd === 'wait' || cmd === 'espera') {
      const r = await runAction(cmd, cleanArgs);
      if (asJson) return emitJson(r);
      console.log(r.ok ? `APARECIÓ: ${r.found} (${r.ms} ms)` : `NO_APARECIÓ: ${r.error}`);
      if (!r.ok) process.exitCode = 1;
      return;
    }

    const beforeFg = (await foregroundWindow())?.hwnd || 0;
    let result;
    if (cmd === 'do') {
      const f = parseFlags(cleanArgs);
      if (!f.pos.length) throw new Error('Uso: do "click Guardar" "type hola" "key enter" [--in ventana]');
      result = await doSteps(f.pos, { window: f.window || '' });
      if (!asJson) for (const r of result.results) console.log(r.summary);
      if (!result.ok) process.exitCode = 1;
    } else if (STATE_CMDS.has(cmd)) {
      result = await runAction(cmd, cleanArgs);
      if (!asJson) console.log(actionSummary(cmd, result));
      if (result?.ok === false) process.exitCode = 1;
    } else {
      console.log('Uso: pc-ctl.js windows | focus | close | launch | move | snapshot [--find t] | screenshot | ocr | click | dblclick | rightclick | type | fill | key | scroll | drag | stroke | shape | wait | do | selftest [--json] [--no-state] [--mini|--remote=<url> --token=<tok>]');
      return;
    }
    if (asJson) return emitJson(result);
    if (!noState) {
      const st = await stateAfter({ hwnd: result?.hwnd || 0, beforeFg }).catch(() => '');
      if (st) console.log(st);
    }
  })().then(() => {
    pcDaemon.shutdown();
    process.exit(process.exitCode || 0);
  }).catch((e) => {
    if (asJson) console.log(JSON.stringify({ ok: false, data: null, error: e.message }));
    else console.error('ERROR:', e.message);
    pcDaemon.shutdown();
    process.exit(1);
  });
}
