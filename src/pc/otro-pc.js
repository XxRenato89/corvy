#!/usr/bin/env node
/**
 * Corvy — Pedirle algo al Corvy de otro PC (el del trabajo, el de la casa…) y traer su respuesta.
 * Cada PC tiene su propio Corvy completo: este solo le pasa el pedido por su API, en un chat fijo
 * «Pedidos desde <este PC>», y espera a que termine. Los PC vinculados están en data/pcs.json (src/server/pcs.js).
 *
 *   node src/pc/otro-pc.js list                         PC vinculados y si responden
 *   node src/pc/otro-pc.js "<pc>" "<pedido>" [--timeout 600]
 *
 * Autotest: node src/pc/otro-pc.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const pcsModule = require('../server/pcs');

const ROOT = path.join(__dirname, '..', '..');
const CHATS_FILE = path.join(ROOT, 'data', 'otro-pc-chats.json');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function pcsStore() {
  return process.env.CORVY_PCS_FILE ? pcsModule.create(process.env.CORVY_PCS_FILE) : pcsModule;
}

/** Busca un PC por nombre: exacto, luego que empiece o contenga ("trabajo" → "PC del trabajo"). */
function findPc(list, name) {
  const q = norm(name).replace(/^(el |la )?(pc|computador|notebook) (del?|de la) /, '');
  if (!q) return null;
  return list.find((p) => norm(p.name) === q)
    || list.find((p) => norm(p.name).startsWith(q))
    || list.find((p) => norm(p.name).includes(q) || q.includes(norm(p.name)))
    || null;
}

function readChats() {
  try { return JSON.parse(fs.readFileSync(CHATS_FILE, 'utf8')) || {}; } catch { return {}; }
}
function saveChat(pcId, chatId) {
  const all = readChats();
  all[pcId] = chatId;
  fs.mkdirSync(path.dirname(CHATS_FILE), { recursive: true });
  fs.writeFileSync(CHATS_FILE, JSON.stringify(all, null, 2));
}

async function call(pc, pathname, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const r = await fetch(`${pc.url}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-corvy-token': pc.token },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error(`${pc.name} rechazó el acceso: vuelve a vincularlo con su enlace nuevo.`);
  return { status: r.status, data };
}

/** Lista los PC vinculados y si responden ahora (consulta ligera, 4 s máximo cada uno). */
async function listPcs() {
  const list = pcsStore().list();
  return Promise.all(list.map(async (pc) => {
    try {
      const { status } = await call(pc, '/api/pcs', { timeoutMs: 4000 });
      return { id: pc.id, name: pc.name, url: pc.url, online: status === 200 };
    } catch (e) {
      return { id: pc.id, name: pc.name, url: pc.url, online: false, error: /rechaz/.test(e.message) ? e.message : 'no responde' };
    }
  }));
}

async function ensureChat(pc) {
  const known = readChats()[pc.id];
  if (known) {
    const { status } = await call(pc, `/api/chat/thread?id=${encodeURIComponent(known)}`).catch(() => ({ status: 0 }));
    if (status === 200) return known;
  }
  const self = process.env.CORVY_PC_NAME || os.hostname();
  const { data } = await call(pc, '/api/chat/thread', { method: 'POST', body: { action: 'create', title: `Pedidos desde ${self}` } });
  const id = data?.chat?.id;
  if (!id) throw new Error(`${pc.name} no creó el chat: ${data?.message || 'respuesta inesperada'}`);
  saveChat(pc.id, id);
  return id;
}

/**
 * Le pasa el pedido al Corvy del otro PC y espera la respuesta (por defecto hasta 10 minutos).
 * Devuelve { pc, text, status, task, actions, files, chatId }.
 */
async function ask(pcName, text, { timeoutMs = 10 * 60 * 1000, pollMs = 1500 } = {}) {
  const list = pcsStore().list();
  if (!list.length) throw new Error('No hay otros PC vinculados. Vincúlalos en el selector de PC del panel o instala Corvy desde un Mini-Corvy.');
  const pc = findPc(list, pcName);
  if (!pc) throw new Error(`No tengo un PC llamado "${pcName}". Vinculados: ${list.map((p) => p.name).join(', ')}.`);
  if (!String(text || '').trim()) throw new Error('Falta el pedido.');
  let chatId;
  try {
    chatId = await ensureChat(pc);
  } catch (e) {
    throw new Error(/rechaz/.test(e.message) ? e.message : `${pc.name} no responde (${e.name === 'TimeoutError' ? 'sin respuesta' : e.message}). ¿Está encendido y con Corvy abierto?`);
  }
  const { data: sent } = await call(pc, '/api/chat/send', { method: 'POST', body: { chatId, value: String(text) } });
  if (!sent?.jobId) {
    // Respuestas inmediatas (atajos) llegan sin tarea.
    if (sent?.message || sent?.text) return { pc: pc.name, text: sent.message || sent.text, status: 'done', chatId };
    throw new Error(`${pc.name} no aceptó el pedido: ${sent?.message || 'respuesta inesperada'}`);
  }
  const deadline = Date.now() + timeoutMs;
  let job = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    const { status, data } = await call(pc, `/api/chat/job?id=${encodeURIComponent(sent.jobId)}`).catch(() => ({ status: 0 }));
    if (status !== 200) continue;
    job = data;
    if (job.status !== 'running' && job.status !== 'queued') break;
  }
  if (!job || job.status === 'running' || job.status === 'queued') {
    return { pc: pc.name, text: `${pc.name} sigue trabajando en esto; la respuesta quedará en su chat «Pedidos desde…».`, status: 'running', chatId };
  }
  return {
    pc: pc.name,
    text: String(job.message || job.error || '').trim(),
    status: job.status,
    task: job.task,
    actions: job.actions || [],
    files: job.files || [],
    chatId
  };
}

module.exports = { ask, listPcs, findPc };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const args = [];
  let timeoutMs;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--timeout') timeoutMs = Number(argv[++i]) * 1000;
    else args.push(argv[i]);
  }
  (async () => {
    if (args[0] === 'test') {
      const assert = require('assert');
      const list = [{ id: 'a', name: 'Trabajo' }, { id: 'b', name: 'Notebook Casa' }, { id: 'c', name: 'Mini' }];
      assert.strictEqual(findPc(list, 'trabajo').id, 'a');
      assert.strictEqual(findPc(list, 'el pc del trabajo').id, 'a');
      assert.strictEqual(findPc(list, 'notebook casa').id, 'b');
      assert.strictEqual(findPc(list, 'casa').id, 'b');
      assert.strictEqual(findPc(list, 'MINI').id, 'c');
      assert.strictEqual(findPc(list, 'oficina'), null);
      console.log('OK otro-pc.js');
      return;
    }
    if (!args.length || args[0] === 'list') {
      const l = await listPcs();
      if (!l.length) return console.log('No hay otros PC vinculados.');
      for (const p of l) console.log(`${p.online ? '●' : '○'} ${p.name} — ${p.online ? 'responde' : (p.error || 'no responde')}`);
      return;
    }
    const [pc, ...rest] = args;
    const r = await ask(pc, rest.join(' '), timeoutMs ? { timeoutMs } : {});
    console.log(`RESPUESTA DE ${r.pc}${r.status && r.status !== 'done' ? ` (${r.status})` : ''}:`);
    console.log(r.text || '(sin texto)');
    if (r.files?.length) console.log(`Archivos en ${r.pc} (no están en este PC): ${r.files.join(', ')}`);
  })().catch((e) => {
    console.error('ERROR:', e.message);
    process.exit(1);
  });
}
