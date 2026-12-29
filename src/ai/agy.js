/**
 * Corvy — Puente con Antigravity CLI (agy):
 *   1. Catálogo de modelos dinámico (`agy models`) que recuerda los modelos vistos y los "vigilados"
 *      (p. ej. Carbon) para mostrarlos como no disponibles hasta que aparezcan.
 *   2. Sesiones tibias: un proceso agy por modelo en modo stream-json que queda vivo entre mensajes.
 *      Ahorra ~5 s de arranque por respuesta y entrega el texto en streaming.
 *   3. Estadísticas de uso (tokens y turnos por familia de modelo) leídas de los transcripts de agy.
 * Autotest: node src/agy.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const opencode = require('./opencode');
const os = require('os');
const { spawn, execFile } = require('child_process');

const HOME = os.homedir();
const AGY_BIN = [
  path.join(HOME, '.gemini', 'bin', 'agy.exe'),
  path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'agy', 'bin', 'agy.exe')
].find((p) => fs.existsSync(p)) || path.join(HOME, '.gemini', 'bin', 'agy.exe');
const CLAUDE_CMD = path.join(HOME, 'AppData', 'Roaming', 'npm', 'claude.cmd');
const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const MODELS_PATH = path.join(DATA_DIR, 'models.json');
const USAGE_PATH = path.join(DATA_DIR, 'usage.jsonl');
// agy busca hooks desde su carpeta de trabajo: correr siempre aquí mantiene activa la guardia de Corvy.
const WORK_DIR = path.join(__dirname, '..', '..', 'workspace');
const AGY_ENV = { ...process.env, ...require('../projects/git-auth').gitEnv(), CORVY_AGENT: '1' };
const BRAIN_DIRS = [
  { dir: path.join(HOME, '.gemini', 'antigravity-cli', 'brain'), convDir: path.join(HOME, '.gemini', 'antigravity-cli', 'conversations') },
  { dir: path.join(HOME, '.gemini', 'antigravity', 'brain'), convDir: null }
];
// Cada turno de una sesión tibia relee toda la conversación (casi todo desde caché). Tope bajo = menos tokens semanales.
let sessionMaxTurns = 6;
const setSessionMaxTurns = (n) => { sessionMaxTurns = Math.max(2, Math.min(60, Number(n) || 6)); };
// Una sesión tibia relee todo su historial (incluidas salidas viejas de herramientas) en cada paso: si un turno ya
// cargó más que esto, se cierra al terminar y el siguiente pedido parte liviano con solo el resumen del chat.
const HEAVY_TURN_INPUT = 35000;
// Agente propio de agy: su prompt reemplaza al genérico (que trae skills y plugins) y baja la base
// de ~13,4K a ~8,7K tokens por llamada. Las instrucciones de Corvy viven aquí, no en cada mensaje.
const AGENT_NAME = 'corvy';
const AGENT_PATH = path.join(HOME, '.gemini', 'antigravity-cli', 'agents', `${AGENT_NAME}.md`);
const AGENT_TOOLS = [
  'run_command', 'manage_task', 'read_file', 'write_file', 'edit_file',
  'ask_question', 'search_web', 'invoke_subagent', 'schedule' // cada una viaja en todos los pasos: solo las que usa
];

// Qué hereda el agente. repo_and_org: solo lo de workspace/.agents (skills de Corvy y la guardia de hooks.json), sin los
// complementos de Antigravity del usuario, que sumaban ~9 mil tokens en cada paso. Sin MCP: conectar Google Drive demoraba ~5 s cada arranque
// y casi nunca se usa; lo tiene solo el especialista agents/drive.md (mcp: true).
// No cambiar por inheritCustomizations: false: también baja los tokens, pero apaga la guardia (probado el 2026-12-28).
const agentScope = (mcp = false) => ['inheritScopes: repo_and_org', `inheritMcp: ${mcp}`];

const agentBody = (instructions) => [
  '---',
  `name: ${AGENT_NAME}`,
  'description: Asistente personal Corvy con acceso completo a herramientas, navegador, imágenes, correo, proyectos y hardware del PC.',
  `tools: [${AGENT_TOOLS.join(', ')}]`,
  ...agentScope(),
  '---',
  '',
  String(instructions || '').trim(),
  ''
].join('\n');

function writeAgent(instructions) {
  const body = agentBody(instructions);
  fs.mkdirSync(path.dirname(AGENT_PATH), { recursive: true });
  let prev = '';
  try { prev = fs.readFileSync(AGENT_PATH, 'utf8'); } catch {}
  if (prev !== body) fs.writeFileSync(AGENT_PATH, body, 'utf8');
  return prev !== body;
}
const agentPath = (name) => path.join(path.dirname(AGENT_PATH), `${name}.md`);
// name: agente de agy a usar (por defecto corvy). Los especialistas (src/ai/agents.js) corren en frío con el suyo.
const agentArgs = (name = AGENT_NAME) => (fs.existsSync(agentPath(name)) ? ['--agent', name] : []);

// Cada sesión tibia ocupa ~225 MB: pocas y por poco tiempo.
const SESSION_IDLE_MS = 10 * 60 * 1000;
const SPARE_IDLE_MS = 3 * 60 * 60 * 1000; // sin pedidos en 3 h (de noche), la de reserva también se cierra
const MAX_WARM = 3; // dos conversaciones y una de reserva (~225 MB cada una)

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// ---------------------------------------------------------------------------
// 1. CATÁLOGO DE MODELOS
// ---------------------------------------------------------------------------
const DEFAULT_WATCH = [{ match: 'carbon', label: 'Gemini 4 Carbon' }];

function loadCatalog() {
  const c = readJson(MODELS_PATH, {});
  return { models: c.models || {}, watch: Array.isArray(c.watch) ? c.watch : DEFAULT_WATCH, updatedAt: c.updatedAt || null };
}

function saveCatalog(c) {
  writeFileAtomic(MODELS_PATH, JSON.stringify(c, null, 2), 'utf8');
}

// "Gemini 4 Hydrogen (XHigh)" -> { family: 'Gemini 4 Hydrogen', effort: 'XHigh' }
function splitLabel(label) {
  const m = String(label || '').match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  return m ? { family: m[1].trim(), effort: m[2].trim() } : { family: String(label || '').trim(), effort: '' };
}

function parseModelList(stdout) {
  return String(stdout || '').split(/\r?\n/)
    .map((l) => l.split('\t'))
    .filter((p) => p.length >= 2 && /^[a-z0-9][a-z0-9.\-]+$/i.test(p[0].trim()))
    .map(([id, label]) => ({ id: id.trim(), label: label.trim() }));
}

// Une la lista actual de agy con lo ya visto: nada se borra, solo cambia "available".
function mergeCatalog(catalog, listed, now = new Date().toISOString()) {
  const models = { ...catalog.models };
  for (const id of Object.keys(models)) models[id] = { ...models[id], available: false };
  for (const { id, label } of listed) {
    models[id] = { ...(models[id] || { firstSeen: now }), label, available: true, lastSeen: now };
  }
  return { ...catalog, models, updatedAt: now };
}

function refreshModels() {
  return new Promise((resolve) => {
    execFile(AGY_BIN, ['models'], { timeout: 45000, windowsHide: true }, (err, stdout) => {
      const listed = parseModelList(stdout);
      if (err || !listed.length) return resolve(loadCatalog());
      const merged = mergeCatalog(loadCatalog(), listed);
      try { saveCatalog(merged); } catch {}
      resolve(merged);
    });
  });
}

// Lista para la UI: modelos agy (disponibles y vistos antes) + vigilados aún no publicados.
function catalogView(catalog = loadCatalog()) {
  const out = Object.entries(catalog.models).map(([id, m]) => ({ id, label: m.label, ...splitLabel(m.label), available: !!m.available, source: 'agy' }));
  for (const w of catalog.watch) {
    const found = out.some((m) => m.available && m.id.toLowerCase().includes(String(w.match).toLowerCase()));
    if (!found && !out.some((m) => m.id.toLowerCase().includes(String(w.match).toLowerCase()))) {
      out.push({ id: `watch:${w.match}`, label: w.label, family: w.label, effort: '', available: false, source: 'watch' });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. EJECUCIÓN: sesiones tibias + arranque en frío, ambas en stream-json
// ---------------------------------------------------------------------------
function logUsage(entry) {
  try { fs.appendFileSync(USAGE_PATH, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n', 'utf8'); } catch {}
}

// Interpreta una línea NDJSON de agy y avisa al turno en curso.
function handleEvent(line, turn) {
  let ev;
  try { ev = JSON.parse(line); } catch { return; }
  if (ev.event === 'step_update' && ev.step_update?.step_type === 'agent_response' && ev.step_update.text_delta) {
    turn.text += ev.step_update.text_delta;
    turn.onDelta?.(turn.text);
  } else if (ev.event === 'step_update' && ev.step_update?.step_type === 'tool') {
    const su = ev.step_update;
    const params = su.tool_info?.parameters || {};
    const file = String(params.Path || params.AbsolutePath || params.TargetFile || '').replace(/^"+|"+$/g, '');
    const detail = String(params.CommandLine || file || params.Query || params.query || params.Url || '').replace(/\s+/g, ' ').slice(0, 90);
    // El 4.º dato es el comando completo: con él se arman los atajos sin IA (src/ai/recipes.js).
    // El 5.º, la ruta completa del archivo: con ella se sabe qué cambió (src/ai/self-review.js).
    turn.onTool?.(su.tool_name || 'tool', su.state, detail, String(params.CommandLine || ''), file);
  } else if (ev.event === 'result') {
    turn.done({ ok: ev.result?.status === 'SUCCESS', text: ev.result?.response || turn.text, error: ev.result?.error || '', usage: ev.result?.usage || {}, conversationId: ev.result?.conversation_id });
  }
}

class WarmSession {
  constructor(model, cwd, addDirs) {
    this.model = model;
    this.turns = 0;
    this.busy = false;
    this.lastUsed = Date.now();
    this.turn = null;
    this.primed = false; // ya recibió las instrucciones largas de Corvy
    this.chatId = null; // hilo asociado a esta sesión tibia para no mezclar conversaciones
    this.lastSeq = 0;   // último seq del hilo visto por esta sesión
    this.totals = {}; // agy informa el uso acumulado de la sesión; se resta para obtener el de cada turno
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', model,
      '--dangerously-skip-permissions', '--disable-slash-commands', ...agentArgs(), ...addDirs.flatMap((d) => ['--add-dir', d]), '-p='];
    this.proc = spawn(AGY_BIN, args, { cwd, env: AGY_ENV, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.alive = true;
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line && this.turn) handleEvent(line, this.turn);
      }
    });
    this.proc.stderr.on('data', () => {});
    const die = () => {
      this.alive = false;
      if (this.turn) this.turn.done({ ok: false, text: this.turn.text, error: 'La sesión de agy se cerró', usage: {} });
    };
    this.proc.on('exit', die);
    this.proc.on('error', die);
  }

  send(content, { onDelta, onTool } = {}) {
    this.busy = true;
    this.turns += 1;
    const started = Date.now();
    return new Promise((resolve) => {
      this.turn = {
        text: '', onDelta, onTool,
        done: (r) => {
          if (!this.turn) return;
          this.turn = null;
          this.busy = false;
          this.lastUsed = Date.now();
          const turnUsage = {};
          for (const [k, v] of Object.entries(r.usage || {})) {
            if (typeof v !== 'number') continue;
            turnUsage[k] = Math.max(0, v - (this.totals[k] || 0));
            this.totals[k] = v;
          }
          resolve({ ...r, usage: turnUsage, ms: Date.now() - started });
        }
      };
      try {
        this.proc.stdin.write(JSON.stringify({ event: 'user', message: { content } }) + '\n');
      } catch (e) {
        this.turn.done({ ok: false, text: '', error: e.message, usage: {} });
      }
    });
  }

  kill() {
    this.alive = false;
    try { this.proc.stdin.end(); this.proc.kill(); } catch {}
  }
}

const coldRuns = new Map(); // chatId -> proceso en frío en curso
// Windows corta la línea de comandos en ~32K caracteres: los pedidos largos entran por stdin.
const MAX_ARG_PROMPT = 20000;

function runCold(model, prompt, { cwd, addDirs = [], onDelta, onTool, chatId = null, agent } = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    const viaStdin = prompt.length > MAX_ARG_PROMPT;
    const args = [...(viaStdin ? ['--input-format', 'stream-json'] : []), '--output-format', 'stream-json', '--model', model, '--dangerously-skip-permissions', ...agentArgs(agent),
      '--disable-slash-commands', ...addDirs.flatMap((d) => ['--add-dir', d]), ...(viaStdin ? ['-p='] : ['-p', prompt])];
    const proc = spawn(AGY_BIN, args, { cwd, env: AGY_ENV, windowsHide: true });
    if (chatId) {
      coldRuns.set(chatId, proc);
      proc.on('close', () => { if (coldRuns.get(chatId) === proc) coldRuns.delete(chatId); });
    }
    let buf = '';
    let err = '';
    let finished = false;
    const turn = {
      text: '', onDelta, onTool,
      done: (r) => {
        if (finished) return;
        finished = true;
        if (viaStdin) {
          try { proc.stdin.end(); } catch {}
          setTimeout(() => { try { proc.kill(); } catch {} }, 3000).unref();
        }
        resolve({ ...r, ms: Date.now() - started });
      }
    };
    if (viaStdin) {
      proc.stdin.on('error', () => {});
      proc.stdin.write(`${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`);
    }
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) handleEvent(line, turn);
      }
    });
    proc.stderr.on('data', (d) => { err += d.toString(); });
    proc.on('close', (code) => turn.done({ ok: false, text: turn.text, error: err.trim() || `agy terminó (${code})`, usage: {} }));
    proc.on('error', (e) => turn.done({ ok: false, text: '', error: `No pude ejecutar agy: ${e.message}`, usage: {} }));
  });
}

/*
 * Sesiones tibias: una por conversación y una de reserva, ya arrancada y sin chat. Abrir agy demora 5 a 10 s; con la de
 * reserva lista, un chat nuevo, volver a otro chat o escribir tras una pausa responde en ~2 s.
 */
