/**
 * Corvy — Pendientes y recordatorios propios (0 tokens). data/tasks.json
 *   "recuérdame en 20 min sacar la ropa" · "recuérdame mañana a las 9 pagar la luz" · "recuérdame el viernes a las 18 llamar a mamá"
 *   "anota pendiente comprar tinta" · "mis pendientes" · "listo 2" / "terminé comprar tinta"
 * Autotest: node src/tasks.js
 */
const fs = require('fs');
const { writeFileAtomic } = require('../lib/atomic-write');
const LOCALE = require('../locale');
const path = require('path');

const TASKS_PATH = path.join(__dirname, '..', '..', 'data', 'tasks.json');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Como norm pero carácter a carácter: mismo largo que el original, para recortar el texto conservando sus tildes.
const normKeep = (s) => [...s].map((c) => (/[¿?¡!]/.test(c) ? ' ' : (c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().charAt(0) || ' '))).join('');
const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, diez: 10, quince: 15, veinte: 20, treinta: 30 };
const DAYS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const HOURS = { una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };
const num = (s) => (/^\d+$/.test(s) ? Number(s) : NUM[s]);

/**
 * Busca una expresión de tiempo en el texto (ya normalizado). Devuelve { due, rest } o null.
 * Horas sin "de la mañana" entre 1 y 7 se entienden de la tarde ("a las 5" = 17:00).
 */
function parseWhen(t, now = new Date(), raw = t) {
  let m;
  const cut = (_, mm) => (raw.slice(0, mm.index) + ' ' + raw.slice(mm.index + mm[0].length)).replace(/\s+/g, ' ').trim();
  if ((m = t.match(/\ben (media hora|(\d+|un|una|dos|tres|cuatro|cinco|diez|quince|veinte|treinta) (minutos?|mins?|horas?|h|dias?))\b/))) {
    const d = new Date(now);
    if (m[1] === 'media hora') d.setMinutes(d.getMinutes() + 30);
    else if (/^m/.test(m[3])) d.setMinutes(d.getMinutes() + num(m[2]));
    else if (/^h/.test(m[3])) d.setHours(d.getHours() + num(m[2]));
    else d.setDate(d.getDate() + num(m[2]));
    return { due: d, rest: cut(t, m) };
  }
  // [hoy|mañana|pasado mañana|el viernes] [a las HH[:MM] [de la mañana|tarde|noche]]
  // Whisper escribe las horas en palabras ("a las nueve y media"): se aceptan ambas formas.
  const re = /\b(?:(hoy|manana|pasado manana|(?:el )?(?:domingo|lunes|martes|miercoles|jueves|viernes|sabado))\s*)?(?:a las? (\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?::(\d{2})| y (media|cuarto))?\s*(?:hrs?|horas)?\s*(de la manana|de la tarde|de la noche|am|pm)?)?/g;
  for (const mm of t.matchAll(re)) {
    if (!mm[1] && !mm[2]) continue;
    const d = new Date(now);
    d.setSeconds(0, 0);
    const day = mm[1] ? mm[1].replace(/^el /, '') : null;
    if (day === 'manana') d.setDate(d.getDate() + 1);
    else if (day === 'pasado manana') d.setDate(d.getDate() + 2);
    else if (day && day !== 'hoy') d.setDate(d.getDate() + (((DAYS[day] - d.getDay()) + 7) % 7 || 7));
    let h = mm[2] ? (HOURS[mm[2]] ?? Number(mm[2])) : 9;
    const mi = mm[3] ? Number(mm[3]) : mm[4] === 'media' ? 30 : mm[4] === 'cuarto' ? 15 : 0;
    if (h > 23 || mi > 59) continue;
    const q = mm[5] || '';
    if (/tarde|noche|pm/.test(q) && h < 12) h += 12;
    else if (!/manana|am/.test(q) && h >= 1 && h <= 7) h += 12;
    d.setHours(h, mi);
    // "a las 9" sin día y ya pasó: es mañana.
    if (!day && d <= now) d.setDate(d.getDate() + 1);
    return { due: d, rest: cut(t, mm) };
  }
  return null;
}

function matchIntent(text, now = new Date()) {
  const raw = String(text || '').normalize('NFC').replace(/^\s*corvy[,:]?\s+/i, '').replace(/[.\s]+$/, '').trim();
  const t = normKeep(raw);
  const tail = (m) => raw.slice(raw.length - m[1].length).trim(); // el grupo final, con sus tildes
  let m;
  if ((m = t.match(/^\s*(?:recuerdame|recordame|acuerdame|avisame)\s+(?:de\s+|que\s+)?(.+)$/)) && !/^cuando /.test(m[1])) {
    const w = parseWhen(m[1], now, tail(m));
    if (!w) return null; // sin hora reconocible: que lo resuelva la IA
    const what = w.rest.replace(/^(que|de|a)\s+/i, '').replace(/[¿?¡!]/g, '').trim();
    if (!what) return null;
    return { type: 'remind', text: cap(what), due: w.due };
  }
  const tt = t.trim();
  if ((m = tt.match(/^(?:anota|agrega|apunta)(?: como| un| a mis)? pendientes?:?\s+(.{2,200})$/) || tt.match(/^pendiente:\s*(.{2,200})$/))) return { type: 'add', text: cap(tail(m)) };
  if (/^(mis pendientes|que tengo pendiente|ver pendientes|lista de pendientes)$/.test(tt)) return { type: 'list' };
  if ((m = tt.match(/^(?:listo|hecho|completa|completado|ya hice|marca)(?: el)?(?: pendiente)? (\d{1,2})$/))) return { type: 'done', index: Number(m[1]) };
  if ((m = tt.match(/^(?:termine|ya termine|ya hice|hice) (.{3,120})$/))) return { type: 'done', match: m[1] };
  return null;
}

