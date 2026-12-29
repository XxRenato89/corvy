#!/usr/bin/env node
/**
 * Corvy — Repite una habilidad aprendida mirando, sin IA. Busca cada botón por su nombre (sirve aunque la ventana se
 * haya movido) y solo si no tiene nombre usa el punto relativo a la ventana.
 *
 *   node src/teach/replay.js list
 *   node src/teach/replay.js show <habilidad>
 *   node src/teach/replay.js run <habilidad> [--set nombre="valor"]… [--from N] [--confirm]
 *
 * Se detiene antes de enviar, pagar, publicar o borrar (sigue con --from N --confirm) y si algo no aparece.
 * Autotest: node src/teach/replay.js test
 */
let daemon = require('../pc/pc-daemon');
const { parseHotkey } = require('../pc/pc-ctl');
const store = require('./skill-file');
const { describe } = require('./steps');

const WAIT_MS = 8000;
let pause = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const proc = (s) => norm(s).replace(/\.exe$/, '');

/** Ventana del paso: mismo programa y, si hay varias, la que calza por título; al final la más reciente. */
function pickWindow(list, want) {
  const same = list.filter((w) => proc(w.process) === proc(want.process));
  return same.find((w) => want.title && norm(w.title).includes(norm(want.title))) || same[0] || null;
}

async function untilFound(find, ms = WAIT_MS) {
  const end = Date.now() + ms;
  for (;;) {
    const hit = await find();
    if (hit || Date.now() >= end) return hit;
    await pause(300);
  }
}

async function focusFor(step) {
  const win = await untilFound(async () => pickWindow(await daemon.windows(), step.window));
  if (!win) throw new Error(`no está abierta la ventana de ${step.window.title || step.window.process}`);
  // Traer al frente una ventana que ya está adelante cierra sus menús abiertos: solo si el programa es otro.
  const active = await daemon.call('foreground').catch(() => null);
  if (proc(active?.window?.process ?? active?.process) !== proc(win.process)) { await daemon.focus({ hwnd: win.hwnd }); await pause(250); }
  return pickWindow(await daemon.windows(), step.window) || win;
}

const rectOf = (w) => ({ x: w.x ?? w.rect?.x, y: w.y ?? w.rect?.y, w: w.w ?? w.width ?? w.rect?.w, h: w.h ?? w.height ?? w.rect?.h });
const toPoint = (win, p) => { const r = rectOf(win); if (!(r.w > 0)) throw new Error('no pude ubicar la ventana'); return [Math.round(r.x + r.w * p.x / 100), Math.round(r.y + r.h * p.y / 100)]; };

/** Control por nombre exacto y tipo; si no, por nombre exacto; si no, por nombre parecido y único. */
function matchElement(items, el) {
  const usable = items.filter((i) => !i.disabled);
  const same = usable.filter((i) => norm(i.name) === norm(el.name));
  const near = usable.filter((i) => el.name.length > 3 && norm(i.name).includes(norm(el.name)) && i.type === el.type);
  return same.find((i) => i.type === el.type) || same[0] || (near.length === 1 ? near[0] : null);
}

async function locate(win, step) {
  if (step.el?.name) {
    // Primero el mismo lugar: si el control que hay ahí se llama igual, es ese (cubre los menús que se abren aparte).
    if (step.at) {
      const p = toPoint(win, step.at);
      const seen = await daemon.call('element_at', { x: p[0], y: p[1] }).catch(() => null);
      if (seen?.el?.name && norm(seen.el.name) === norm(step.el.name)) return p;
    }
    const hit = await untilFound(async () => matchElement((await daemon.snapshotUi({ hwnd: win.hwnd, force: true, limit: 400 })).items || [], step.el));
    if (hit) return [hit.x, hit.y];
    // Con nombre conocido no se hace clic a ciegas: en ese punto ahora puede haber otra cosa.
    throw new Error(`no encuentro «${step.el.name}»`);
  }
  return step.at ? toPoint(win, step.at) : null;
}

const check = (r) => { if (r && r.ok === false) throw new Error(r.error || 'el PC no aceptó la acción'); };