const pool = [];
let spareModel = ''; // modelo de la sesión de reserva: el de la última charla
let lastRequest = Date.now();

const spent = (s) => !s.alive || s.retire || s.turns >= sessionMaxTurns;
const isSpare = (s) => !s.chatId && !s.turns;

/** La sesión de este chat o, si no tiene, la de reserva. Nunca la de otro chat. */
function pickSession(list, model, chatId) {
  const free = list.filter((s) => s.model === model && !s.busy && !spent(s));
  return free.filter((s) => !isSpare(s) && (s.chatId || null) === (chatId || null)).sort((a, b) => b.lastUsed - a.lastUsed)[0]
    || free.find(isSpare) || null;
}

/** A quién cerrar para hacer lugar: la conversación ociosa más antigua; la de reserva, solo si no queda otra. */
function pickVictim(list) {
  return list.filter((s) => !s.busy).sort((a, b) => (isSpare(a) - isSpare(b)) || (a.lastUsed - b.lastUsed))[0] || null;
}

function closeSession(s) {
  const i = pool.indexOf(s);
  if (i >= 0) pool.splice(i, 1);
  s.kill();
}

function openSession(model, cwd, addDirs) {
  for (const s of pool.filter((x) => !x.busy && spent(x))) closeSession(s);
  if (pool.length >= MAX_WARM) {
    const old = pickVictim(pool);
    if (!old) return null; // todas trabajan: este pedido va en frío
    closeSession(old);
  }
  const s = new WarmSession(model, cwd, addDirs);
  pool.push(s);
  return s;
}

