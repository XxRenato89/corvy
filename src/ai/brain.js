/**
 * Corvy — Memoria, historial y rutinas: lo que le permite recordar, aprender del usuario y anticiparse.
 *   data/memory.md       datos y preferencias duraderas (lo escribe la propia IA)
 *   data/history.jsonl   cada petición con su respuesta (contexto de conversación y materia prima para detectar hábitos)
 *   data/routines.json   tareas programadas (las edita la IA o el usuario)
 *   data/events.jsonl    botones que toca en el panel (bloquear, carpetas, energía…): hábitos sin pasar por el chat
 *   data/shortcuts.json  atajos: "cuando diga X haz Y" y pedidos fijados como botón
 * Aprende sin IA (0 tokens): "recuerda que…", "olvida que…", "cuando diga X haz Y", y detecta pedidos repetidos
 * para ofrecer atajos o rutinas (ideas()) y lo que suele hacer a esta hora (forNow()).
 * Autotest: node src/brain.js
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');
const recipes = require('./recipes');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CHATS_DIR = path.join(DATA_DIR, 'chats');
const RECENT_FILES_PATH = path.join(DATA_DIR, 'recent-files.json');
const MEMORY_PATH = path.join(DATA_DIR, 'memory.md');
const HISTORY_PATH = path.join(DATA_DIR, 'history.jsonl');
const ROUTINES_PATH = path.join(DATA_DIR, 'routines.json');
const STATE_PATH = path.join(DATA_DIR, 'routines-state.json');
const EVENTS_PATH = path.join(DATA_DIR, 'events.jsonl');
const SHORTCUTS_PATH = path.join(DATA_DIR, 'shortcuts.json');
const HISTORY_MAX = 2000;
const EVENTS_MAX = 3000;
const MEMORY_PROMPT_MAX = 24000;
const MEMORY_BACKUPS_DIR = path.join(DATA_DIR, 'memory-backups');
// RUT, correo, celular chileno y folios: se leen de su fuente o se piden, nunca quedan guardados.
const PERSONAL_RE = [
  /(?<![\d.])\d{1,2}\.?\d{3}\.?\d{3}-[\dkK](?!\w)/g,
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  /(?<![\d.])(?:\+?56[\s-]?)?9[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g,
  /\bfolio\b[^,.;\n]*?\d{5,}/gi
];
const scrubPersonal = (s) => PERSONAL_RE.reduce((t, re) => t.replace(re, '[pedir al usuario]'), String(s ?? ''));

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const safeChatId = (id) => (typeof id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(id) ? id : null);
const chatPath = (id) => { const s = safeChatId(id); return s ? path.join(CHATS_DIR, `${s}.json`) : null; };

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(CHATS_DIR, { recursive: true });
  if (!fs.existsSync(MEMORY_PATH)) fs.writeFileSync(MEMORY_PATH, '', 'utf8');
  if (!fs.existsSync(ROUTINES_PATH)) fs.writeFileSync(ROUTINES_PATH, '[]', 'utf8');
  const lines = readLines();
  if (lines.length > HISTORY_MAX) fs.writeFileSync(HISTORY_PATH, lines.slice(-HISTORY_MAX).join('\n') + '\n', 'utf8');
  const ev = readLines(EVENTS_PATH);
  if (ev.length > EVENTS_MAX) fs.writeFileSync(EVENTS_PATH, ev.slice(-EVENTS_MAX).join('\n') + '\n', 'utf8');
  // Si aún no hay hilos separados pero sí historial previo, migra los últimos turnos a un hilo inicial.
  if (lines.length && !fs.readdirSync(CHATS_DIR).some((f) => f.endsWith('.json'))) {
    const legacy = lines.slice(-15).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    if (legacy.length) {
      const now = legacy[legacy.length - 1].t || new Date().toISOString();
      const chat = {
        id: 'legacy-inicial',
        title: 'Conversación anterior',
        createdAt: legacy[0].t || now,
        updatedAt: now,
        turns: legacy.map((x, i) => ({
          seq: i + 1, t: x.t || now, q: String(x.q || ''), a: String(x.a || ''),
          attachments: [], engine: '', task: '', actions: [], files: extractFiles(x.a)
        }))
      };
      saveChat(chat);
    }
  }
}

function extractFiles(text) {
  const out = [];
  const seen = new Set();
  // [AUDIO: ruta | frase] también entrega un archivo (la tarjeta de audio del chat).
  String(text || '').replace(/\[(?:ARCHIVO|AUDIO):\s*([^\]|]+)/gi, (_, p) => {
    const clean = p.trim();
    if (clean && !seen.has(clean)) { seen.add(clean); out.push(clean); }
    return '';
  });
  return out;
}

function getRecentFiles(limit = 12) {
  const list = readJson(RECENT_FILES_PATH, []);
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x.path === 'string' && x.path.length <= 260 && !/[\r\n]/.test(x.path) && fs.existsSync(x.path))
    .slice(-limit)
    .reverse();
}

function recordRecentFile(filePath, action = 'tocado') {
  const clean = String(filePath || '').trim();
  // Filtra basura (texto multilínea, respuestas de modelo o rutas inexistentes).
  if (!clean || clean.length > 260 || /[\r\n]/.test(clean) || !fs.existsSync(clean)) return;
  const list = readJson(RECENT_FILES_PATH, []);
  const next = (Array.isArray(list) ? list : []).filter((x) => x && x.path !== clean && !/[\r\n]/.test(x.path || ''));
  next.push({ path: clean, name: path.basename(clean), action: String(action || 'tocado'), at: new Date().toISOString() });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writeFileAtomic(RECENT_FILES_PATH, JSON.stringify(next.slice(-25), null, 2), 'utf8');
}

function saveChat(chat) {
  const p = chatPath(chat?.id);
  if (!p) return null;
  fs.mkdirSync(CHATS_DIR, { recursive: true });
  writeFileAtomic(p, JSON.stringify(chat, null, 2), 'utf8');
  return chat;
}

function getChat(id) {
  const p = chatPath(id);
  if (!p || !fs.existsSync(p)) return null;
  const c = readJson(p, null);
  return c && Array.isArray(c.turns) ? c : null;
}

function createChat(title = 'Nuevo chat') {
  const now = new Date().toISOString();
  const id = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanTitle = String(title || 'Nuevo chat').trim().slice(0, 60) || 'Nuevo chat';
  return saveChat({ id, title: cleanTitle, createdAt: now, updatedAt: now, turns: [] });
}

function ensureChat(id) {
  return getChat(id) || createChat('Nuevo chat');
}

/** Chat con id fijo (p. ej. "c-avisos"): lo crea con ese id y título si no existe. */
function namedChat(id, title) {
  if (getChat(id)) return getChat(id);
  const now = new Date().toISOString();
  return saveChat({ id, title, createdAt: now, updatedAt: now, turns: [] });
}

