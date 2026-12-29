/**
 * Corvy — Aprender mirando: de lo grabado (clics, atajos, textos) a pasos que se entienden y se pueden repetir.
 * Es puro: no toca el PC. Autotest: node src/teach/steps.js
 */
// Pasos que no se repiten solos: envían, pagan, publican o borran.
const SENSITIVE = /(^|[^\p{L}])(env[ií]a(r|lo)?|enviar|send|submit|publica(r)?|publish|post|pagar?|pay|compra(r)?|buy|checkout|transferir|transfer|elimina(r)?|borra(r)?|delete|remove|desinstalar|uninstall|formatear|confirma(r)?|confirm|firma(r)?|sign)(?![\p{L}])/iu;
const DOUBLE_MS = 550;
const NEAR = 8;
const TYPES = { Button: 'botón', Edit: 'campo', TabItem: 'pestaña', MenuItem: 'menú', ListItem: 'elemento', CheckBox: 'casilla', RadioButton: 'opción', ComboBox: 'lista', Hyperlink: 'enlace', TreeItem: 'elemento', SplitButton: 'botón' };
const BROWSERS = /^(chrome|brave|msedge|firefox|opera|vivaldi)$/i;

const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const cleanProcess = (p) => String(p || '').replace(/\.exe$/i, '');
const pct = (v, start, size) => Math.round(((v - start) / Math.max(1, size)) * 1000) / 10;
const at = (e, x, y) => ({ x: pct(x, e.window.x, e.window.w), y: pct(y, e.window.y, e.window.h) });
/** Título sin lo que cambia de un día a otro (nombre del archivo, contador de avisos): lo último suele ser el programa. */
const appTitle = (t) => String(t || '').split(/\s[-–—|]\s/).pop().replace(/^\(\d+\)\s*/, '').trim().slice(0, 60);
const isCorvy = (w) => /corvyOS/i.test(w?.title || '') || /corvy-daemon/i.test(w?.process || '');

function toSteps(events) {
  let list = events.filter((e) => e.window && e.window.w > 0);
  // Los clics en el panel para empezar o terminar la grabación no son parte de la tarea.
  while (list.length && isCorvy(list[0].window)) list = list.slice(1);
  while (list.length && isCorvy(list[list.length - 1].window)) list = list.slice(0, -1);

  const steps = [];
  let last = null;
  for (const e of list) {
    const win = { process: cleanProcess(e.window.process), title: appTitle(e.window.title) };
    const prev = steps[steps.length - 1];
    if (e.kind === 'click') {
      if (prev?.action === 'click' && last?.kind === 'click' && e.t - last.t < DOUBLE_MS && Math.abs(e.x - last.x) < NEAR && Math.abs(e.y - last.y) < NEAR && prev.button === e.button) {
        prev.double = true;
        last = e;
        continue;
      }
      steps.push({ action: 'click', button: e.button, window: win, el: e.el || null, at: at(e, e.x, e.y) });
    } else if (e.kind === 'drag') {
      steps.push({ action: 'drag', button: e.button, window: win, from: at(e, e.x, e.y), to: at(e, e.x2, e.y2), ms: Math.min(3000, Math.max(200, e.ms || 400)) });
    } else if (e.kind === 'text') {
      steps.push({ action: 'text', window: win, el: e.el || null, text: e.text });
    } else if (e.kind === 'secret') {
      steps.push({ action: 'ask', window: win, el: e.el || null, why: 'dato privado: no se grabó' });
    } else if (e.kind === 'typing') {
      steps.push({ action: 'ask', window: win, el: null, why: 'aquí se escribe un texto que no se pudo leer' });
    } else if (e.kind === 'key') {
      if (prev?.action === 'keys' && prev.keys === e.keys && prev.window.process === win.process) { prev.times = (prev.times || 1) + 1; last = e; continue; }
      steps.push({ action: 'keys', window: win, keys: e.keys });
    }
    last = e;
  }
  return named(steps.map((s, i) => ({ ...s, sensitive: isSensitive(s, steps[i - 1]) || undefined })));
}

/** Envía, paga, borra… También Enter justo después de escribir en un navegador o chat, que suele enviar. */
function isSensitive(s, prev) {
  if (s.action === 'click') return SENSITIVE.test(s.el?.name || '');
  if (s.action !== 'keys') return false;
  if (/^(shift\+)?delete$|^alt\+f4$/.test(s.keys)) return true;
  const chat = /whatsapp|telegram|discord|slack|teams|outlook|messenger/i;
  return /^(ctrl\+)?enter$/.test(s.keys) && ['text', 'ask'].includes(prev?.action) && (chat.test(`${s.window.process} ${s.window.title}`) || /mensaje|message|comentario|comment/i.test(prev.el?.name || ''));
}

