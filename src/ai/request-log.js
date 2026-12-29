/**
 * Corvy — Registro por pedido: qué hizo cada tarea, en orden (comandos, archivos, capturas, modelo y consumo).
 * De aquí salen la línea de tiempo del panel y el «deshacer» de un pedido completo (checkpoint.js).
 *   data/requests/<id>.jsonl    un evento por línea
 *   data/requests/active.json   pedidos en curso: la guardia (otro proceso) sabe así a cuál pertenece cada acción
 * Autotest: node src/ai/request-log.js test
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

let DIR = path.join(__dirname, '..', '..', 'data', 'requests');
const KEEP_DAYS = 14;
const MAX_REQUESTS = 300;
const MAX_EVENTS = 500;
const IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i;

const validId = (id) => /^[\w-]{1,60}$/.test(String(id || ''));
const fileOf = (id) => {
  if (!validId(id)) throw new Error('Pedido inválido.');
  return path.join(DIR, `${id}.jsonl`);
};
const activeFile = () => path.join(DIR, 'active.json');
const readActive = () => { try { return JSON.parse(fs.readFileSync(activeFile(), 'utf8')) || []; } catch { return []; } };
const writeActive = (list) => { fs.mkdirSync(DIR, { recursive: true }); writeFileAtomic(activeFile(), JSON.stringify(list), 'utf8'); };
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 4000);

// Lo que no debe quedar escrito aunque venga en un comando.
const REDACT = [
  /\b(authorization\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"']+/gi,
  /\b((?:[\w-]*(?:token|password|passwd|secret|api[_-]?key|contrase\S*|clave))["']?\s*[:=]\s*["']?)[^\s"'&;]{4,}/gi,
  /(--?(?:token|password|passwd|secret|api-?key|pass)\s+["']?)[^\s"']{4,}/gi,
  /(\/\/[^/\s:@]+:)[^@\s]+(?=@)/g
];
const KEYLIKE = /\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|xox[abp]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+)/g;
const redact = (s) => REDACT.reduce((t, re) => t.replace(re, '$1•••'), String(s || '')).replace(KEYLIKE, '•••');

function add(id, event) {
  if (!validId(id)) return;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(fileOf(id), JSON.stringify({ t: Date.now(), ...event }) + '\n', 'utf8');
  } catch {}
}

function start({ id, chatId = null, title = '', engine = '' }) {
  writeActive([...readActive().filter((a) => a.id !== id), { id, chatId, text: norm(title), startedAt: Date.now(), pid: process.pid }]);
  add(id, { type: 'start', chatId, title: redact(norm(title)).slice(0, 300), engine });
  prune();
}

function finish(id, { status = 'done', ms = 0, engine = '' } = {}) {
  writeActive(readActive().filter((a) => a.id !== id));
  add(id, { type: 'end', status, ms, engine });
}

/** Al arrancar Corvy no puede haber nada en curso: lo que quedó anotado es de un corte. */
function resetActive() {
  for (const a of readActive()) add(a.id, { type: 'end', status: 'interrupted', ms: Date.now() - a.startedAt });
  writeActive([]);
}

/** Pedido en curso al que pertenece una orden: el del mismo texto; si hay uno solo, ese; si no, el más reciente. */
function findActive(order) {
  const list = readActive();
  if (list.length < 2) return list[0] || null;
  const text = norm(order);
  return list.find((a) => a.text === text)
    || (text && list.find((a) => a.text.includes(text) || text.includes(a.text)))
    || list.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
}

