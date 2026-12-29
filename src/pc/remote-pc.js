#!/usr/bin/env node
/**
 * Corvy — Pedirle algo al Corvy de otro PC (el del trabajo, el de la casa…) y traer su respuesta.
 * Cada PC tiene su propio Corvy completo: este solo le pasa el pedido por su API, en un chat fijo
 * «Pedidos desde <este PC>», y espera a que termine. Los PC vinculados están en data/pcs.json (src/server/pcs.js).
 *
 *   node src/pc/remote-pc.js list                         PC vinculados y si responden
 *   node src/pc/remote-pc.js "<pc>" "<pedido>" [--timeout 600]
 *
 * Autotest: node src/pc/remote-pc.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const pcsModule = require('../server/pcs');

const ROOT = path.join(__dirname, '..', '..');
const CHATS_FILE = path.join(ROOT, 'data', 'remote-pc-chats.json');
// Nombre anterior del archivo: se conserva la conversación abierta con cada PC.
try { if (!fs.existsSync(CHATS_FILE)) fs.renameSync(path.join(ROOT, 'data', 'otro-pc-chats.json'), CHATS_FILE); } catch {}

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
  writeFileAtomic(CHATS_FILE, JSON.stringify(all, null, 2));
}

async function call(pc, pathname, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const r = await fetch(`${pc.url}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-corvy-token': pc.token, 'x-mini-token': pc.token },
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
      if (status === 200) return { id: pc.id, name: pc.name, url: pc.url, kind: 'corvy', online: true };
      const st = await call(pc, '/api/status', { timeoutMs: 4000 });
      if (st.status === 200 && st.data?.service === 'mini-corvy') {
        return { id: pc.id, name: pc.name, url: pc.url, kind: 'mini-corvy', online: true, extConnected: !!st.data?.ext?.connected };
      }
      return { id: pc.id, name: pc.name, url: pc.url, online: false, error: `HTTP ${st.status}` };
    } catch (e) {
      return { id: pc.id, name: pc.name, url: pc.url, online: false, error: /rechaz/.test(e.message) ? e.message : 'no responde' };
    }
  }));
}

async function execMini(pcName, type, payload = {}, { timeoutMs = 30000 } = {}) {
  const list = pcsStore().list();
  const pc = findPc(list, pcName);
  if (!pc) throw new Error(`No tengo un PC llamado "${pcName}". Vinculados: ${list.map((p) => p.name).join(', ') || '(ninguno)'}.`);
  const { status, data } = await call(pc, '/api/exec', { method: 'POST', body: { type, payload }, timeoutMs });
  if (status >= 400) throw new Error(data?.message || data?.stderr || `HTTP ${status}`);
  return { pc: pc.name, ...data };
}

async function screenshotMini(pcName, outPath, { timeoutMs = 15000 } = {}) {
  const list = pcsStore().list();
  const pc = findPc(list, pcName);
  if (!pc) throw new Error(`No tengo un PC llamado "${pcName}".`);
  const r = await fetch(`${pc.url}/api/screenshot`, {
    headers: { 'x-corvy-token': pc.token, 'x-mini-token': pc.token },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) throw new Error(`${pc.name} devolvió HTTP ${r.status} al tomar captura.`);
  const buf = Buffer.from(await r.arrayBuffer());
  const dest = path.resolve(outPath || path.join(os.homedir(), 'Downloads', 'Corvy', 'Capturas', `remoto-${Date.now()}.png`));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return { pc: pc.name, path: dest, bytes: buf.length };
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

async function isMiniCorvyPc(pc) {
  try {
    const st = await call(pc, '/api/status', { timeoutMs: 4000 });
    return st.status === 200 && st.data?.service === 'mini-corvy';
  } catch {
    return false;
  }
}

async function askMiniFallback(pc, text, { timeoutMs = 30000 } = {}) {
  const n = norm(text);
  const urlMatch = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
  const domainMatch = !urlMatch && String(text || '').match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:cl|com|org|net|io|dev|app|ai|tv|gg)(?:\/[^\s"'<>]*)?)\b/i);
  let type = null;
  let payload = {};
  if (/\b(captura|pantallazo|screenshot|mira la pantalla|ver pantalla)\b/.test(n)) {
    const shot = await screenshotMini(pc.name, null, { timeoutMs });
    return { pc: pc.name, text: `Captura guardada: ${shot.path}`, status: 'done', files: [shot.path], actions: ['screenshot'] };
  }
  if (urlMatch || domainMatch || /\b(abre|abrir|lanza|inicia)\b.*\b(navegador|browser|chrome|brave|edge|google|youtube)\b/.test(n)) {
    type = 'open_url';
    payload = { url: urlMatch ? urlMatch[0] : domainMatch ? `https://${domainMatch[1]}` : (/\byoutube\b/.test(n) ? 'https://www.youtube.com' : 'https://www.google.com') };
  } else if (/^(estado|status)\b|\b(ram|memoria libre|estado del pc|tailscale)\b/.test(n)) {
    type = 'status';
  } else if (/\b(ventanas|windows|que hay abierto)\b/.test(n)) {
    type = 'windows_list';
  } else {
    const sh = String(text || '').match(/^(?:ejecuta|ejecutar|corre|correr|powershell|cmd)\s+(.+)$/i);
    if (sh) {
      type = 'shell';
      payload = { command: sh[1].trim() };
    }
  }
  if (!type) {
    return { pc: pc.name, text: `${pc.name} corre Mini-Corvy (versión anterior). Soporta exec directo (open_url, status, windows_list, shell) y shot.`, status: 'error', actions: [], files: [] };
  }
  const { status, data } = await call(pc, '/api/exec', { method: 'POST', body: { type, payload }, timeoutMs });
  if (status >= 400 || data?.ok === false) {
    throw new Error(data?.stderr || data?.message || `HTTP ${status}`);
  }
  return { pc: pc.name, text: data?.message || data?.stdout || 'Listo.', status: 'done', actions: [type], files: [] };
}

async function askMini(pc, text, { timeoutMs = 30000 } = {}) {
  const { status, data } = await call(pc, '/api/ask', { method: 'POST', body: { text: String(text) }, timeoutMs });
  if (status === 404) return askMiniFallback(pc, text, { timeoutMs });
  if (data?.action === 'screenshot' && data?.ok !== false) {
    const shot = await screenshotMini(pc.name, null, { timeoutMs });
    return { pc: pc.name, text: `Captura guardada: ${shot.path}`, status: 'done', files: [shot.path], actions: ['screenshot'] };
  }
  if (status >= 400 || data?.ok === false) {
    const msg = data?.message || data?.stderr || `HTTP ${status}`;
    if (status === 422 || data?.unsupported) {
      return { pc: pc.name, text: msg, status: 'error', actions: [], files: [] };
    }
    throw new Error(msg);
  }
  return {
    pc: pc.name,
    text: String(data?.message || data?.stdout || 'Listo.').trim(),
    status: 'done',
    actions: [data?.action || 'ask'],
    files: [],
  };
}

async function updateMini(pcName, filePath, { restart = true, timeoutMs = 30000 } = {}) {
  const list = pcsStore().list();
  const pc = findPc(list, pcName);
  if (!pc) throw new Error(`No tengo un PC llamado "${pcName}".`);
  const src = path.resolve(filePath || path.join(ROOT, 'mini-corvy', 'mini-agent.js'));
  const codeBase64 = fs.readFileSync(src).toString('base64');
  const { status, data } = await call(pc, '/api/update', { method: 'POST', body: { codeBase64, restart }, timeoutMs });
  if (status >= 400 || data?.ok === false) throw new Error(data?.message || `HTTP ${status}`);
  return { pc: pc.name, ...data };
}

/**
 * Le pasa el pedido al Corvy del otro PC y espera la respuesta (por defecto hasta 10 minutos).
 * Si el destino corre Mini-Corvy, traduce el pedido a /api/ask o /api/exec sin fallar por falta de /api/chat.
 * Devuelve { pc, text, status, task, actions, files, chatId }.
 */