function listChats() {
  fs.mkdirSync(CHATS_DIR, { recursive: true });
  return fs.readdirSync(CHATS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(CHATS_DIR, f), null))
    .filter((c) => c && Array.isArray(c.turns))
    .map((c) => {
      const last = c.turns[c.turns.length - 1];
      return {
        id: c.id,
        title: c.title || 'Chat',
        createdAt: c.createdAt,
        updatedAt: c.updatedAt || c.createdAt,
        count: c.turns.length,
        preview: last ? String(last.q || last.a || '').slice(0, 80) : ''
      };
    })
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function renameChat(id, title) {
  const chat = getChat(id);
  if (!chat) return null;
  chat.title = String(title || '').trim().slice(0, 60) || chat.title;
  chat.updatedAt = new Date().toISOString();
  return saveChat(chat);
}

function deleteChat(id) {
  const p = chatPath(id);
  if (!p || !fs.existsSync(p)) return false;
  fs.unlinkSync(p);
  return true;
}

function clearChat(id) {
  const chat = getChat(id);
  if (!chat) return null;
  chat.turns = [];
  chat.updatedAt = new Date().toISOString();
  return saveChat(chat);
}

const FEEDBACK_PATH = path.join(DATA_DIR, 'feedback.jsonl');

// 👍/👎 del panel: queda en el turno (para mostrarlo) y en feedback.jsonl (para medir qué falla y con qué modelo).
function rateTurn(chatId, seq, rating, note = '') {
  const chat = getChat(chatId);
  const turn = chat?.turns.find((t) => t.seq === seq);
  if (!turn || !['up', 'down', null].includes(rating ?? null)) return null;
  const cleanNote = rating === 'down' ? String(note || '').replace(/\s+/g, ' ').trim().slice(0, 500) : '';
  if (rating) turn.rating = rating; else delete turn.rating;
  if (cleanNote) turn.ratingNote = cleanNote; else delete turn.ratingNote;
  saveChat(chat);
  if (rating) fs.appendFileSync(FEEDBACK_PATH, `${JSON.stringify({ t: new Date().toISOString(), chatId, seq, rating, note: cleanNote, engine: turn.engine, task: turn.task, q: turn.q.slice(0, 300) })}\n`, 'utf8');
  return { rating: turn.rating || null, note: cleanNote, q: turn.q };
}

function appendChatTurn(chatId,{ q = '', a = '', attachments = [], engine = '', task = '', actions = [], files = [], missionId = '', requestId = '' } = {}) {
  const chat = ensureChat(chatId);
  const seq = (chat.turns[chat.turns.length - 1]?.seq || 0) + 1;
  const now = new Date().toISOString();
  const mergedFiles = [...new Set([...(Array.isArray(files) ? files : []), ...extractFiles(a)])].slice(0, 25);
  const cleanActions = [...new Set((Array.isArray(actions) ? actions : []).map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 14);
  const turn = {
    seq,
    t: now,
    q: String(q || '').slice(0, 4000),
    a: String(a || '').slice(0, 8000),
    attachments: (Array.isArray(attachments) ? attachments : []).slice(0, 12),
    engine: String(engine || ''),
    task: String(task || ''),
    actions: cleanActions,
    files: mergedFiles,
    ...(missionId ? { missionId: String(missionId) } : {}),
    ...(requestId ? { requestId: String(requestId) } : {})
  };
  chat.turns.push(turn);
  if (chat.turns.length > 120) chat.turns = chat.turns.slice(-120);
  let autoTitle = '';
  if ((chat.title === 'Nuevo chat' || !chat.title) && turn.q) {
    // Al instante: título limpio sin muletillas; luego la IA lo cambia por uno que resuma la tarea (~2 s, sin bloquear).
    const planner = require('./planner');
    autoTitle = planner.titleFromGoal(turn.q, 50);
    chat.title = autoTitle;
  }
  chat.updatedAt = now;
  saveChat(chat);
  if (autoTitle && !process.env.CORVY_NO_AUTOTITLE) {
    require('./planner').generateTitle(`${turn.q}\n\n(Respuesta: ${turn.a.slice(0, 300)})`).then((t) => {
      const fresh = getChat(chat.id);
      // Solo si nadie lo renombró entretanto.
      if (t && fresh && fresh.title === autoTitle && t !== autoTitle) { fresh.title = t.slice(0, 60); saveChat(fresh); }
    }).catch(() => {});
  }
  for (const f of mergedFiles) recordRecentFile(f, 'entregado');
  for (const f of turn.attachments) recordRecentFile(f, 'adjunto');
  logTurn(turn.q, turn.a, { task: turn.task, engine: turn.engine });
  return { chat, turn };
}

function compactActionList(actions = []) {
  return (Array.isArray(actions) ? actions : [])
    .slice(0, 6)
    .map((a) => {
      const s = String(a || '').trim();
      const idx = s.indexOf(':');
      return idx > 0 ? s.slice(0, idx).trim() : s.slice(0, 32);
    })
    .filter(Boolean);
}

function summarizeTurnOneLine(t) {
  const q = scrubPersonal(String(t.q || '').replace(/\s+/g, ' ').trim()).slice(0, 110);
  const a = scrubPersonal(String(t.a || '').replace(/\s+/g, ' ').trim()).slice(0, 150);
  const files = t.files?.length ? ` [archivos: ${t.files.slice(0, 3).map((p) => path.basename(p)).join(', ')}]` : '';
  return `• U: ${q} -> C: ${a}${files}`;
}

function formatTurnsForPrompt(turns, { keepDetailed = 3 } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  if (!list.length) return [];
  const splitAt = Math.max(0, list.length - keepDetailed);
  const older = list.slice(0, splitAt);
  const recent = list.slice(splitAt);
  const out = [];
  if (older.length) {
    out.push('Resumen de turnos previos:');
    for (const t of older) out.push(summarizeTurnOneLine(t));
  }
  for (const t of recent) {
    const parts = [];
    const att = t.attachments?.length ? ` [Adjuntos: ${t.attachments.map((p) => path.basename(p)).join(', ')}]` : '';
    parts.push(`Usuario: ${scrubPersonal(String(t.q || '').slice(0, 1000))}${att}`);
    const acts = compactActionList(t.actions);
    if (acts.length || t.files?.length) {
      const act = acts.length ? `Acciones: ${acts.join(', ')}` : '';
      const fls = t.files?.length ? `Archivos: ${t.files.slice(0, 5).map((p) => path.basename(p)).join(', ')}` : '';
      parts.push(`[Contexto: ${[act, fls].filter(Boolean).join(' ; ')}]`);
    }
    parts.push(`Corvy: ${scrubPersonal(String(t.a || '').slice(0, 950))}`);
    out.push(parts.join('\n'));
  }
  return out;
}

function readLines(file = HISTORY_PATH) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return []; }
}
const readJsonl = (file) => readLines(file).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