const getWarm = (model, cwd, addDirs, chatId = null) => pickSession(pool, model, chatId) || openSession(model, cwd, addDirs);

// Modo liviano: cierra las sesiones tibias que no están trabajando (las ocupadas terminan su pedido).
let keepWarm = () => true;
const setKeepWarm = (fn) => { keepWarm = fn; };

let spareArgs = null; // { cwd, addDirs } con que se abre la de reserva

// Deja lista la de reserva. Se llama al terminar un pedido, no durante: arrancar otra le quitaría CPU al que corre.
function ensureSpare(asked = false) {
  if (!spareModel || !spareArgs || !(asked || keepWarm())) return;
  if (pool.some((s) => s.model === spareModel && s.alive && isSpare(s))) return;
  for (const s of pool.filter((x) => isSpare(x) && !x.busy)) closeSession(s); // era de otro modelo
  openSession(spareModel, spareArgs.cwd, spareArgs.addDirs);
}

function dropIdle() {
  for (const s of pool.filter((x) => !x.busy)) closeSession(s);
}

function prewarm(model, cwd, addDirs) {
  if (!model || /^watch:/.test(model)) return;
  spareModel = model;
  spareArgs = { cwd, addDirs };
  if (Date.now() - lastRequest < SPARE_IDLE_MS) ensureSpare();
}

// El usuario empezó a escribir: se abre aunque esté jugando, porque el mensaje la abriría igual unos segundos después.
function touch() {
  lastRequest = Date.now();
  ensureSpare(true);
}

// Cierra sesiones ociosas para no dejar procesos colgados toda la noche. La de reserva se renueva cada hora mientras haya uso.
setInterval(() => {
  const now = Date.now();
  const active = now - lastRequest < SPARE_IDLE_MS;
  for (const s of pool.filter((x) => !x.busy)) {
    const limit = isSpare(s) && active && keepWarm() ? 60 * 60 * 1000 : SESSION_IDLE_MS;
    if (!s.alive || now - s.lastUsed > limit) closeSession(s);
  }
  if (active) ensureSpare();
}, 60000).unref();

const SNAPSHOT_SKIP = new Set(['node_modules', '.git', '.expo', 'dist', 'build', '.next', '.venv', '__pycache__', 'android', 'ios']);

/** Snapshot liviano (máx. 2 niveles / 35 entradas) para evitar turnos explorando carpetas. */
function workspaceSnapshot(dir, maxItems = 35) {
  if (!dir) return '';
  const root = path.resolve(dir);
  if (!fs.existsSync(root)) return '';
  const items = [];
  const walk = (cur, prefix, depth) => {
    if (items.length >= maxItems) return;
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : (a.isDirectory() ? -1 : 1)));
    for (const ent of entries) {
      if (items.length >= maxItems) break;
      if (SNAPSHOT_SKIP.has(ent.name)) continue;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      items.push(ent.isDirectory() ? `${rel}/` : rel);
      if (ent.isDirectory() && depth < 2) walk(path.join(cur, ent.name), rel, depth + 1);
    }
  };
  walk(root, '', 1);
  if (!items.length) return '';
  return `Estructura de ${root}:\n${items.join('\n')}`;
}