async function ask(pcName, text, { timeoutMs = 10 * 60 * 1000, pollMs = 1500 } = {}) {
  const list = pcsStore().list();
  if (!list.length) throw new Error('No hay otros PC vinculados. Vincúlalos en el selector de PC del panel o instala Corvy desde un Mini-Corvy.');
  const pc = findPc(list, pcName);
  if (!pc) throw new Error(`No tengo un PC llamado "${pcName}". Vinculados: ${list.map((p) => p.name).join(', ')}.`);
  if (!String(text || '').trim()) throw new Error('Falta el pedido.');
  if (await isMiniCorvyPc(pc)) {
    return askMini(pc, text, { timeoutMs: Math.min(timeoutMs, 60000) });
  }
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

module.exports = { ask, listPcs, findPc, execMini, screenshotMini, updateMini };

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

      const http = require('http');
      const tmpPcs = path.join(os.tmpdir(), `remote-pc-test-${Date.now()}.json`);
      const srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          if (req.url === '/api/status') return res.end(JSON.stringify({ ok: true, service: 'mini-corvy' }));
          if (req.url === '/api/ask') {
            const p = JSON.parse(body || '{}');
            return res.end(JSON.stringify({ ok: true, message: `Mini OK: ${p.text}` }));
          }
          res.statusCode = 404;
          res.end(JSON.stringify({ ok: false, message: 'Ruta no encontrada' }));
        });
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      fs.writeFileSync(tmpPcs, JSON.stringify([{ id: 'm1', name: 'Oficina Digital', url: `http://127.0.0.1:${port}`, token: 'tok-test-1234567890' }]), 'utf8');
      const prevEnv = process.env.CORVY_PCS_FILE;
      process.env.CORVY_PCS_FILE = tmpPcs;
      try {
        const resAsk = await ask('Oficina Digital', 'abre un navegador');
        assert.strictEqual(resAsk.status, 'done');
        assert.strictEqual(resAsk.text, 'Mini OK: abre un navegador');
      } finally {
        if (prevEnv === undefined) delete process.env.CORVY_PCS_FILE;
        else process.env.CORVY_PCS_FILE = prevEnv;
        srv.close();
        try { fs.unlinkSync(tmpPcs); } catch {}
      }

      console.log('OK remote-pc.js');
      return;
    }
    if (!args.length || args[0] === 'list') {
      const l = await listPcs();
      if (!l.length) return console.log('No hay otros PC vinculados.');
      for (const p of l) {
        const extra = p.online ? (p.kind === 'mini-corvy' ? `responde (Mini-Corvy, ext=${p.extConnected ? 'conectada' : 'off'})` : 'responde') : (p.error || 'no responde');
        console.log(`${p.online ? '●' : '○'} ${p.name} — ${extra}`);
      }
      return;
    }
    if (args[0] === 'exec') {
      const [, pc, type, rawPayload] = args;
      const payload = rawPayload ? JSON.parse(rawPayload) : {};
      const r = await execMini(pc, type, payload, timeoutMs ? { timeoutMs } : {});
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    if (args[0] === 'shot') {
      const [, pc, outPath] = args;
      const r = await screenshotMini(pc, outPath, timeoutMs ? { timeoutMs } : {});
      console.log(JSON.stringify(r));
      return;
    }
    if (args[0] === 'update') {
      const [, pc, filePath] = args;
      const r = await updateMini(pc, filePath, timeoutMs ? { timeoutMs } : {});
      console.log(JSON.stringify(r));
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