/** Cada texto escrito recibe un nombre, para poder cambiarlo al repetir. */
function named(steps) {
  const used = new Set();
  return steps.map((s) => {
    if (s.action !== 'text' && s.action !== 'ask') return s;
    const base = slug(s.el?.name) || (s.action === 'ask' ? 'dato' : 'texto');
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
    used.add(name);
    return { ...s, name };
  });
}

function describe(s) {
  const where = s.el?.name ? `${TYPES[s.el.type] || 'control'} «${s.el.name}»` : s.at ? `el punto ${s.at.x}%, ${s.at.y}%` : '';
  if (s.action === 'click') return `${s.double ? 'Doble clic' : s.button === 'right' ? 'Clic derecho' : s.button === 'middle' ? 'Clic central' : 'Clic'} en ${where}`;
  if (s.action === 'drag') return `Arrastrar de ${s.from.x}%, ${s.from.y}% a ${s.to.x}%, ${s.to.y}%`;
  if (s.action === 'text') return `Escribir «${s.text.length > 80 ? `${s.text.slice(0, 80)}…` : s.text}»${s.el?.name ? ` en ${s.el.name}` : ''}`;
  if (s.action === 'ask') return `Escribir ${s.el?.name ? `«${s.el.name}»` : 'el texto'} (${s.why})`;
  return `Tecla ${s.keys}${s.times > 1 ? ` ×${s.times}` : ''}`;
}

const programs = (steps) => [...new Set(steps.map((s) => (BROWSERS.test(s.window.process) ? 'navegador' : s.window.title || s.window.process)).filter(Boolean))];

module.exports = { toSteps, describe, programs, slug, isSensitive, SENSITIVE };

if (require.main === module) {
  const assert = require('assert');
  const w = (process, title) => ({ process, title, x: 100, y: 100, w: 1000, h: 500 });
  const note = w('notepad.exe', 'sin título: Bloc de notas');
  const mail = w('chrome.exe', '(3) Formulario - Mi sitio - Google Chrome');
  const panel = w('chrome.exe', 'corvyOS');
  const steps = toSteps([
    { t: 1, kind: 'click', button: 'left', x: 110, y: 110, window: panel, el: { type: 'Button', name: 'Empezar' } },
    { t: 100, kind: 'click', button: 'left', x: 600, y: 350, window: note, el: null },
    { t: 300, kind: 'click', button: 'left', x: 602, y: 351, window: note, el: null },
    { t: 2000, kind: 'text', text: 'Ana', el: { type: 'Edit', name: 'Nombre' }, window: mail },
    { t: 2500, kind: 'text', text: 'Pérez', el: { type: 'Edit', name: 'Nombre' }, window: mail },
    { t: 3000, kind: 'secret', el: { type: 'Edit', name: 'Contraseña' }, window: mail },
    { t: 3100, kind: 'key', keys: 'tab', window: mail }, { t: 3200, kind: 'key', keys: 'tab', window: mail },
    { t: 4000, kind: 'drag', button: 'left', x: 100, y: 100, x2: 1100, y2: 600, ms: 50, window: note },
    { t: 5000, kind: 'click', button: 'left', x: 200, y: 200, window: mail, el: { type: 'Button', name: 'Enviar' } },
    { t: 9000, kind: 'click', button: 'left', x: 110, y: 110, window: panel, el: { type: 'Button', name: 'Terminar' } }
  ]);
  assert.deepStrictEqual(steps.map((s) => s.action), ['click', 'text', 'text', 'ask', 'keys', 'drag', 'click']);
  assert.strictEqual(steps[0].double, true);
  assert.deepStrictEqual(steps[0].at, { x: 50, y: 50 });
  assert.deepStrictEqual(steps.filter((s) => s.name).map((s) => s.name), ['nombre', 'nombre-2', 'contrasena']);
  assert.strictEqual(steps[4].times, 2);
  assert.deepStrictEqual([steps[5].from, steps[5].to, steps[5].ms], [{ x: 0, y: 0 }, { x: 100, y: 100 }, 200]);
  assert.strictEqual(steps[6].sensitive, true, '«Enviar» se confirma');
  assert.ok(!SENSITIVE.test('Reenviados') && !SENSITIVE.test('Siguiente') && SENSITIVE.test('Eliminar archivo'));
  assert.strictEqual(isSensitive({ action: 'keys', keys: 'enter', window: { process: 'WhatsApp', title: 'WhatsApp' } }, { action: 'text' }), true);
  assert.strictEqual(isSensitive({ action: 'keys', keys: 'enter', window: { process: 'notepad', title: '' } }, { action: 'text' }), false);
  assert.strictEqual(describe(steps[6]), 'Clic en botón «Enviar»');
  assert.deepStrictEqual(programs(steps), ['sin título: Bloc de notas', 'navegador']);
  console.log('OK steps.js');
}