async function play(step, values) {
  const win = await focusFor(step);
  if (step.action === 'click') {
    const [x, y] = await locate(win, step);
    check(await daemon.mouseClick(x, y, step.button || 'left', !!step.double));
  } else if (step.action === 'drag') {
    check(await daemon.mousePath({ points: [toPoint(win, step.from), toPoint(win, step.to)], button: step.button || 'left', durationMs: step.ms || 400 }));
  } else if (step.action === 'keys') {
    for (let i = 0; i < (step.times || 1); i++) { check(await daemon.hotkey(parseHotkey(step.keys))); await pause(80); }
  } else {
    const text = values[step.name] ?? step.text;
    if (step.el?.name) {
      const [x, y] = await locate(win, step);
      check(await daemon.mouseClick(x, y));
      await pause(120);
      // Ctrl+A no selecciona en ventanas antiguas; esto sí, en una línea o en varias.
      check(await daemon.hotkey(parseHotkey('ctrl+home')));
      check(await daemon.hotkey(parseHotkey('ctrl+shift+end')));
      await pause(60);
    }
    check(await daemon.keyType(text, { enter: false }));
  }
  await pause(350);
}

/** { ok, done, stoppedAt, reason: 'confirm'|'data'|'error', message } */
async function run(skill, { from = 1, confirm = false, values = {}, onStep = () => {}, cancelled = () => false } = {}) {
  const unknown = Object.keys(values).filter((k) => !skill.steps.some((s) => s.name === k));
  if (unknown.length) return { ok: false, done: 0, stoppedAt: from, reason: 'error', message: `No existe el dato "${unknown[0]}". Los que hay: ${skill.steps.filter((s) => s.name).map((s) => s.name).join(', ') || 'ninguno'}.` };
  const total = skill.steps.length;
  let allowed = confirm; // un "sí" vale para el paso donde se detuvo, no para los que vengan después
  for (let i = from - 1; i < total; i++) {
    const step = skill.steps[i];
    const stop = (reason, message) => ({ ok: false, done: i - from + 1, stoppedAt: i + 1, reason, message });
    if (cancelled()) return stop('stopped', `Detenido antes del paso ${i + 1}.`);
    if (step.sensitive && !allowed) return stop('confirm', `Falta confirmar el paso ${i + 1} de ${total}: ${describe(step)}.`);
    allowed = false;
    if (step.action === 'ask' && values[step.name] === undefined) {
      return stop('data', `Paso ${i + 1} de ${total}: complétalo tú en el PC (${describe(step)}) y sigue desde el paso ${i + 2}.`);
    }
    onStep(i + 1, describe(step));
    try { await play(step, values); } catch (e) { return stop('error', `Paso ${i + 1} de ${total}, ${describe(step)}: ${e.message}.`); }
  }
  return { ok: true, done: total - from + 1, stoppedAt: null, reason: '', message: `Listo: ${skill.title} (${total} pasos).` };
}

module.exports = { run, pickWindow, matchElement };

function parseArgs(argv) {
  const out = { pos: [], values: {}, from: 1, confirm: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--confirm') out.confirm = true;
    else if (argv[i] === '--from') out.from = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (argv[i] === '--set') { const s = argv[++i] || ''; const k = s.indexOf('='); if (k < 1) throw new Error('Usa --set nombre="valor".'); out.values[s.slice(0, k)] = s.slice(k + 1); }
    else out.pos.push(argv[i]);
  }
  return out;
}