const load = () => { try { const l = JSON.parse(fs.readFileSync(TASKS_PATH, 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
const save = (list) => writeFileAtomic(TASKS_PATH, JSON.stringify(list, null, 2), 'utf8');
const open = (list = load()) => list.filter((x) => !x.done).sort((a, b) => (a.due || '9') .localeCompare(b.due || '9'));

function add(text, due = null) {
  const list = load();
  const item = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, text: String(text).slice(0, 200), due: due ? new Date(due).toISOString() : null, done: false, createdAt: new Date().toISOString() };
  list.push(item);
  save(list);
  return item;
}

function complete(id) {
  const list = load();
  const it = list.find((x) => x.id === id);
  if (!it) return null;
  it.done = true;
  it.doneAt = new Date().toISOString();
  // Los hechos hace más de 30 días se olvidan.
  save(list.filter((x) => !x.done || Date.now() - Date.parse(x.doneAt) < 30 * 86400000));
  return it;
}

const remove = (id) => save(load().filter((x) => x.id !== id));

const fmtDue = (iso, now = new Date()) => {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  return days === 0 ? `hoy ${hm}` : days === 1 ? `mañana ${hm}` : `${d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric' })} ${hm}`;
};

/** Recordatorios que vencieron y aún no se avisaron; los marca como avisados. */
function takeDue(now = new Date()) {
  const list = load();
  const due = list.filter((x) => !x.done && x.due && !x.sentAt && Date.parse(x.due) <= now.getTime());
  if (!due.length) return [];
  for (const x of due) x.sentAt = now.toISOString();
  save(list);
  return due;
}

function apply(intent, now = new Date()) {
  if (intent.type === 'remind') { const it = add(intent.text, intent.due); return `Te lo recuerdo ${fmtDue(it.due, now)}: ${it.text}.`; }
  if (intent.type === 'add') { add(intent.text); return `Anotado en pendientes: ${intent.text}.`; }
  const list = open();
  if (intent.type === 'list') {
    return list.length ? `Tus pendientes:\n${list.map((x, i) => `• ${i + 1}. ${x.text}${x.due ? ` (${fmtDue(x.due, now)})` : ''}`).join('\n')}` : 'No tienes pendientes.';
  }
  if (intent.type === 'done') {
    const it = intent.index ? list[intent.index - 1] : list.find((x) => norm(x.text).includes(norm(intent.match)) || norm(intent.match).includes(norm(x.text)));
    if (!it) return intent.index ? `No tengo el pendiente ${intent.index}.` : 'No encontré ese pendiente.';
    complete(it.id);
    return `Hecho: ${it.text}.`;
  }
  return null;
}

module.exports = { TASKS_PATH, matchIntent, parseWhen, apply, load, open, add, complete, remove, takeDue, fmtDue };

if (require.main === module) {
  const assert = require('assert');
  const now = new Date(2026, 10, 16, 10, 0); // lunes 10:00
  const r = (s) => { const x = matchIntent(s, now); return x && [x.type, x.text, x.due && `${x.due.getDate()} ${x.due.getHours()}:${String(x.due.getMinutes()).padStart(2, '0')}`]; };
  assert.deepStrictEqual(r('Recuérdame en 20 min sacar la ropa'), ['remind', 'Sacar la ropa', '16 10:20']);
  assert.deepStrictEqual(r('recuérdame mañana a las 9 pagar la luz'), ['remind', 'Pagar la luz', '17 9:00']);
  assert.deepStrictEqual(r('recuerdame pagar la luz mañana a las 9:30'), ['remind', 'Pagar la luz', '17 9:30']);
  assert.deepStrictEqual(r('recuérdame a las 5 llamar a mamá'), ['remind', 'Llamar a mamá', '16 17:00']);
  assert.deepStrictEqual(r('recuérdame a las 8 de la mañana el control'), ['remind', 'El control', '17 8:00']);
  assert.deepStrictEqual(r('recuérdame el viernes a las 18 entregar informe'), ['remind', 'Entregar informe', '20 18:00']);
  assert.deepStrictEqual(r('recuérdame en una hora que revise el horno'), ['remind', 'Revise el horno', '16 11:00']);
  assert.deepStrictEqual(r('Recuérdame mañana a las nueve y media pagar la luz.'), ['remind', 'Pagar la luz', '17 9:30']);
  assert.strictEqual(matchIntent('recuérdame pagar la luz', now), null, 'sin hora: va a la IA');
  assert.strictEqual(matchIntent('avísame cuando termine la descarga', now), null, 'eso es watch.js');
  assert.deepStrictEqual(matchIntent('anota pendiente comprar tinta'), { type: 'add', text: 'Comprar tinta' });
  assert.deepStrictEqual(matchIntent('¿Mis pendientes?'), { type: 'list' });
  assert.deepStrictEqual(matchIntent('listo 2'), { type: 'done', index: 2 });
  console.log('OK tasks.js');
}