/**
 * Ejecuta un prompt. `preamble` (instrucciones largas) solo se envía la primera vez en una sesión tibia.
 * Devuelve { ok, text, error, usage, ms, warm }.
 */
async function run(model, { preamble = '', message, chatId = null, getDelta = null, cwd: askedCwd, addDirs: askedDirs = [], onDelta, onTool, warm = true, task = '', noFallback = false, agent } = {}) {
  const cwd = WORK_DIR;
  const hasProjectDir = askedCwd && path.resolve(askedCwd) !== WORK_DIR;
  const addDirs = [...new Set([...askedDirs, ...(hasProjectDir ? [askedCwd] : [])])];
  const snap = hasProjectDir ? workspaceSnapshot(askedCwd) : '';
  const fullPreamble = [preamble, snap].filter(Boolean).join('\n\n');
  lastRequest = Date.now();
  const session = warm && !agent ? getWarm(model, cwd, addDirs, chatId) : null;
  let r;
  if (session) {
    if (chatId) session.chatId = chatId;
    let content;
    if (!session.primed) {
      content = [fullPreamble, message].filter(Boolean).join('\n\n');
    } else {
      const delta = typeof getDelta === 'function' ? getDelta(session.lastSeq) : '';
      content = delta ? `${delta}\n\n${message}` : message;
    }
    session.primed = true;
    r = await session.send(content, { onDelta, onTool });
    if ((r.usage?.input_tokens || 0) > HEAVY_TURN_INPUT || (r.usage?.cache_read_tokens || 0) > 6 * HEAVY_TURN_INPUT) session.retire = true;
    // Si la sesión murió sin responder nada, reintenta en frío una vez (salvo que la detuviera el usuario).
    if (!r.ok && !r.text && !session.alive && !session.stopped) r = await runCold(model, [fullPreamble, message].filter(Boolean).join('\n\n'), { cwd, addDirs, onDelta, onTool, chatId });
    else r.warm = true;
    if (task === 'chat') { spareModel = model; spareArgs = { cwd, addDirs: askedDirs }; }
    if (!session.busy && spent(session)) closeSession(session);
    ensureSpare();
  } else {
    r = await runCold(model, [fullPreamble, message].filter(Boolean).join('\n\n'), { cwd, addDirs, onDelta, onTool, chatId, agent });
  }
  const u = r.usage || {};
  logUsage({ model, task: agent ? `agente:${agent}` : task, ms: r.ms, ok: r.ok, warm: !!r.warm, in: u.input_tokens || 0, out: u.output_tokens || 0, think: u.thinking_tokens || 0, cache: u.cache_read_tokens || 0 });
  // Sin cuota en la familia de agy: responde un modelo de opencode (gratis u OpenRouter) en vez de quedarse mudo.
  // noFallback: quien llama usa la escalera (src/ai/ladder.js), que prueba antes la otra familia de agy.
  if (!noFallback && opencode.isQuotaError(r) && process.env.CORVY_OPENCODE !== 'off') {
    const fb = await opencode.runFallback([preamble, message].filter(Boolean).join('\n\n'), { cwd });
    const fu = fb.usage || {};
    logUsage({ model: fb.model, task: `${task || 'chat'}:respaldo`, ms: fb.ms, ok: fb.ok, warm: false, in: fu.input_tokens || 0, out: fu.output_tokens || 0, think: fu.thinking_tokens || 0, cache: fu.cache_read_tokens || 0 });
    if (fb.ok) return { ...r, ok: true, text: fb.text, error: '', usage: fb.usage, model: fb.model, fallback: true };
  }
  return r;
}

function markSessionSeq(model, chatId, seq) {
  if (!chatId) return;
  const s = pool.filter((x) => x.model === model && x.chatId === chatId).sort((a, b) => b.lastUsed - a.lastUsed)[0];
  if (s && Number(seq) > s.lastSeq) s.lastSeq = Number(seq);
}

function dropChatSessions(chatId) {
  if (!chatId) return;
  for (const s of pool.filter((x) => x.chatId === chatId && !x.busy)) closeSession(s);
}

// Detiene lo que corre en un chat, incluidos los comandos que lanzó el modelo.
function stopChat(chatId) {
  if (!chatId) return false;
  const killTree = (pid) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  let stopped = false;
  for (const s of pool.filter((x) => x.chatId === chatId && x.busy)) {
    s.stopped = true;
    killTree(s.proc.pid);
    pool.splice(pool.indexOf(s), 1);
    stopped = true;
  }
  const cold = coldRuns.get(chatId);
  if (cold) { killTree(cold.pid); stopped = true; }
  return stopped;
}

function poolInfo() {
  return pool.map((s) => ({ model: s.model, busy: s.busy, turns: s.turns, alive: s.alive }));
}

function shutdown() { for (const s of pool.splice(0)) s.kill(); }

// ---------------------------------------------------------------------------
// 3. ESTADÍSTICAS DE USO (todas las conversaciones de Antigravity: CLI + IDE)
// ---------------------------------------------------------------------------
const fileCache = new Map(); // path -> { key, steps: [{ ms, family, in, out, cache }] }
const convModelCache = new Map(); // conversationId -> model id

function modelFromConversationDb(convDir, convId) {
  if (!convDir) return null;
  if (convModelCache.has(convId)) return convModelCache.get(convId);
  let id = null;
  try {
    const buf = fs.readFileSync(path.join(convDir, `${convId}.db`));
    if (buf.length < 40 * 1024 * 1024) {
      const m = buf.toString('latin1').match(/\b(?:gemini|claude|gpt)-[a-z0-9.]+(?:-[a-z0-9.]+)*-(?:low|medium|high|xhigh|pro)\b/);
      id = m ? m[0] : null;
    }
  } catch {}
  convModelCache.set(convId, id);
  return id;
}