async function selftest() {
  const assert = require('assert');
  pause = async () => {};
  const calls = [];
  const win = { hwnd: 7, process: 'app.exe', title: 'Doc - Mi App', x: 100, y: 0, w: 200, h: 100 };
  daemon = {
    windows: async () => [{ hwnd: 1, process: 'otro.exe', title: 'x' }, win], focus: async () => ({ ok: true }),
    call: async (c, a) => (c === 'foreground' ? { process: 'app.exe' } : { ok: true, el: a.x === 110 ? { type: 'MenuItem', name: 'Copiar' } : null }),
    snapshotUi: async () => ({ items: [{ type: 'Button', name: 'Guardar', x: 5, y: 6 }, { type: 'Edit', name: 'Nombre', x: 8, y: 9 }, { type: 'Button', name: 'Enviar', x: 1, y: 1 }] }),
    mouseClick: async (x, y, b = 'left', d = false) => { calls.push(['click', x, y, b, d]); return { ok: true }; },
    mousePath: async (a) => { calls.push(['drag', JSON.stringify(a.points)]); return { ok: true }; },
    hotkey: async (v) => { calls.push(['keys', v.join('+')]); return { ok: true }; },
    keyType: async (t) => { calls.push(['type', t]); return { ok: true }; }
  };
  const window = { process: 'app', title: 'Mi App' };
  const skill = { title: 'Prueba', steps: [
    { action: 'click', window, el: { type: 'Button', name: 'guardar' }, at: { x: 0, y: 0 } },
    { action: 'click', window, el: null, at: { x: 50, y: 50 }, button: 'right' },
    { action: 'text', window, el: { type: 'Edit', name: 'Nombre' }, text: 'Ana', name: 'nombre' },
    { action: 'click', window, el: { type: 'Button', name: 'Enviar' }, at: { x: 0, y: 0 }, sensitive: true },
    { action: 'click', window, el: { type: 'Button', name: 'Enviar' }, at: { x: 0, y: 0 }, sensitive: true },
    { action: 'ask', window, el: { type: 'Edit', name: 'Clave' }, name: 'clave', why: 'dato privado: no se grabó' }
  ] };
  const a = await run(skill, { values: { nombre: 'Luis' } });
  assert.deepStrictEqual([a.ok, a.stoppedAt, a.reason], [false, 4, 'confirm']);
  assert.deepStrictEqual(calls, [['click', 5, 6, 'left', false], ['click', 200, 50, 'right', false], ['click', 8, 9, 'left', false], ['keys', '17+36'], ['keys', '17+16+35'], ['type', 'Luis']]);
  assert.strictEqual((await run(skill, { from: 4, confirm: true })).stoppedAt, 5, 'un sí no autoriza el envío siguiente');
  assert.strictEqual((await run(skill, { from: 5, confirm: true })).reason, 'data');
  assert.match((await run(skill, { values: { x: '1' } })).message, /No existe el dato/);
  calls.length = 0;
  await run({ title: 'x', steps: [{ action: 'click', window, el: { type: 'MenuItem', name: 'Copiar' }, at: { x: 5, y: 10 } }] });
  assert.deepStrictEqual(calls, [['click', 110, 10, 'left', false]], 'el mismo punto, si ahí sigue el mismo control');
  const realNow = Date.now; let t = 0; Date.now = () => (t += 1000);
  const miss = await run({ title: 'x', steps: [{ action: 'click', window, el: { type: 'Button', name: 'Exportar' }, at: { x: 1, y: 1 } }] });
  const gone = await run({ title: 'x', steps: [{ action: 'keys', window: { process: 'nada', title: 'Nada' }, keys: 'esc' }] });
  Date.now = realNow;
  assert.match(miss.message, /no encuentro «Exportar»/);
  assert.match(gone.message, /no está abierta la ventana de Nada/);
  assert.deepStrictEqual(parseArgs(['run', 'x', '--set', 'a=b=c', '--from', '3', '--confirm']), { pos: ['run', 'x'], values: { a: 'b=c' }, from: 3, confirm: true });
  console.log('OK replay.js');
}

if (require.main === module) (async () => {
  if (process.argv[2] === 'test') return selftest();
  const args = parseArgs(process.argv.slice(2));
  const [cmd, name] = args.pos;
  if (cmd === 'list') { const all = store.list(); console.log(all.map((s) => `${s.name}: ${s.title} (${s.steps.length} pasos)`).join('\n') || 'Todavía no me enseñas nada.'); }
  else if (cmd === 'show') console.log(store.load(name).steps.map((s, i) => `${i + 1}. ${describe(s)}${s.sensitive ? ' [confirmar]' : ''}`).join('\n'));
  else if (cmd === 'run') {
    const r = await run(store.load(name), { ...args, onStep: (n, text) => console.log(`${n}. ${text}`) });
    console.log(r.message);
    process.exitCode = r.ok ? 0 : 2;
  } else console.log('Uso: replay.js list | show <habilidad> | run <habilidad> [--set nombre="valor"] [--from N] [--confirm]');
  daemon.shutdown?.();
  process.exit();
})().catch((e) => { console.error(e.message); process.exit(1); });
