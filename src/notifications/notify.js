/**
 * Corvy — Buzón de avisos del panel (reemplaza los mensajes de Telegram).
 * Rutinas, alertas de GPU, correos nuevos y propuestas de Corvy llegan aquí y el panel los muestra.
 *   data/notifications.jsonl   una línea JSON por aviso: { id, t, kind, title, body, read }
 * Autotest: node src/notify.js
 */
const fs = require('fs');
const path = require('path');

let FILE = path.join(__dirname, '..', '..', 'data', 'notifications.jsonl');
const MAX = 300;

function readAll() {
  try {
    return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

function writeAll(list) {
  fs.writeFileSync(FILE, list.slice(-MAX).map((n) => JSON.stringify(n)).join('\n') + (list.length ? '\n' : ''), 'utf8');
}

const listeners = new Set();
function onAdd(fn) {
  if (typeof fn === 'function') listeners.add(fn);
  return () => listeners.delete(fn);
}

// kind: routine | alert | mail | idea | system
// actions (opcional): { "Listo": { type: 'task.done', id }, … }: botones del aviso en el celular.
// meta (opcional): datos estructurados para avisos interactivos (ej. LoL champ select).
function add(kind, title, body = '', { actions, meta } = {}) {
  const n = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, t: new Date().toISOString(), kind, title: String(title).slice(0, 200), body: String(body).slice(0, 4000), read: false, ...(actions ? { actions } : {}), ...(meta && typeof meta === 'object' ? { meta } : {}) };
  fs.appendFileSync(FILE, JSON.stringify(n) + '\n', 'utf8');
  for (const fn of listeners) { try { fn(n); } catch {} }
  return n;
}

const list = (limit = 50) => readAll().slice(-limit).reverse();
const unread = () => readAll().filter((n) => !n.read).length;

function markRead(ids = null) {
  const set = ids ? new Set(ids) : null;
  writeAll(readAll().map((n) => (!set || set.has(n.id) ? { ...n, read: true } : n)));
}

function clear() { writeAll([]); }

function remove(ids) {
  const set = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  if (!set.size) return 0;
  const all = readAll();
  const kept = all.filter((n) => !set.has(n.id));
  if (kept.length !== all.length) writeAll(kept);
  return all.length - kept.length;
}

module.exports = { add, onAdd, list, unread, markRead, clear, remove, _setFile: (f) => { FILE = f; } };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-notify-')), 'n.jsonl');
  FILE = tmp;
  const a = add('routine', 'Rutina 08:00', 'Resumen listo');
  let pushed = null;
  const off = onAdd((n) => { pushed = n.title; });
  add('alert', 'GPU caliente', '90 °C');
  off();
  assert.strictEqual(pushed, 'GPU caliente');
  assert.strictEqual(unread(), 2);
  assert.strictEqual(list()[0].title, 'GPU caliente', 'el más nuevo primero');
  markRead([a.id]);
  assert.strictEqual(unread(), 1);
  markRead();
  assert.strictEqual(unread(), 0);
  assert.strictEqual(remove([a.id]), 1, 'borra solo el aviso pedido');
  assert.strictEqual(list().length, 1);
  assert.strictEqual(remove(['no-existe']), 0);
  clear();
  assert.strictEqual(list().length, 0);
  console.log('OK notify.js');
}