function parseTranscript(file, startFamily) {
  let st;
  try { st = fs.statSync(file); } catch { return []; }
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = fileCache.get(file);
  if (hit && hit.key === key) return hit.steps;
  const steps = [];
  let family = startFamily;
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
  for (const line of raw.split('\n')) {
    if (!line) continue;
    if (line.includes('Model Selection')) {
      const m = line.match(/Model Selection` from .+? to ([A-Z][\w .-]{2,40} \([A-Za-z]+\))/);
      if (m) family = splitLabel(m[1]).family;
    }
    if (line.includes('"PLANNER_RESPONSE"')) {
      try {
        const o = JSON.parse(line);
        if (o.type !== 'PLANNER_RESPONSE') continue;
        steps.push({
          ms: o.created_at ? Date.parse(o.created_at) : st.mtimeMs,
          family,
          in: Number(o.input_tokens || 0),
          out: Number(o.output_tokens || 0),
          cache: Number(o.cache_read_tokens || 0)
        });
      } catch {}
    }
  }
  fileCache.set(file, { key, steps });
  return steps;
}

let statsCache = { at: 0, data: null };

function usageStats(now = Date.now()) {
  if (statsCache.data && now - statsCache.at < 60000) return statsCache.data;
  const catalog = loadCatalog();
  const labelOf = (id) => (catalog.models[id] ? splitLabel(catalog.models[id].label).family : id);
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  const ranges = { h5: now - 5 * 3600000, today: startOfToday.getTime(), d7: now - 7 * 86400000 };
  const agg = {};
  for (const k of Object.keys(ranges)) agg[k] = { byFamily: {}, totals: { in: 0, out: 0, cache: 0, turns: 0 } };

  for (const { dir, convDir } of BRAIN_DIRS) {
    let convs = [];
    try { convs = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const c of convs) {
      if (!c.isDirectory()) continue;
      const tPath = path.join(dir, c.name, '.system_generated', 'logs', 'transcript.jsonl');
      let st;
      try { st = fs.statSync(tPath); } catch { continue; }
      if (st.mtimeMs < ranges.d7) continue;
      const cliModel = modelFromConversationDb(convDir, c.name);
      const steps = parseTranscript(tPath, cliModel ? labelOf(cliModel) : 'Gemini 3.8 Flash');
      for (const s of steps) {
        for (const [k, since] of Object.entries(ranges)) {
          if (s.ms < since) continue;
          const a = agg[k];
          const f = (a.byFamily[s.family] ||= { in: 0, out: 0, cache: 0, turns: 0 });
          f.in += s.in; f.out += s.out; f.cache += s.cache; f.turns += 1;
          a.totals.in += s.in; a.totals.out += s.out; a.totals.cache += s.cache; a.totals.turns += 1;
        }
      }
    }
  }

  const out = {};
  for (const [k, a] of Object.entries(agg)) {
    const total = a.totals.in + a.totals.out || 1;
    out[k] = {
      totals: { ...a.totals, tokens: a.totals.in + a.totals.out },
      byFamily: Object.entries(a.byFamily)
        .map(([name, f]) => ({ name, ...f, tokens: f.in + f.out, pct: Math.round(((f.in + f.out) / total) * 1000) / 10 }))
        .sort((x, y) => y.tokens - x.tokens)
    };
  }
  out.corvy = corvyLatency(now);
  statsCache = { at: now, data: out };
  return out;
}

// Latencia real de las respuestas de Corvy (hoy): mediana y cuántas salieron de sesión tibia.
function readUsageRows(sinceMs) {
  let lines = [];
  try { lines = fs.readFileSync(USAGE_PATH, 'utf8').split('\n').filter(Boolean).slice(-3000); } catch {}
  return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && Date.parse(r.t) >= sinceMs);
}

// Tokens (entrada + salida) que gastó Corvy hoy, por modelo y por tarea: base de los límites diarios.
function corvySpentToday(now = Date.now()) {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const byModel = {};
  const byTask = {};
  for (const r of readUsageRows(start.getTime())) {
    const tok = (r.in || 0) + (r.out || 0);
    byModel[r.model] = (byModel[r.model] || 0) + tok;
    const k = r.task || 'otro';
    const t = (byTask[k] ||= { tokens: 0, calls: 0 });
    t.tokens += tok; t.calls += 1;
  }
  return { byModel, byTask };
}

// Pedidos y tokens por día (lunes a domingo, hora local) de esta semana y la anterior: el gráfico de Uso de IA.
function weekBuckets(rows, now = Date.now()) {
  const monday = new Date(now); monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const empty = () => Array.from({ length: 7 }, () => ({ calls: 0, tokens: 0 }));
  const out = { thisWeek: empty(), lastWeek: empty() };
  for (const r of rows) {
    const t = Date.parse(r.t);
    if (!Number.isFinite(t)) continue;
    const day = Math.floor((t - monday.getTime()) / 86400000);
    const slot = day >= 0 && day < 7 ? out.thisWeek[day] : day >= -7 && day < 0 ? out.lastWeek[day + 7] : null;
    if (!slot) continue;
    slot.calls += 1;
    slot.tokens += (r.in || 0) + (r.out || 0);
  }
  return out;
}
const usageByWeek = (now = Date.now()) => weekBuckets(readUsageRows(now - 15 * 86400000), now);

function corvyLatency(now = Date.now()) {
  let lines = [];
  try { lines = fs.readFileSync(USAGE_PATH, 'utf8').split('\n').filter(Boolean).slice(-400); } catch {}
  const since = now - 86400000;
  const rows = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && Date.parse(r.t) >= since && r.ok);
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    replies: rows.length,
    medianMs: ms.length ? ms[Math.floor(ms.length / 2)] : 0,
    warmShare: rows.length ? Math.round((rows.filter((r) => r.warm).length / rows.length) * 100) : 0
  };
}

function formatResetIn(iso, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const mins = Math.round(ms / 60000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${remMins}m`;
  return `${Math.max(1, remMins)}m`;
}

function parseQuotaJson(stdout, now = Date.now()) {
  const raw = String(stdout || '').trim();
  const idx = raw.indexOf('{');
  if (idx < 0) return null;
  let obj;
  try { obj = JSON.parse(raw.slice(idx)); } catch { return null; }
  const groups = obj?.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  return {
    updatedAt: new Date(now).toISOString(),
    groups: groups.map((g) => ({
      name: String(g.name || ''),
      description: String(g.description || ''),
      buckets: (Array.isArray(g.buckets) ? g.buckets : []).map((b) => {
        const frac = Math.max(0, Math.min(1, Number(b.remaining_fraction ?? 1)));
        const pct = Math.round(frac * 100);
        return {
          id: String(b.id || ''),
          window: String(b.window || ''),
          label: b.window === '5h' ? '5h limit' : 'Weekly limit',
          pct,
          resetAt: b.reset_time || null,
          resetIn: pct < 100 && b.reset_time ? formatResetIn(b.reset_time, now) : ''
        };
      })
    }))
  };
}

// shortcut: claude da la hora de reinicio sin offset y se asume la zona del PC; si difieren, usar la zona que imprime.
function parseClaudeReset(text, now = Date.now()) {
  const m = String(text || '').match(/(?:([A-Z][a-z]{2}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (!m) return null;
  const d = new Date(now);
  if (m[1]) d.setMonth('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3, Number(m[2]));
  d.setHours((Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0), Number(m[4] || 0), 0, 0);
  if (m[1] && d.getTime() < now - 86400000) d.setFullYear(d.getFullYear() + 1);
  if (!m[1] && d.getTime() < now) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

// `claude -p /usage` solo trae texto: se leen las líneas "Current session/week: N% used · resets ...".
function parseClaudeUsage(stdout, now = Date.now()) {
  let result;
  try { result = JSON.parse(String(stdout || '')).result; } catch { return null; }
  const buckets = [];
  for (const m of String(result || '').matchAll(/^Current (session|week)(?: \(([^)]+)\))?: (\d+)% used(?:.*?resets ([^(\n]+))?/gm)) {
    const pct = Math.max(0, 100 - Number(m[3]));
    const resetAt = parseClaudeReset(m[4], now);
    const scope = m[2] && !/^all models$/i.test(m[2]) ? m[2] : '';
    buckets.push({
      id: `${m[1]}:${scope || 'all'}`,
      window: m[1] === 'session' ? '5h' : 'weekly',
      label: m[1] === 'session' ? '5h limit' : scope ? `Weekly ${scope}` : 'Weekly limit',
      pct,
      resetAt,
      resetIn: pct < 100 && resetAt ? formatResetIn(resetAt, now) : ''
    });
  }
  return buckets.length ? { name: 'Claude Code', description: 'Suscripción de Claude', buckets } : null;
}

let claudeQuotaCache = { at: 0, data: null };
let claudeQuotaInFlight = null;
function fetchClaudeQuota(force = false) {
  return staleWhileRevalidate(claudeQuotaCache, refreshClaudeQuota, force);
}
function refreshClaudeQuota() {
  if (claudeQuotaInFlight) return claudeQuotaInFlight;
  claudeQuotaInFlight = new Promise((resolve) => {
    execFile('cmd.exe', ['/c', CLAUDE_CMD, '-p', '/usage', '--output-format', 'json', '--no-session-persistence'], { timeout: 20000, windowsHide: true }, (err, stdout) => {
      const parsed = parseClaudeUsage(stdout);
      if (parsed) claudeQuotaCache = { at: Date.now(), data: parsed };
      resolve(parsed || claudeQuotaCache.data);
    });
  }).finally(() => { claudeQuotaInFlight = null; });
  return claudeQuotaInFlight;
}

async function fetchQuota(force = false) {
  const [agyQuota, claudeGroup] = await Promise.all([fetchAgyQuota(force), fetchClaudeQuota(force)]);
  return { ...agyQuota, groups: [...agyQuota.groups, ...(claudeGroup ? [claudeGroup] : [])] };
}

/*
 * Consultar la cuota tarda ~7 s (agy) y hasta 20 s (claude). Con un dato guardado se responde al instante y
 * se refresca por detrás (stale-while-revalidate): elegir modelo con un dato de hace unos minutos basta, y si
 * una familia se queda sin cuota a mitad de camino la escalera lo detecta igual (markExhausted).
 * Solo se espera la consulta la primera vez, o si piden force.
 */
const QUOTA_FRESH_MS = 60000;
const staleWhileRevalidate = (cache, refresh, force) => {
  if (force || !cache.data) return refresh();
  if (Date.now() - cache.at >= QUOTA_FRESH_MS) refresh().catch(() => {});
  return Promise.resolve(cache.data);
};

let quotaCache = { at: 0, data: null };
let agyQuotaInFlight = null;
function fetchAgyQuota(force = false) {
  return staleWhileRevalidate(quotaCache, refreshAgyQuota, force);
}
function refreshAgyQuota() {
  // Una sola consulta a la vez: varios mensajes seguidos comparten la misma.
  if (agyQuotaInFlight) return agyQuotaInFlight;
  agyQuotaInFlight = new Promise((resolve) => {
    execFile(AGY_BIN, ['-p', '/usage', '--output-format', 'json', '--print-timeout', '12s'], { timeout: 15000, windowsHide: true }, (err, stdout) => {
      const parsed = parseQuotaJson(stdout);
      if (parsed) {
        quotaCache = { at: Date.now(), data: parsed };
        return resolve(parsed);
      }
      resolve(quotaCache.data || { updatedAt: null, groups: [], error: err ? err.message : 'Sin datos de cuota' });
    });
  }).finally(() => { agyQuotaInFlight = null; });
  return agyQuotaInFlight;
}

// Cuota baja: avisa una vez por bucket y no repite hasta que esa cuota vuelva a subir del umbral (se reinició).
// La clave no usa resetAt: se calcula desde "se reinicia en 4d 18h" y cambia en cada lectura.
function lowQuotaAlerts(quota, thresholdPct, seen) {
  if (!thresholdPct || !Array.isArray(quota?.groups)) return [];
  const out = [];
  for (const g of quota.groups) {
    for (const b of g.buckets || []) {
      const key = `${g.name}|${b.id}`;
      // Se rearma solo cuando la cuota volvió de verdad (≥ 50 %): una lectura suelta en 16 % no repite el aviso.
      if (b.pct >= Math.max(50, thresholdPct)) { seen.delete(key); continue; }
      if (b.pct > thresholdPct) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title: `Cuota baja: ${g.name}`, body: `${b.label}: quedan ${b.pct}%${b.resetIn ? ` · se reinicia en ${b.resetIn}` : ''}.` });
    }
  }
  return out;
}

const SKIP_SKILL_SUBDIRS = new Set(['references', 'scripts', 'assets', 'examples', 'resources', 'node_modules', '.git', '__pycache__']);

function parseSkillFile(filePath, fallbackName) {
  let raw = '';
  try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return null; }
  let name = fallbackName;
  let desc = '';
  let body = raw;
  const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fm) {
    const lines = fm[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(name|description)\s*:\s*(.*)$/i);
      if (!m) continue;
      const key = m[1].toLowerCase();
      let val = m[2].trim();
      if (/^[>|][+-]?$/.test(val)) {
        const block = [];
        while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
        val = block.join(' ');
      } else {
        val = val.replace(/^["']|["']$/g, '').trim();
      }
      if (key === 'name' && val) name = val;
      if (key === 'description' && val) desc = val;
    }
    body = fm[2];
  }
  if (!desc) {
    const line = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^#+$/.test(l) && !/^```/.test(l));
    desc = line ? line.replace(/^#+\s*/, '').replace(/[*_`]/g, '') : '';
  }
  desc = desc.replace(/\s+/g, ' ').trim().slice(0, 140);
  return name ? { name, description: desc, path: filePath } : null;
}

function discoverSkills(dirs = []) {
  const out = [];
  const seen = new Set();
  const add = (skill) => {
    if (!skill) return;
    const key = skill.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(skill);
  };
  const scanDir = (dir, depth) => {
    if (depth > 3 || !dir || !fs.existsSync(dir)) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (depth > 0) {
      const files = entries.filter((e) => e.isFile() && /\.md$/i.test(e.name));
      const main = files.find((e) => /^skill\.md$/i.test(e.name))
        || files.find((e) => /^readme\.md$/i.test(e.name))
        || (files.length === 1 ? files[0] : null);
      if (main) { add(parseSkillFile(path.join(dir, main.name), path.basename(dir))); return; }
    }
    for (const e of entries) {
      if (e.isFile() && depth === 0 && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name)) {
        add(parseSkillFile(path.join(dir, e.name), path.basename(e.name, path.extname(e.name))));
      } else if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_SKILL_SUBDIRS.has(e.name.toLowerCase())) {
        scanDir(path.join(dir, e.name), depth + 1);
      }
    }
  };
  for (const d of dirs) scanDir(d, 0);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  lowQuotaAlerts, dropIdle, parseSkillFile, discoverSkills,
  AGY_BIN, MODELS_PATH, splitLabel, parseModelList, mergeCatalog, loadCatalog, refreshModels, catalogView,
  run, prewarm, setKeepWarm, poolInfo, shutdown, markSessionSeq, dropChatSessions, stopChat, usageStats, usageByWeek, weekBuckets, fetchQuota, parseQuotaJson, corvySpentToday, setSessionMaxTurns, writeAgent, agentScope, touch, AGENT_PATH, agentPath
};

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(splitLabel('Gemini 4 Hydrogen (XHigh)'), { family: 'Gemini 4 Hydrogen', effort: 'XHigh' });
  assert.deepStrictEqual(splitLabel('Orchestrator'), { family: 'Orchestrator', effort: '' });
  const listed = parseModelList('Fetching available models...\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\nbasura\n');
  assert.deepStrictEqual(listed, [{ id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' }]);
  const before = { models: { 'gemini-4-carbon-low': { label: 'Gemini 4 Carbon (Low)', available: true } }, watch: DEFAULT_WATCH };
  const merged = mergeCatalog(before, listed, 'X');
  assert.strictEqual(merged.models['gemini-4-carbon-low'].available, false, 'un modelo retirado queda visible como no disponible');
  assert.strictEqual(merged.models['gemini-4-hydrogen-low'].available, true);
  const view = catalogView({ models: merged.models, watch: DEFAULT_WATCH });
  assert.ok(!view.some((m) => m.source === 'watch'), 'carbon ya visto: no se duplica como vigilado');
  const viewNew = catalogView({ models: { 'gemini-4-hydrogen-low': merged.models['gemini-4-hydrogen-low'] }, watch: DEFAULT_WATCH });
  assert.ok(viewNew.some((m) => m.id === 'watch:carbon' && !m.available), 'carbon nunca visto: aparece como próximo');
  const qSample = JSON.stringify({
    command: {
      name: 'usage',
      data: {
        groups: [{
          name: 'Gemini Models',
          description: 'Gemini 4 Hydrogen, Gemini 3.8 Flash',
          buckets: [
            { id: 'w', window: 'weekly', remaining_fraction: 0.96, reset_time: '2026-11-20T00:00:00Z' },
            { id: 'h', window: '5h', remaining_fraction: 1, reset_time: '2026-11-16T05:00:00Z' }
          ]
        }]
      }
    }
  });
  const qp = parseQuotaJson(qSample, Date.parse('2026-11-15T02:00:00Z'));
  assert.strictEqual(qp.groups[0].buckets[0].pct, 96);
  assert.strictEqual(qp.groups[0].buckets[0].resetIn, '4d 22h');
  assert.strictEqual(qp.groups[0].buckets[1].resetIn, '');
  const cNow = new Date(2026, 10, 24, 3, 0).getTime();
  const cq = parseClaudeUsage(JSON.stringify({ result: 'Current session: 2% used · resets Nov 24, 5:20am (America/Punta_Arenas)\nCurrent week (all models): 10% used · resets Nov 27, 10am (America/Punta_Arenas)\nCurrent week (Fable): 40% used · resets 4pm (America/Punta_Arenas)\n' }), cNow);
  assert.deepStrictEqual(cq.buckets.map((b) => [b.label, b.pct]), [['5h limit', 98], ['Weekly limit', 90], ['Weekly Fable', 60]]);
  assert.strictEqual(cq.buckets[0].resetIn, '2h 20m');
  assert.strictEqual(new Date(cq.buckets[1].resetAt).getHours(), 10);
  assert.strictEqual(new Date(parseClaudeReset('Jan 2, 12am', cNow)).getFullYear(), 2027, 'fecha pasada = año siguiente');
  assert.strictEqual(parseClaudeUsage('no json'), null);
  const seenQ = new Set();
  const lowQ = { groups: [{ name: 'Gemini 4 Argon', buckets: [{ id: 'h', label: '5h limit', pct: 12, resetAt: 'r1', resetIn: '1h 48m' }, { id: 'w', label: 'Weekly limit', pct: 60, resetAt: 'r2' }] }] };
  const firstQ = lowQuotaAlerts(lowQ, 15, seenQ);
  assert.strictEqual(firstQ.length, 1, 'solo el bucket bajo el umbral');
  assert.ok(firstQ[0].body.includes('quedan 12%') && firstQ[0].body.includes('1h 48m'));
  assert.strictEqual(lowQuotaAlerts(lowQ, 15, seenQ).length, 0, 'no repite en el mismo ciclo');
  lowQ.groups[0].buckets[0].resetAt = 'r3';
  assert.strictEqual(lowQuotaAlerts(lowQ, 15, seenQ).length, 0, 'un resetAt recalculado no repite el aviso');
  lowQ.groups[0].buckets[0].pct = 20;
  lowQuotaAlerts(lowQ, 15, seenQ);
  lowQ.groups[0].buckets[0].pct = 12;
  assert.strictEqual(lowQuotaAlerts(lowQ, 15, seenQ).length, 0, 'subir un poco y volver a bajar no repite');
  lowQ.groups[0].buckets[0].pct = 90;
  lowQuotaAlerts(lowQ, 15, seenQ);
  lowQ.groups[0].buckets[0].pct = 10;
  assert.strictEqual(lowQuotaAlerts(lowQ, 15, seenQ).length, 1, 'avisa de nuevo cuando la cuota se recuperó y volvió a bajar');
  assert.strictEqual(lowQuotaAlerts(lowQ, 0, new Set()).length, 0, '0 = apagado');
  const tmpSkills = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-skills-'));
  fs.mkdirSync(path.join(tmpSkills, 'alpha'), { recursive: true });
  fs.writeFileSync(path.join(tmpSkills, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: >\n  Primera skill multilínea.\n---\n# Alpha\n');
  fs.mkdirSync(path.join(tmpSkills, 'pack', 'beta'), { recursive: true });
  fs.writeFileSync(path.join(tmpSkills, 'pack', 'beta', 'skill.md'), '# Beta sin frontmatter\nSegunda skill anidada.\n');
  fs.writeFileSync(path.join(tmpSkills, 'gamma.md'), '# Gamma suelta\nTercera skill en archivo único.\n');
  fs.mkdirSync(path.join(tmpSkills, 'alpha', 'references'), { recursive: true });
  fs.writeFileSync(path.join(tmpSkills, 'alpha', 'references', 'extra.md'), '# No es skill\n');
  const foundSkills = discoverSkills([tmpSkills]);
  assert.deepStrictEqual(foundSkills.map((s) => s.name), ['alpha', 'beta', 'gamma']);
  assert.strictEqual(foundSkills[0].description, 'Primera skill multilínea.');
  assert.strictEqual(foundSkills[1].description, 'Beta sin frontmatter');
  assert.strictEqual(foundSkills[2].description, 'Gamma suelta');
  fs.rmSync(tmpSkills, { recursive: true, force: true });
  // Uso por semana: jueves 2026-11-26 cae en esta semana (lunes 23), el viernes 20 en la anterior.
  const wkNow = new Date(2026, 10, 26, 12).getTime();
  const wk = weekBuckets([{ t: new Date(2026, 10, 26, 9).toISOString(), in: 10, out: 5 }, { t: new Date(2026, 10, 20, 9).toISOString(), in: 1 }, { t: new Date(2026, 10, 1).toISOString() }], wkNow);
  // Sesiones: cada chat la suya; si no tiene, la de reserva; nunca la de otro chat.
  const ses = (o) => ({ model: 'm', alive: true, busy: false, retire: false, turns: 0, chatId: null, lastUsed: 0, ...o });
  const [sa, sb, sr] = [ses({ chatId: 'a', turns: 2, lastUsed: 5 }), ses({ chatId: 'b', turns: 1, lastUsed: 9 }), ses({ lastUsed: 1 })];
  assert.strictEqual(pickSession([sa, sb, sr], 'm', 'a'), sa);
  assert.strictEqual(pickSession([sa, sb, sr], 'm', 'c'), sr);
  assert.strictEqual(pickSession([sa, sb], 'm', 'c'), null);
  assert.strictEqual(pickSession([sa, sb, sr], 'm', null), sr, 'una rutina no entra en la conversación de un chat');
  assert.strictEqual(pickSession([{ ...sa, busy: true }, sr], 'm', 'a'), sr);
  assert.strictEqual(pickSession([{ ...sa, retire: true }, sr], 'm', 'a'), sr);
  assert.strictEqual(pickSession([sr], 'otro', 'a'), null);
  assert.strictEqual(pickVictim([sa, sb, sr]), sa, 'la de reserva se cierra al final');
  assert.strictEqual(pickVictim([{ ...sa, busy: true }]), null);
  const head = agentBody('hola').split('---')[1];
  assert.ok(/^inheritScopes: repo_and_org$/m.test(head) && !/inheritCustomizations/.test(head), 'sin complementos ajenos y con la guardia');
  assert.deepStrictEqual([wk.thisWeek[3].calls, wk.thisWeek[3].tokens, wk.lastWeek[4].calls], [1, 15, 1]);
  assert.strictEqual(wk.thisWeek.reduce((n, d) => n + d.calls, 0) + wk.lastWeek.reduce((n, d) => n + d.calls, 0), 2, 'lo de hace un mes no cuenta');
  const tmpSnap = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-snap-'));
  fs.mkdirSync(path.join(tmpSnap, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmpSnap, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(tmpSnap, 'package.json'), '{}');
  fs.writeFileSync(path.join(tmpSnap, 'src', 'index.js'), '');
  const snapTxt = workspaceSnapshot(tmpSnap);
  assert.ok(snapTxt.includes('src/') && snapTxt.includes('src/index.js') && snapTxt.includes('package.json'));
  assert.ok(!snapTxt.includes('node_modules'), 'omite node_modules del snapshot');
  fs.rmSync(tmpSnap, { recursive: true, force: true });
  console.log('OK agy.js');
}