// task y engine permiten ver después qué pedidos fueron a la IA y cuáles se resolvieron solos.
function logTurn(question, answer, { task = '', engine = '' } = {}) {
  const entry = { t: new Date().toISOString(), q: scrubPersonal(String(question).slice(0, 1000)), a: scrubPersonal(String(answer).slice(0, 600)) };
  if (task) entry.task = task;
  if (engine) entry.engine = engine;
  fs.appendFileSync(HISTORY_PATH, JSON.stringify(entry) + '\n', 'utf8');
}

// Botones del panel ("lock", "open_folder"+"proyectos"…): sirven para sugerir lo que suele hacer a esta hora.
function logEvent(type, value = '') {
  const entry = { t: new Date().toISOString(), type: String(type).slice(0, 40) };
  if (value !== '' && value != null) entry.value = String(value).slice(0, 80);
  try { fs.appendFileSync(EVENTS_PATH, JSON.stringify(entry) + '\n', 'utf8'); } catch {}
}

function recentTurns(n = 6) {
  return readLines().slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const historyCount = () => readLines().length;

const PROJECT_SEC_RE = /^##\s+(proyecto|trabajo|app|web|cliente|ramo|curso|estudio)/i;
const COMPACT_MEM_MAX = 3200;

function selectMemory(raw, query = '') {
  const text = String(raw || '').trim();
  if (text.length <= COMPACT_MEM_MAX) return text;
  const sections = text.split(/(?=^##\s+)/m).map((s) => s.trim()).filter(Boolean);
  if (sections.length <= 1) return text.slice(-COMPACT_MEM_MAX);
  const qNorm = String(query || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const picked = [];
  const omitted = [];
  for (const sec of sections) {
    const firstLine = sec.split(/\r?\n/)[0] || '';
    const isProj = PROJECT_SEC_RE.test(firstLine);
    if (!isProj) {
      picked.push(sec);
    } else {
      const keywords = firstLine.replace(/^##\s+/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      if (!qNorm || keywords.some((k) => qNorm.includes(k))) picked.push(sec);
      else omitted.push(firstLine.replace(/^##\s+/, '').trim());
    }
  }
  let out = picked.join('\n\n');
  if (out.length > COMPACT_MEM_MAX) out = out.slice(-COMPACT_MEM_MAX);
  if (omitted.length) out += `\n\n[Secciones de proyectos omitidas para ahorrar tokens (lee "${MEMORY_PATH}" si las necesitas): ${omitted.join(', ')}]`;
  return out;
}

function memoryHeader(query = '') {
  let memory = '';
  try {
    const stored = fs.readFileSync(MEMORY_PATH, 'utf8');
    const clean = scrubPersonal(stored);
    // La IA edita este archivo directamente: si coló un dato personal, se quita antes de enviarlo.
    if (clean !== stored) fs.writeFileSync(MEMORY_PATH, clean, 'utf8');
    memory = selectMemory(clean, query);
  } catch {}
  const recents = getRecentFiles(4);
  const recentBlock = recents.length
    ? `Archivos recientes:\n${recents.map((f, i) => `• [${i + 1}] ${f.name} (${f.action}) -> "${f.path}"`).join('\n')}`
    : '';
  return [
    `Memoria ("${MEMORY_PATH}"):`,
    memory || '(vacía)',
    recentBlock,
    `Guarda preferencias duraderas en "${MEMORY_PATH}" (sin datos personales). Rutinas: "${ROUTINES_PATH}". Atajos: "${SHORTCUTS_PATH}".`
  ].filter(Boolean);
}

// Bloque que se antepone a cada petición: memoria + cómo aprender + rutinas + últimos mensajes.
function context({ query = '' } = {}) {
  const turns = recentTurns(6);
  return [
    ...memoryHeader(query),
    turns.length ? 'Conversación reciente (de más antigua a más nueva):' : '',
    ...turns.map(t => `Usuario: ${scrubPersonal(t.q)}\nCorvy: ${scrubPersonal(t.a)}`)
  ].filter(Boolean).join('\n');
}

function chatContext(chatId, { limit = 8, query = '' } = {}) {
  const chat = getChat(chatId);
  if (!chat) return context({ query });
  const turns = chat.turns.slice(-limit);
  return [
    ...memoryHeader(query),
    chat.summary ? `Resumen previo del hilo:\n${scrubPersonal(chat.summary)}` : '',
    turns.length ? `Conversación "${chat.title}" (compactada):` : '',
    ...formatTurnsForPrompt(turns, { keepDetailed: 3 })
  ].filter(Boolean).join('\n');
}

// Resumidor en segundo plano (0 cuota principal: usa solo Ollama local o modelo gratis de opencode).
async function maybeSummarizeChat(chatId, { minTurns = 6 } = {}) {
  const chat = getChat(chatId);
  if (!chat || chat.turns.length < minTurns) return null;
  const lastSeq = chat.turns[chat.turns.length - 1]?.seq || 0;
  if (chat.summarySeq && lastSeq - chat.summarySeq < 5) return chat.summary || null;

  const older = chat.turns.slice(0, -3).slice(-12);
  if (!older.length) return null;
  const rawTranscript = older.map((t) => `U: ${scrubPersonal(String(t.q || '').slice(0, 220))}\nC: ${scrubPersonal(String(t.a || '').slice(0, 260))}`).join('\n');
  const prompt = `Resume en máximo 4 viñetas cortas (sin introducción) los acuerdos, archivos/rutas y estado actual de esta conversación:\n\n${rawTranscript}`;

  let summary = '';
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1000) });
    if (r.ok) {
      const models = ((await r.json()).models || []).map((m) => m.name).filter(Boolean);
      const pick = models[0];
      if (pick) {
        const g = await fetch('http://127.0.0.1:11434/api/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(4500),
          body: JSON.stringify({ model: pick, prompt, stream: false, think: false, options: { temperature: 0.1, num_predict: 180 } })
        });
        if (g.ok) summary = String((await g.json()).response || '').trim();
      }
    }
  } catch {}

  if (!summary) {
    try {
      const oc = require('./opencode');
      const freePick = oc.fallbackModels().find((m) => /:free$|-free$|^groq\//i.test(m));
      if (freePick) {
        const res = await oc.run(freePick, prompt, { cwd: DATA_DIR });
        if (res?.ok && res.text) summary = String(res.text).trim();
      }
    } catch {}
  }

  if (!summary) return null;
  const fresh = getChat(chatId);
  if (!fresh) return null;
  fresh.summary = scrubPersonal(summary).slice(0, 700);
  fresh.summarySeq = lastSeq;
  saveChat(fresh);
  return fresh.summary;
}

function deltaChatContext(chatId, sinceSeq = 0, limit = 8) {
  const chat = getChat(chatId);
  if (!chat || !sinceSeq) return '';
  const missed = chat.turns.filter((t) => t.seq > sinceSeq).slice(-limit);
  if (!missed.length) return '';
  return [
    'Turnos recientes en esta conversación ocurridos fuera de esta sesión (tenlos en cuenta como contexto inmediato):',
    ...formatTurnsForPrompt(missed)
  ].join('\n');
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const routineKey = (r) => `${r.time}|${r.prompt}`;

// Una rutina vence si hoy le toca, ya pasó su hora y no se ejecutó hoy. Si el PC estaba apagado a su hora, corre al encender.
function dueRoutines(routines, state, now = new Date()) {
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const today = dayKey(now);
  return (Array.isArray(routines) ? routines : []).filter(r =>
    r && typeof r.prompt === 'string' && r.prompt.trim() && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) &&
    (!Array.isArray(r.days) || r.days.includes(now.getDay())) &&
    hhmm >= r.time && state[routineKey(r)] !== today
  );
}

const loadRoutines = () => readJson(ROUTINES_PATH, []);
const loadState = () => readJson(STATE_PATH, {});

// El estado va en un archivo aparte: así el bot nunca reescribe routines.json mientras la IA lo edita.
function setState(key, value) {
  const state = loadState();
  state[key] = value;
  writeFileAtomic(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}
const markDone = (key, now = new Date()) => setState(key, dayKey(now));

// ============================================================================
// APRENDER SIN IA: enseñanzas, atajos y hábitos
// ============================================================================
const normReq = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Dos pedidos son "el mismo" si comparten al menos 70 % de sus palabras (Jaccard), sin tildes ni signos.
function similarRequest(a, b) {
  const wa = new Set(normReq(a).split(' ').filter((w) => w.length > 2));
  const wb = new Set(normReq(b).split(' ').filter((w) => w.length > 2));
  if (!wa.size || !wb.size) return normReq(a) === normReq(b) && !!normReq(a);
  const inter = [...wa].filter((w) => wb.has(w)).length;
  return inter / (wa.size + wb.size - inter) >= 0.7;
}

/** Turno de IA del mismo hilo, de los últimos 15 min, con un pedido parecido: la respuesta no le sirvió. */
// "No lo hiciste", "te equivocaste", "ni siquiera abriste…", "sigue igual": la respuesta anterior falló aunque el
// pedido nuevo no se parezca al anterior. Sacado de las correcciones reales en los chats.
const CORRECTION_RE = /^(?:(?:no|pero|oye|y)\s*,?\s+)?(?:no\s+(?:lo\s+)?(?:hiciste|abriste|funciona|sirve|qued[oó]|cambi[oó]|se\s+ve|est[aá]n?|era\s+eso|me\s+(?:mostraste|respondiste))|te\s+equivocaste|ni\s+siquiera|sigue\s+(?:igual|sin|mal|fallando)|otra\s+vez\s+(?:mal|lo\s+mismo)|eso\s+no\s+(?:es|era|funciona|sirve)|est[aá]\s+(?:todo\s+)?(?:mal|descuadrado|roto)|no\s+verificaste|inventaste|revisa\s+bien)\b/i;
const isCorrection = (text) => {
  const n = normReq(text);
  return CORRECTION_RE.test(n)
    || /\b(no\s+(lo\s+)?hiciste|te\s+equivocaste|ni\s+siquiera\s+abriste)\b/.test(n)
    || (n.length < 60 && !/\b(mi|el|la)\s+(wifi|internet|pc|mouse|teclado|audio|microfono)\b/.test(n) && /\bno\s+(funciona|sirve|anda)\b/.test(n));
};

// Lo que se dice muchas veces sin que nada haya fallado: "sí", "listo", "continúa", "haz push", "reinicia".
const GO_ON = '(?:si|ya|ok|okey|dale|bueno|listo|adelante|perfecto|hazlo|sigue|continua|continuemos|sigamos|prosigue)';
const GO_ON_RE = new RegExp(`^${GO_ON}(?: (?:${GO_ON}|por favor|porfa|con eso|con todo|asi|nomas|no mas))*$`);
const REPEATABLE_RE = new RegExp(`^(?:${GO_ON} )*(?:(?:dile a \\w+ que )?(?:haz|hace|hacer|haga)(?: un| el)? (?:commit|push|deploy|build)|commit\\w*|push\\w*|sub(?:e|ir|elo)|public\\w+|despliega\\w*|reinicia\\w*|actualiza\\w*|compila\\w*|siguiente|otr[oa]|prueba\\w*|revisa(?:lo)? de nuevo)\\b`);
const isGoOn = (text) => GO_ON_RE.test(normReq(text));
// Datos concretos del pedido (hash, número, enlace): si cambian, es otro pedido con la misma redacción.
const specifics = (s) => (normReq(s).match(/\b\w*\d\w*\b/g) || []).sort().join(' ');
const ATTACH_ONLY = 'Analiza los archivos adjuntos y dime qué contienen o qué puedo hacer con ellos.';
const attachKey = (list) => (list || []).map((p) => path.basename(String(p?.path || p))).sort().join('|');

function findRetry(chatId, text, isAiEngine, now = Date.now(), attachments = []) {
  const chat = getChat(chatId);
  if (!chat) return null;
  const correction = isCorrection(text);
  for (let i = chat.turns.length - 1; i >= 0; i--) {
    const t = chat.turns[i];
    if (now - Date.parse(t.t) > (correction ? 30 : 15) * 60000) break;
    if (!isAiEngine(t.engine)) continue;
    if (correction) return { ...t, correction: true };
    if (!similarRequest(t.q, text)) continue;
    if (isGoOn(text) || REPEATABLE_RE.test(normReq(text)) || specifics(t.q) !== specifics(text)) return null;
    if (attachKey(t.attachments) !== attachKey(attachments)) return null; // otra captura, otro pedido
    if (/^Detuve esta tarea/.test(String(t.a || ''))) return null; // lo paró el usuario: no falló
    return t;
  }
  return null;
}

/** "recuerda que…", "olvida que…", "cuando diga X haz Y", "qué sabes de mí", "mis atajos", "borra el atajo X". */
function matchTeach(text) {
  const t = String(text || '').trim().replace(/^corvy[,:]?\s+/i, '');
  let m;
  if ((m = t.match(/^(?:recuerda|aprende|anota|ten en cuenta|no olvides)\s+que\s+([\s\S]{3,300})$/i))) return { type: 'remember', fact: m[1].trim().replace(/[.\s]+$/, '') };
  if ((m = t.match(/^olvida\s+(?:que|lo de|lo que sabes de)\s+(.{3,200})$/i))) return { type: 'forget', what: m[1].trim() };
  if ((m = t.match(/^cuando\s+(?:te\s+)?(?:diga|escriba|ponga)\s+["«“']?(.{2,60}?)["»”']?\s*[,:]?\s+(?:haz|has|tienes que|debes|quiero que)\s+([\s\S]{3,400})$/i))) {
    return { type: 'shortcut', trigger: m[1].trim(), prompt: m[2].trim().replace(/[.\s]+$/, '') };
  }
  const n = normReq(t);
  if (/^(que sabes|que recuerdas|que has aprendido) (de|sobre) mi$/.test(n)) return { type: 'recall' };
  if (/^(mis atajos|que atajos tengo|ver atajos)$/.test(n)) return { type: 'list_shortcuts' };
  if ((m = n.match(/^(?:borra|elimina|quita) el atajo (.+)$/))) return { type: 'delete_shortcut', trigger: m[1] };
  return null;
}

const readMemoryLines = () => { try { return fs.readFileSync(MEMORY_PATH, 'utf8').split('\n'); } catch { return []; } };

// La revisión nocturna reescribe la memoria con IA: guarda antes una copia por día (las últimas 7).
function backupMemory(now = new Date()) {
  fs.mkdirSync(MEMORY_BACKUPS_DIR, { recursive: true });
  fs.writeFileSync(path.join(MEMORY_BACKUPS_DIR, `memory-${dayKey(now)}.md`), scrubPersonal(fs.readFileSync(MEMORY_PATH, 'utf8')), 'utf8');
  for (const f of fs.readdirSync(MEMORY_BACKUPS_DIR).sort().reverse().slice(7)) fs.unlinkSync(path.join(MEMORY_BACKUPS_DIR, f));
}

function remember(fact) {
  const lines = readMemoryLines();
  const key = normReq(fact);
  if (lines.some((l) => normReq(l).includes(key))) return false;
  const body = lines.join('\n').replace(/\s+$/, '');
  fs.writeFileSync(MEMORY_PATH, `${body}${body ? '\n' : ''}- ${cap(fact)}\n`, 'utf8');
  return true;
}

// Borra las líneas que contienen todas las palabras importantes de lo pedido.
function forget(what) {
  const words = normReq(what).split(' ').filter((w) => w.length > 3);
  if (!words.length) return [];
  const lines = readMemoryLines();
  const gone = lines.filter((l) => l.trim() && words.every((w) => normReq(l).includes(w)));
  if (gone.length) fs.writeFileSync(MEMORY_PATH, lines.filter((l) => !gone.includes(l)).join('\n'), 'utf8');
  return gone.map((l) => l.replace(/^[-•*]\s*/, '').trim());
}

const loadShortcuts = () => { const l = readJson(SHORTCUTS_PATH, []); return Array.isArray(l) ? l : []; };
const saveShortcuts = (list) => writeFileAtomic(SHORTCUTS_PATH, JSON.stringify(list, null, 2), 'utf8');

// run: comandos seguros que repiten el pedido sin IA (src/ai/recipes.js); sin run, el atajo va al modelo.
function addShortcut(trigger, prompt, { pinned = false, run = null } = {}) {
  const key = normReq(trigger);
  const list = loadShortcuts().filter((s) => normReq(s.trigger) !== key);
  list.push({ trigger: String(trigger).trim().slice(0, 60), prompt: String(prompt).trim().slice(0, 400), pinned, uses: 0, createdAt: new Date().toISOString(), ...(run?.length ? { run } : {}) });
  saveShortcuts(list);
}

function deleteShortcut(trigger) {
  const key = normReq(trigger);
  const list = loadShortcuts();
  const next = list.filter((s) => normReq(s.trigger) !== key);
  if (next.length !== list.length) saveShortcuts(next);
  return next.length !== list.length;
}

/** Si el mensaje es exactamente un atajo, devuelve lo que hay que pedir en su lugar (y cuenta el uso). */
function findShortcut(text) {
  const key = normReq(text);
  if (!key) return null;
  const list = loadShortcuts();
  const hit = list.find((s) => normReq(s.trigger) === key);
  if (!hit) return null;
  hit.uses = (hit.uses || 0) + 1;
  saveShortcuts(list);
  return hit;
}
const expandShortcut = (text) => findShortcut(text)?.prompt || null;

/** Ejecuta una enseñanza y devuelve la respuesta para el chat. */
function applyTeach(intent) {
  if (intent.type === 'remember') {
    if (scrubPersonal(intent.fact) !== intent.fact) return 'Eso trae datos personales, así que no lo guardo. Cuando lo necesite, lo leo de su documento o te lo pido.';
    return remember(intent.fact) ? `Anotado: ${intent.fact}.` : 'Eso ya lo tenía anotado.';
  }
  if (intent.type === 'forget') {
    const gone = forget(intent.what);
    return gone.length ? `Listo, olvidé:\n${gone.map((g) => `• ${g}`).join('\n')}` : 'No tenía nada anotado sobre eso.';
  }
  if (intent.type === 'shortcut') {
    addShortcut(intent.trigger, intent.prompt);
    return `Atajo guardado: cuando escribas "${intent.trigger}" haré: ${intent.prompt}.`;
  }
  if (intent.type === 'recall') {
    const facts = readMemoryLines().map((l) => l.trim()).filter(Boolean);
    return facts.length ? `Esto es lo que sé de ti:\n${facts.slice(-40).map((l) => (l.startsWith('-') || l.startsWith('•') ? `• ${l.slice(1).trim()}` : l)).join('\n')}` : 'Todavía no tengo nada anotado. Dime "recuerda que…" y lo guardo.';
  }
  if (intent.type === 'list_shortcuts') {
    const list = loadShortcuts();
    return list.length ? `Tus atajos:\n${list.map((s) => `• "${s.trigger}" → ${s.prompt}${s.pinned ? ' (botón fijo)' : ''}`).join('\n')}` : 'No tienes atajos. Prueba: cuando diga "buenas noches" haz bloquear el PC y apagar la pantalla.';
  }
  if (intent.type === 'delete_shortcut') return deleteShortcut(intent.trigger) ? `Borré el atajo "${intent.trigger}".` : `No tengo un atajo "${intent.trigger}".`;
  return null;
}

const minuteOfDay = (d) => d.getHours() * 60 + d.getMinutes();
const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const toHHMM = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
// Pedidos que no son hábitos: los que Corvy escribió solo, confirmaciones y charla corta.
const IGNORE_REQ = /^(si|no|ok|dale|gracias|listo|hola|chao|vale|bueno|perfecto|ya)$/;

// Misma intención aunque cambien artículos, plurales o el nombre del asistente al inicio.
const STOP = new Set(['el', 'la', 'los', 'las', 'mi', 'mis', 'tu', 'un', 'una', 'de', 'del', 'en', 'a', 'y', 'que', 'me', 'por', 'favor', 'porfa', 'corvy', 'oye', 'hola', 'puedes', 'podrias']);
const intentWords = (k) => new Set(String(k).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map((w) => w.replace(/(es|s)$/, '')));
function sameIntent(a, b) {
  if (a === b) return true;
  const wa = intentWords(a), wb = intentWords(b);
  if (!wa.size || !wb.size) return false;
  const inter = [...wa].filter((w) => wb.has(w)).length;
  return inter / (wa.size + wb.size - inter) >= 0.75;
}

function recentRequests(days, now) {
  const since = now.getTime() - days * 86400000;
  return readJsonl(HISTORY_PATH)
    .filter((e) => e.q && !String(e.q).startsWith('(') && Date.parse(e.t) >= since)
    .map((e) => ({ ...e, key: normReq(e.q), d: new Date(e.t) }))
    .filter((e) => e.key.length >= 4 && e.key.length <= 90 && !IGNORE_REQ.test(e.key));
}

/**
 * Ideas a partir de lo que pide seguido (últimos 30 días, sin IA):
 *   rutina -> lo pidió en 3+ días distintos a una hora parecida (±60 min)
 *   atajo  -> lo pidió 3+ veces, a cualquier hora
 * Nunca repite lo que ya es rutina, atajo o fue descartado.
 */
function ideas(now = new Date(), { history = null } = {}) {
  const reqs = history || recentRequests(30, now);
  const state = loadState();
  const dismissed = state.ideasDismissed || {};
  const taken = new Set([...loadRoutines().map((r) => normReq(r?.prompt)), ...loadShortcuts().flatMap((s) => [normReq(s.trigger), normReq(s.prompt)])]);
  // Pedidos parecidos cuentan juntos ("revisa mis correos" = "revisa el correo").
  const groups = new Map();
  for (const e of reqs) {
    const g = [...groups.keys()].find((k) => sameIntent(k, e.key)) || e.key;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  }
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 3 || list.some((e) => taken.has(e.key))) continue;
    const text = list[list.length - 1].q.trim();
    const mid = median(list.map((e) => minuteOfDay(e.d)));
    const near = list.filter((e) => Math.abs(minuteOfDay(e.d) - mid) <= 60);
    const nearDays = new Set(near.map((e) => dayKey(e.d))).size;
    const idea = nearDays >= 3
      ? { id: `routine:${key}`, type: 'routine', prompt: text, time: toHHMM(Math.floor(mid / 5) * 5), count: list.length, text: `Pides "${text}" casi todos los días cerca de las ${toHHMM(Math.floor(mid / 5) * 5)}. ¿Lo hago solo a esa hora?` }
      : { id: `shortcut:${key}`, type: 'shortcut', prompt: text, count: list.length, text: `Has pedido "${text}" ${list.length} veces. ¿Lo dejo como botón de un toque?` };
    idea.variants = [...new Set(list.map((e) => e.q.trim()))];
    // Si alguna vez se resolvió solo con comandos seguros, el botón lo repite sin IA.
    if (idea.type === 'shortcut' && idea.variants.some((q) => recipes.get(q))) idea.text = `Has pedido "${text}" ${list.length} veces. ¿Lo dejo como botón? Lo hago al instante y sin gastar tokens.`;
    if (!dismissed[idea.id]) out.push(idea);
  }
  return out.sort((a, b) => b.count - a.count).slice(0, 3);
}

function acceptIdea(id, now = new Date()) {
  const idea = ideas(now).find((i) => i.id === id);
  if (!idea) return null;
  if (idea.type === 'routine') {
    const list = loadRoutines();
    list.push({ time: idea.time, days: null, prompt: idea.prompt });
    writeFileAtomic(ROUTINES_PATH, JSON.stringify(list, null, 2), 'utf8');
    return `Programado todos los días a las ${idea.time}: ${idea.prompt}`;
  }
  const run = [...idea.variants].reverse().map((q) => recipes.get(q)).find(Boolean) || null;
  addShortcut(idea.prompt, idea.prompt, { pinned: true, run });
  return `Listo, "${idea.prompt}" quedó como botón.`;
}

function dismissIdea(id) {
  const d = loadState().ideasDismissed || {};
  d[String(id).slice(0, 140)] = new Date().toISOString();
  setState('ideasDismissed', d);
}

const EVENT_LABELS = { lock: 'Bloquear PC', screenoff: 'Apagar pantalla', away: 'Modo ausente', back: 'Volver del modo ausente', open_folder: 'Abrir carpeta', screenshot: 'Captura de pantalla', clipboard: 'Portapapeles del PC' };

/**
 * Lo que suele hacer a esta hora (±45 min) en 2+ días distintos de las últimas 3 semanas, más los botones fijados.
 * Devuelve [{ label, kind: 'ask' | 'action', value }] para mostrar como botones.
 */
function forNow(now = new Date(), { history = null, events = null } = {}) {
  const since = now.getTime() - 21 * 86400000;
  const nowMin = minuteOfDay(now);
  const close = (d) => Math.abs(minuteOfDay(d) - nowMin) <= 45 && d.getTime() >= since && dayKey(d) !== dayKey(now);
  const score = new Map();
  const bump = (key, item, d) => {
    const s = score.get(key) || { ...item, days: new Set() };
    s.days.add(dayKey(d));
    score.set(key, s);
  };
  for (const e of history || recentRequests(21, now)) if (close(e.d)) bump(`ask:${e.key}`, { label: e.q.trim().slice(0, 48), kind: 'ask', value: e.q.trim() }, e.d);
  for (const e of events || readJsonl(EVENTS_PATH)) {
    const d = new Date(e.t);
    if (!EVENT_LABELS[e.type] || !close(d)) continue;
    bump(`act:${e.type}:${e.value || ''}`, { label: e.value && e.type === 'open_folder' ? `Abrir ${e.value}` : EVENT_LABELS[e.type], kind: 'action', value: { type: e.type, value: e.value } }, d);
  }
  const habitual = [...score.values()].filter((s) => s.days.size >= 2).sort((a, b) => b.days.size - a.days.size)
    .map(({ days, ...s }) => s);
  const pinned = loadShortcuts().filter((s) => s.pinned).map((s) => ({ label: s.trigger.slice(0, 48), kind: 'ask', value: s.trigger }));
  const seen = new Set();
  return [...habitual, ...pinned].filter((s) => { const k = `${s.kind}:${normReq(s.label)}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

module.exports = {
  MEMORY_PATH, HISTORY_PATH, ROUTINES_PATH, CHATS_DIR, RECENT_FILES_PATH, SHORTCUTS_PATH,
  init, scrubPersonal, backupMemory, logTurn, logEvent, recentTurns, historyCount, context, chatContext, deltaChatContext, maybeSummarizeChat, summarizeTurnOneLine,
  similarRequest, findRetry, isGoOn, isCorrection, matchTeach, applyTeach, expandShortcut, findShortcut, sameIntent, loadShortcuts, addShortcut, deleteShortcut, ideas, acceptIdea, dismissIdea, forNow,
  getRecentFiles, recordRecentFile,
  listChats, getChat, createChat, ensureChat, namedChat, renameChat, deleteChat, clearChat, appendChatTurn, rateTurn,
  dueRoutines, routineKey, loadRoutines, loadState, setState, markDone, dayKey
};

if (require.main === module) {
  const assert = require('assert');
  const routines = [
    { time: '09:00', days: null, prompt: 'gmail' },
    { time: '18:30', days: [1, 2, 3, 4, 5], prompt: 'resumen' },
    { time: '9:00', prompt: 'hora mal escrita' },
    { time: '08:00', prompt: '   ' },
    'basura'
  ];
  const wed10 = new Date(2026, 10, 11, 10, 0); // miércoles
  assert.deepStrictEqual(dueRoutines(routines, {}, wed10).map(r => r.prompt), ['gmail']);
  assert.deepStrictEqual(dueRoutines(routines, {}, new Date(2026, 10, 11, 19, 0)).map(r => r.prompt), ['gmail', 'resumen']);
  assert.deepStrictEqual(dueRoutines(routines, {}, new Date(2026, 10, 14, 19, 0)).map(r => r.prompt), ['gmail']); // sábado
  assert.deepStrictEqual(dueRoutines(routines, {}, new Date(2026, 10, 11, 8, 59)), []);
  assert.deepStrictEqual(dueRoutines(routines, { '09:00|gmail': dayKey(wed10) }, wed10), []);
  assert.deepStrictEqual(dueRoutines('no es lista', {}, wed10), []);

  // Test de hilos y delta context sin ensuciar history.jsonl real
  const os = require('os');
  const tmpChat = createChat('Test hilo');
  try {
    tmpChat.turns.push({ seq: 1, t: 'x', q: 'convierte audios ogg', a: 'Listo [ARCHIVO: C:\\tmp\\a1.mp3]', attachments: [], engine: 'flash', task: 'files', actions: ['run_command: ffmpeg'], files: ['C:\\tmp\\a1.mp3'] });
    tmpChat.turns.push({ seq: 2, t: 'y', q: 'ram?', a: '10 GB libres', attachments: [], engine: 'PC', task: 'pc', actions: [], files: [] });
    saveChat(tmpChat);
    const full = chatContext(tmpChat.id);
    assert.ok(full.includes('Acciones: run_command') && full.includes('a1.mp3'));
    const delta = deltaChatContext(tmpChat.id, 1);
    assert.ok(!delta.includes('convierte audios ogg') && delta.includes('ram?'), 'delta solo incluye turnos posteriores a seq=1');
    assert.strictEqual(deltaChatContext(tmpChat.id, 2), '');
    // Con >3 turnos, los más antiguos se compactan a 1 línea automáticamente
    tmpChat.turns.push({ seq: 3, t: 'z', q: 'p3', a: 'r3', attachments: [], engine: 'flash', task: 'chat', actions: [], files: [] });
    tmpChat.turns.push({ seq: 4, t: 'w', q: 'p4', a: 'r4', attachments: [], engine: 'flash', task: 'chat', actions: [], files: [] });
    saveChat(tmpChat);
    const compacted = chatContext(tmpChat.id);
    assert.ok(compacted.includes('Resumen de turnos previos:') && compacted.includes('• U: convierte audios ogg'));
    assert.strictEqual(safeChatId('../evil'), null);
    assert.strictEqual(rateTurn(tmpChat.id, 2, 'meh'), null, 'calificación inválida');
    assert.strictEqual(rateTurn(tmpChat.id, 99, null), null, 'turno inexistente');
    assert.deepStrictEqual(rateTurn(tmpChat.id, 2, null, 'nota'), { rating: null, note: '', q: 'ram?' }, 'quitar calificación no guarda nota');
  } finally {
    deleteChat(tmpChat.id);
  }

  // Pedido repetido
  assert.ok(similarRequest('Necesito que revises los documentos del proyecto de titulo, informes eva 1 y 2', 'necesito que revises los documentos del proyecto de título informes eva 1 y 2!'));
  assert.ok(!similarRequest('pasame el apk de corvyos', 'resume mi pc'));
  const rc = createChat('Test reintento');
  try {
    rc.turns.push({ seq: 1, t: new Date().toISOString(), q: 'pasame el apk de corvyos', a: 'no lo encontré', engine: 'gemini-x', actions: [], files: [], attachments: [] });
    saveChat(rc);
    assert.ok(findRetry(rc.id, 'Pásame el APK de corvyOS', (e) => e.startsWith('gemini')));
    assert.strictEqual(findRetry(rc.id, 'Pásame el APK de corvyOS', () => false), null, 'respuestas sin IA no cuentan');
    assert.strictEqual(findRetry(rc.id, 'pasame el apk', (e) => true, Date.now() + 16 * 60000), null, 'pasados 15 min ya no');
    // Repetir la frase no es reintentar: "sí", "continúa", otra captura, otro commit.
    const add = (q, attachments = [], a = 'Listo.') => { rc.turns.push({ seq: rc.turns.length + 1, t: new Date().toISOString(), q, a, engine: 'gemini-x', actions: [], files: [], attachments }); saveChat(rc); };
    for (const q of ['Sí', 'listo', 'Continúa', 'Sí, haz commit y push', 'Sí, commitear y subir', 'reinicia el servidor']) { add(q); assert.strictEqual(findRetry(rc.id, q, () => true), null, q); }
    add('sube a main el commit local abc1234'); assert.strictEqual(findRetry(rc.id, 'sube a main el commit local def5678', () => true), null);
    add(ATTACH_ONLY, ['C:/x/a.png']);
    assert.strictEqual(findRetry(rc.id, ATTACH_ONLY, () => true, Date.now(), ['C:/x/b.png']), null, 'otra captura');
    assert.ok(findRetry(rc.id, ATTACH_ONLY, () => true, Date.now(), ['C:/x/a.png']), 'la misma captura sí');
    add('busca la guia de redes', [], 'Detuve esta tarea a tu pedido.'); assert.strictEqual(findRetry(rc.id, 'busca la guia de redes', () => true), null);
    assert.ok(isGoOn('Sí, dale') && isGoOn('continúa porfa') && !isGoOn('sí, pero cambia el color') && !isGoOn('ya no funciona'));
    // Correcciones reales: cuentan como reintento aunque no se parezcan al pedido anterior.
    for (const q of ['No lo hiciste', 'Te equivocaste de video el primer video es otro', 'Ni siquiera abriste en la web en brave', 'Eso revisa eso, no funciona', 'Está todo descuadrado verifica todo'])
      assert.ok(findRetry(rc.id, q, () => true)?.correction, q);
    for (const q of ['no me gusta el azul, ponlo verde', 'abre spotify', 'no sé qué hora es en Tokio', 'por qué no funciona mi wifi'])
      assert.ok(!isCorrection(q), q);
  } finally { deleteChat(rc.id); }

  // Datos personales: se quitan, sin romper datos técnicos parecidos
  const P = '[pedir al usuario]';
  assert.strictEqual(scrubPersonal('RUT 12.345.678-5 y 9.876.543-k'), `RUT ${P} y ${P}`);
  assert.strictEqual(scrubPersonal('correo ana.perez@ejemplo.cl, cel +56912345678'), `correo ${P}, cel ${P}`);
  assert.strictEqual(scrubPersonal('Folio INACAP 13677961, listo'), `${P}, listo`);
  const tech = 'PC 192.168.0.10, Tailscale 100.64.0.1, 1080p@144Hz, `@estudio.design`, GPU 8 GB, 2026-11-22';
  assert.strictEqual(scrubPersonal(tech), tech);
  assert.ok(/no lo guardo/.test(applyTeach({ type: 'remember', fact: 'mi rut es 12.345.678-5' })));

  // Enseñanzas
  assert.deepStrictEqual(matchTeach('Recuerda que me gusta el café sin azúcar.'), { type: 'remember', fact: 'me gusta el café sin azúcar' });
  assert.deepStrictEqual(matchTeach('olvida lo de el café'), { type: 'forget', what: 'el café' });
  assert.deepStrictEqual(matchTeach('Cuando diga "buenas noches", haz bloquear el PC y apagar la pantalla'), { type: 'shortcut', trigger: 'buenas noches', prompt: 'bloquear el PC y apagar la pantalla' });
  assert.deepStrictEqual(matchTeach('¿Qué sabes de mí?'), { type: 'recall' });
  assert.strictEqual(matchTeach('recuérdame mañana pagar la luz'), null);

  // Hábitos (historial inyectado, no toca archivos)
  const at = (day, h, m, q) => { const d = new Date(2026, 10, day, h, m); return { q, t: d.toISOString(), d, key: normReq(q) }; };
  const hist = [
    at(10, 8, 5, 'Zeta revisa mis correos'), at(11, 8, 20, 'zeta revisa mis correos'), at(12, 7, 55, 'Zeta revisa mis correos!'),
    at(10, 14, 0, 'Zeta pon lofi'), at(11, 22, 0, 'zeta pon lofi'), at(13, 3, 0, 'zeta pon lofi'),
    at(12, 9, 0, 'zeta una sola vez')
  ];
  const got = ideas(new Date(2026, 10, 14, 12), { history: hist });
  assert.deepStrictEqual(got.map((i) => [i.type, i.time || '']), [['routine', '08:05'], ['shortcut', '']]);
  assert.ok(sameIntent(normReq('Corvy revisa mis correos'), normReq('revisa el correo')), 'parecidos cuentan juntos');
  assert.ok(!sameIntent(normReq('pon lofi'), normReq('pon reggaeton')));
  const hist2 = [at(10, 14, 0, 'revisa mis correos'), at(11, 22, 0, 'revisa el correo'), at(13, 3, 0, 'Corvy, revisa mis correos')];
  assert.strictEqual(ideas(new Date(2026, 10, 14, 12), { history: hist2 })[0]?.count, 3);
  const now = new Date(2026, 10, 14, 8, 10);
  const fn = forNow(now, { history: hist, events: [{ t: new Date(2026, 10, 11, 8, 30).toISOString(), type: 'lock' }, { t: new Date(2026, 10, 12, 8, 0).toISOString(), type: 'lock' }] });
  assert.ok(fn.some((x) => x.kind === 'ask' && /revisa mis correos/i.test(x.value)));
  assert.ok(fn.some((x) => x.kind === 'action' && x.value.type === 'lock'));
  assert.ok(!fn.some((x) => /lofi/.test(x.label)), 'lofi no es de esta hora');
  console.log('OK brain.js');
}
