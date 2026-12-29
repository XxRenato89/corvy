/**
 * Corvy — Control remoto táctil: lo que se ve en los monitores y los toques del teléfono convertidos en mouse y teclado.
 *   screens()        monitores conectados (los que Windows tiene encendidos)
 *   frame({...})     imagen JPEG de un monitor; espera un momento a que algo cambie para no enviar lo mismo dos veces
 *   input(event)     tap · down · move · up · scroll · text · keys, con posiciones de 0 a 1 dentro del monitor
 * Autotest: node src/pc/remote-control.js test
 */
let daemon = require('./pc-daemon');
const { parseHotkey } = require('./pc-ctl');

const BUTTONS = new Set(['left', 'right', 'middle']);
const MAX_TEXT = 4000;
const HOLD_MS = 10000;
const SCREENS_TTL = 5000;
let cache = { at: 0, list: [] };

async function screens({ fresh = false } = {}) {
  if (!fresh && cache.list.length && Date.now() - cache.at < SCREENS_TTL) return cache.list;
  const r = await daemon.call('monitors_list');
  if (!r.ok) throw new Error(r.error || 'No pude leer los monitores.');
  cache = { at: Date.now(), list: r.monitors };
  return r.monitors;
}

/** Área de un monitor, o la que los abarca a todos con monitor = -1. */
function areaOf(list, monitor) {
  if (monitor >= 0) {
    const m = list[monitor];
    if (!m) throw new Error('Ese monitor no está conectado.');
    return m;
  }
  const x = Math.min(...list.map((m) => m.x));
  const y = Math.min(...list.map((m) => m.y));
  return { x, y, w: Math.max(...list.map((m) => m.x + m.w)) - x, h: Math.max(...list.map((m) => m.y + m.h)) - y };
}

/** Posición relativa (0 a 1) → píxel de pantalla. Nunca sale del monitor. */
function toPixel(area, x, y) {
  const n = (v) => { const k = Number(v); if (!Number.isFinite(k)) throw new Error('Posición inválida.'); return Math.min(1, Math.max(0, k)); };
  return [area.x + Math.min(area.w - 1, Math.round(n(x) * area.w)), area.y + Math.min(area.h - 1, Math.round(n(y) * area.h))];
}

const clamp = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** { jpeg, hash, w, h } o { same: true } si pasó `waitMs` sin cambios. */
async function frame({ monitor = 0, width = 1280, quality = 55, since = '', waitMs = 0 } = {}) {
  const args = { monitor: clamp(monitor, -1, 9, 0), width: clamp(width, 320, 2560, 1280), quality: clamp(quality, 25, 90, 55), since: String(since || '') };
  const until = Date.now() + clamp(waitMs, 0, 2000, 0);
  for (;;) {
    const r = await daemon.call('frame', args, { timeoutMs: 6000 });
    if (!r.ok) throw new Error(r.error || 'No pude ver la pantalla.');
    if (!r.same) return { jpeg: Buffer.from(r.jpeg, 'base64'), hash: r.hash, w: r.w, h: r.h };
    if (Date.now() >= until) return { same: true };
    await pause(110);
  }
}

// Si el teléfono pierde la señal a mitad de un arrastre, el botón no puede quedar apretado en el PC.
let held = null;
function hold(button) {
  clearTimeout(held?.timer);
  held = { button, timer: setTimeout(release, HOLD_MS) };
  held.timer.unref?.();
}
async function release() {
  if (!held) return;
  const { button, timer } = held;
  clearTimeout(timer);
  held = null;
  await daemon.call('mouse_button', { button, down: false }).catch(() => {});
}