/** Herramienta del modelo → evento de la línea de tiempo. */
function toolEvent(name, { detail = '', command = '', file = '' } = {}) {
  const n = String(name || '');
  if (command) {
    const text = redact(command).replace(/\s+/g, ' ').trim().slice(0, 600);
    const kind = /browser-ctl(\.js)?\b/i.test(command) ? 'browser' : /pc-ctl(\.js)?\b|launcher(\.js)?\b/i.test(command) ? 'pc' : /agents(\.js)?["']?\s/i.test(command) ? 'agent' : 'command';
    return { type: kind, text };
  }
  if (file) {
    if (IMAGE.test(file) && !/write|edit/i.test(n)) return { type: 'screenshot', path: file };
    return { type: /write|edit|replace|create/i.test(n) ? 'edit' : 'read', path: file };
  }
  return { type: /search|query|web|url/i.test(n) ? 'search' : 'tool', text: redact(detail || n).slice(0, 300), tool: n };
}

function read(id) {
  let lines = [];
  try { lines = fs.readFileSync(fileOf(id), 'utf8').split('\n').filter(Boolean); } catch { return null; }
  const events = [];
  for (const l of lines.slice(-MAX_EVENTS - 2)) try { events.push(JSON.parse(l)); } catch {}
  return summarize(id, events);
}

function summarize(id, events) {
  const first = events.find((e) => e.type === 'start') || {};
  const ends = events.filter((e) => e.type === 'end');
  const end = ends[ends.length - 1] || null;
  const usage = events.filter((e) => e.type === 'usage').reduce((a, u) => ({
    in: a.in + (u.in || 0), out: a.out + (u.out || 0), cache: a.cache + (u.cache || 0), models: [...new Set([...a.models, u.model].filter(Boolean))]
  }), { in: 0, out: 0, cache: 0, models: [] });
  // El mismo paso repetido seguido se junta con su cuenta.
  const steps = [];
  for (const e of events) {
    if (e.type === 'start' || e.type === 'end' || e.type === 'usage') continue;
    const prev = steps[steps.length - 1];
    if (prev && prev.type === e.type && prev.text === e.text && prev.path === e.path) { prev.count = (prev.count || 1) + 1; continue; }
    steps.push({ ...e });
  }
  return {
    id, chatId: first.chatId || null, title: first.title || '', startedAt: first.t || events[0]?.t || 0,
    status: end ? end.status : 'running', ms: end ? end.ms : Date.now() - (first.t || Date.now()), engine: end?.engine || first.engine || '', usage, steps
  };
}

function ids() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ id: f.slice(0, -6), at: fs.statSync(path.join(DIR, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  } catch { return []; }
}

const list = ({ limit = 20 } = {}) => ids().slice(0, limit).map((x) => read(x.id)).filter(Boolean).map(({ steps, ...r }) => ({ ...r, total: steps.length }));

function prune(now = Date.now()) {
  ids().forEach((x, i) => { if (i >= MAX_REQUESTS || now - x.at > KEEP_DAYS * 864e5) try { fs.unlinkSync(fileOf(x.id)); } catch {} });
}

module.exports = { start, add, finish, read, list, findActive, readActive, resetActive, toolEvent, redact, validId, _setDir: (d) => { DIR = d; } };

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-requests-'));
  DIR = tmp;
  start({ id: 'j1-a', chatId: 'c1', title: 'arregla  el título', engine: 'x' });
  assert.strictEqual(findActive('otra cosa').id, 'j1-a', 'con uno solo en curso, es ese');
  start({ id: 'j2-b', chatId: 'c2', title: 'crea un logo' });
  assert.strictEqual(findActive('arregla el título').id, 'j1-a');
  assert.strictEqual(findActive('algo de un ayudante').id, 'j2-b', 'sin calce, el más reciente');
  add('j1-a', toolEvent('run_command', { command: 'node a.js --token abcdef123' }));
  add('j1-a', toolEvent('run_command', { command: 'node a.js --token abcdef123' }));
  add('j1-a', toolEvent('read_file', { file: 'C:\\x\\captura.png' }));
  add('j1-a', toolEvent('edit_file', { file: 'C:\\x\\a.js' }));
  add('j1-a', { type: 'usage', model: 'm', in: 10, out: 5 });
  add('j1-a', { type: 'usage', model: 'm', in: 1, out: 1 });
  finish('j1-a', { ms: 1200, engine: 'y' });
  const r = read('j1-a');
  assert.deepStrictEqual(r.steps.map((s) => [s.type, s.count || 1]), [['command', 2], ['screenshot', 1], ['edit', 1]]);
  assert.ok(!JSON.stringify(r).includes('abcdef123'), 'no guarda claves');
  assert.deepStrictEqual([r.status, r.engine, r.usage.in, r.usage.models], ['done', 'y', 11, ['m']]);
  assert.strictEqual(redact('Authorization: Bearer abc.def'), 'Authorization: Bearer •••');
  assert.strictEqual(redact('git log --oneline'), 'git log --oneline');
  assert.strictEqual(toolEvent('run_command', { command: 'node "C:\\c\\src\\browser\\browser-ctl.js" open https://a.cl' }).type, 'browser');
  assert.strictEqual(read('nada'), null);
  assert.throws(() => fileOf('..\\x'));
  resetActive();
  assert.strictEqual(read('j2-b').status, 'interrupted');
  assert.deepStrictEqual(readActive(), []);
  assert.strictEqual(list().length, 2);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK request-log.js');
}