async function run(ev) {
  const button = BUTTONS.has(ev.button) ? ev.button : 'left';
  const ok = (r) => { if (r && r.ok === false) throw new Error(r.error || 'El PC no aceptó la acción.'); };
  if (ev.type === 'text') {
    const text = String(ev.text || '').slice(0, MAX_TEXT);
    if (text || ev.enter) ok(await daemon.keyType(text, { enter: !!ev.enter }));
    return;
  }
  if (ev.type === 'keys') {
    const vks = parseHotkey(String(ev.keys || ''));
    ok(await daemon.hotkey(vks));
    return;
  }
  const at = ev.x === undefined ? null : toPixel(areaOf(await screens(), clamp(ev.monitor, -1, 9, 0)), ev.x, ev.y);
  if (ev.type === 'scroll') {
    if (at) ok(await daemon.call('mouse_move', { x: at[0], y: at[1] }));
    const delta = clamp(ev.delta, -30, 30, 0);
    if (delta) ok(await daemon.mouseScroll(delta));
    return;
  }
  if (!at && ev.type !== 'up') throw new Error('Falta la posición.');
  if (ev.type === 'tap') {
    await release();
    ok(await daemon.mouseClick(at[0], at[1], button, !!ev.double, false));
  } else if (ev.type === 'down') {
    await release();
    ok(await daemon.call('mouse_move', { x: at[0], y: at[1] }));
    ok(await daemon.call('mouse_button', { button, down: true }));
    hold(button);
  } else if (ev.type === 'move') {
    ok(await daemon.call('mouse_move', { x: at[0], y: at[1] }));
    if (held) hold(held.button);
  } else if (ev.type === 'up') {
    if (at) ok(await daemon.call('mouse_move', { x: at[0], y: at[1] }));
    await release();
  } else throw new Error('Gesto desconocido.');
}

// En orden y de a uno: un "soltar" no puede adelantarse al "apretar".
let tail = Promise.resolve();
function input(events) {
  const list = (Array.isArray(events) ? events : [events]).slice(0, 40);
  const job = tail.then(async () => { for (const ev of list) await run(ev || {}); });
  tail = job.catch(() => {});
  return job;
}

module.exports = { screens, frame, input, areaOf, toPixel };

if (require.main === module && process.argv[2] === 'test') (async () => {
  const assert = require('assert');
  const list = [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: -1280, y: 56, w: 1280, h: 1024 }];
  assert.deepStrictEqual(toPixel(areaOf(list, 0), 0.5, 0.5), [960, 540]);
  assert.deepStrictEqual(toPixel(areaOf(list, 1), 0, 1), [-1280, 1079]);
  assert.deepStrictEqual(toPixel(areaOf(list, 0), 5, -3), [1919, 0], 'fuera del monitor se queda en el borde');
  assert.deepStrictEqual(areaOf(list, -1), { x: -1280, y: 0, w: 3200, h: 1080 });
  assert.throws(() => areaOf(list, 3), /no está conectado/);
  assert.throws(() => toPixel(list[0], 'x', 0), /inválida/);
  const calls = [];
  daemon = {
    call: async (c, a) => { calls.push([c, a?.x ?? a?.down]); return c === 'monitors_list' ? { ok: true, monitors: list } : c === 'frame' ? { ok: true, same: true } : { ok: true }; },
    mouseClick: async (x, y, b, d) => { calls.push(['click', x, y, b, d]); return { ok: true }; },
    mouseScroll: async (d) => { calls.push(['scroll', d]); return { ok: true }; },
    keyType: async (t, o) => { calls.push(['type', t, o.enter]); return { ok: true }; },
    hotkey: async (v) => { calls.push(['keys', v.join('+')]); return { ok: true }; }
  };
  await input({ type: 'tap', monitor: 1, x: 0.5, y: 0.5, button: 'right' });
  assert.deepStrictEqual(calls.pop(), ['click', -640, 568, 'right', false]);
  calls.length = 0;
  await Promise.all([input({ type: 'down', x: 0, y: 0 }), input([{ type: 'move', x: 0.5, y: 0 }, { type: 'up', x: 1, y: 0 }])]);
  assert.deepStrictEqual(calls, [['mouse_move', 0], ['mouse_button', true], ['mouse_move', 960], ['mouse_move', 1919], ['mouse_button', false]]);
  calls.length = 0;
  await input([{ type: 'text', text: 'hola', enter: true }, { type: 'keys', keys: 'ctrl+z' }, { type: 'scroll', delta: -99, x: 0, y: 0 }]);
  assert.deepStrictEqual(calls, [['type', 'hola', true], ['keys', '17+90'], ['mouse_move', 0], ['scroll', -30]]);
  await assert.rejects(input({ type: 'volar', x: 0, y: 0 }), /desconocido/);
  await input({ type: 'keys', keys: 'esc' });
  assert.deepStrictEqual(await frame({}), { same: true });
  console.log('OK remote-control.js');
})();
