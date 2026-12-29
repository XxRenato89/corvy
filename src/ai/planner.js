#!/usr/bin/env node
/**
 * Corvy — Auto-Planificador y Motor de Misiones de Bajo Consumo (Modo JARVIS).
 *
 * 1. shouldPlan(text): clasificador 0-tokens. Pedidos simples van directo (0 overhead);
 *    /plan <pedido> o tareas compuestas multi-paso generan un plan estructurado.
 * 2. generatePlan(goal): usa modelo barato (ask.js auto -> opencode/ollama/chat, ~300 tokens)
 *    y asigna automáticamente el especialista más adecuado a cada paso.
 * 3. runMission(id, deps): ejecuta paso a paso en frío, persiste checkpoints en data/missions.json,
 *    pausa en pasos con needsApproval:true y permite aprobar, saltar o reintentar sin perder avances.
 *
 * Autotest: node src/ai/planner.js selftest
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..');
let MISSIONS_FILE = path.join(ROOT, 'data', 'missions.json');

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeFileAtomic(f, JSON.stringify(obj, null, 2), 'utf8');
};

// Señales 0-tokens de tarea compuesta multi-paso.
// Un plan reparte pasos en frío entre especialistas y tarda minutos (mediana 141 s contra 25 s de un pedido directo).
// Solo se arma si lo piden o si es un proyecto nuevo; «haz X y luego revisa Y» lo hace Corvy de corrido.
const PLAN_REQUEST_RE = /\b(misi[oó]n\s*1\b|por\s+misiones|con\s+especialistas|(?:arma|haz|hazme|prepara|crea)\s+(?:un\s+)?plan\s+y\s+(?:luego\s+)?(?:s[ií]guelo|ejec[uú]talo|hazlo|c[uú]mplelo)|(?:crea|hazme|desarrolla|construye)\s+(?:una?\s+)?(?:app|aplicaci[oó]n|proyecto|sistema)\b)/i;
const STEP_HEADING_RE = /^(?:misi[oó]n|paso|punto|fase|etapa)\s+\d/i;
const SIMPLE_SKIP_RE = /^(hola|buenas|gracias|ok|listo|continua|qu[eé]\s+hora|sube|baja|silencia|pausa|abre\s+\S+$|pon\s+m[uú]sica)/i;
// Solo acciones externas realmente irreversibles piden permiso; desarrollo local, ediciones de código, pruebas y diseño corren autónomos.
const SENSITIVE_BASE_RE = /\b(git\s+push\b|env[ií]a\w*\s+(un\s+)?(correo|mail|whatsapp|mensaje)\s+a\b|transferir\s+dinero|realizar\s+pago)\b/i;
// El usuario pidió esperar su visto bueno ("con mi sí", "pídeme confirmación"): ese paso pausa aunque sea local.
// Sin \b final: en JS no hay límite de palabra después de "í".
const USER_GATE_RE = /\b(con\s+mi\s+(s[ií]|ok|visto\s+bueno|confirmaci[oó]n|aprobaci[oó]n)|cuando\s+te\s+(d[eé]|confirme)\s+(el\s+)?(s[ií]|ok)|esper\w*\s+(a\s+)?mi\s+(s[ií]|ok|confirmaci[oó]n|aprobaci[oó]n))(?=[\s,.;:!?)]|$)/i;
const SENSITIVE_STEP_RE = { test: (s) => SENSITIVE_BASE_RE.test(s) || USER_GATE_RE.test(s) };
const BROWSER_PC_RE = /\b(navegador|chrome|brave|whatsapp|gmail|correo|pesta[nñ]a|captura|pantalla|volumen|pc-ctl|browser-ctl|localhost:\d+|https?:\/\/)\b/i;
const TRANSIENT_ERR_RE = /\b(timeout|timed?\s*out|etimedout|econnreset|econnrefused|429|quota|rate.?limit|too many requests|sin respuesta|overloaded|503|502|504|temporar)/i;
const NO_PROGRESS_RE = /^(sin respuesta\.?|error[:\s]|no pude\b|timeout\b|fall[oó]\b)/i;
// Un informe que abre diciendo que no se hizo ("No se indicó ninguna URL…") no es un paso terminado, aunque sea largo.
const NOT_DONE_RE = /^(?:no\s+(?:pude|logr[eé]|se\s+pudo|fue\s+posible|se\s+(?:indic[oó]|especific[oó]|entreg[oó])|tengo\s+(?:acceso|permiso)))(?=[\s,.:]|$)/i;
// Lo que solo puede hacer Corvy (navegador, PC, cuentas, git, publicar): el modelo rápido responde texto y no lo ejecuta.
const NEEDS_CORVY_RE = /\b(app\s*store|apple\s*connect|testflight|play\s*console|inicia\w*\s+sesi[oó]n|commit\w*|git|push|deploy\w*|despl[ie]+g\w*|vercel|render|eas|builds?|emulador|instala\w*|descarga\w*|discord)\b/i;
// Pensar en voz alta no es una orden: "era un caso hipotético", "solo para conversar", "no hagas nada".
const TALK_RE = /\b(caso\s+hipot[eé]tico|hipot[eé]ticamente|(?:solo|solamente|s[oó]lo)\s+(?:es\s+)?(?:para\s+)?convers(?:ar|emos|ando)|no\s+vamos\s+a\s+hacer\s+nada|no\s+ten[ií]as\s+que\s+hacerlo|no\s+lo\s+hagas\s+(?:todav[ií]a|a[uú]n)|(?:todav[ií]a|a[uú]n)\s+no\s+(?:lo\s+)?hagas|no\s+hagas\s+nada(?!\s+m[aá]s)|a\s+eso\s+me\s+refiero|qu[eé]\s+pasar[ií]a\s+si|supongamos\s+que|imagina\s+que)(?=[\s,.:;?!]|$)|^(?:¿\s*)?(?:crees\s+(?:t[uú]\s+)?que|qu[eé]\s+(?:opinas|te\s+parece|piensas))(?=[\s,?]|$)/i;
const DEFERRED_ONLY_RE = /(?:^|\n)\s*(?:con\s+esto\s+verificado[^.\n]*,\s*)?(?:paso\s+a\b|voy\s+a\b|el\s+siguiente\s+paso\s+es\b|listo\s+para\s+(?:pasar|iniciar)\b|quedo\s+atento\s+a\s+tu\s+respuesta|¿seguimos\s+ahora|¿con\s+qu[eé]\s+misi[oó]n\s+partimos)/i;
// Detecta cuando el cierre del mensaje dejó trabajo en curso ("apenas termine te muestro", "ahora estoy tomando la captura...") o solo anunció que va a empezar ("First, let me load...", "Voy a revisar...").
const INCOMPLETE_TAIL_RE = /(apenas\s+termine\w*\s+te\s+(muestro|aviso|confirmo|paso)|en\s+cuanto\s+termine\w*\s+(te\s+|verifico|contin[uú]o|muestro)|sigo\s+esperando\s+que\s+termine|ahora\s+estoy\s+(tomando|verificando|revisando|probando|corriendo|levantando|compilando)|estoy\s+(verificando|tomando|probando|revisando|compilando)[^.\n]{0,90}(apenas|en\s+cuanto|te\s+muestro)|quedo\s+atento\s+a\s+tu\s+respuesta|listo\s+para\s+(pasar\s+a|iniciar)\s+la\s+misi[oó]n|¿seguimos\s+ahora\s+con|(?:first,\s*)?(?:let\s+me|i['’]?ll)\s+(?:load|inspect|check|read|start|review|look\s+at)\b|^(?:voy\s+a|primero\s+(?:voy\s+a|revisar[eé]|cargar[eé])|d[eé]jame\s+(?:revisar|ver|inspeccionar))\b)/i;
const NO_PLAN_RE = /\b(no\s+(necesitas|hace\s+falta|hagas|armes|quiero)\s+(un\s+|el\s+)?plan|sin\s+plan)\b/i;
const STALE_RUNNING_MS = 30 * 60 * 1000;
const QUESTION_TAG_RE = /\n*\[PREGUNTA\][^\n]*/gi;

// Límites configurables en data/config.json -> "planner": { maxSteps, stepTimeoutMs, coldTimeoutMs, maxRounds, maxTokens, review }.
const plannerConfig = () => { const c = readJson(path.join(ROOT, 'data', 'config.json'), {}); return (c && typeof c.planner === 'object' && c.planner) || {}; };
const clampInt = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def; };
const DEFAULT_STEP_TIMEOUT_MS = clampInt(plannerConfig().stepTimeoutMs, 30000, 1800000, 120000);
const COLD_AGENT_TIMEOUT_MS = clampInt(plannerConfig().coldTimeoutMs, 60000, 1800000, 240000);
const DEFAULT_RETRY_DELAY_MS = 3500;
const DEFAULT_MAX_STEP_ATTEMPTS = 2;
const DEFAULT_MAX_RECOVERY_CALLS = 2;
const MAX_TOTAL_STEPS = clampInt(plannerConfig().maxSteps, 2, 25, 8);
const DEFAULT_MAX_ROUNDS = clampInt(plannerConfig().maxRounds, 0, 3, 2);
const HARD_MAX_ROUNDS = 3;
const DEFAULT_MAX_TOKENS = clampInt(plannerConfig().maxTokens, 20000, 5000000, 600000);
// Comandos que el planner puede correr solo para verificar un paso (build/tests): nada que borre, publique o instale global.
const VERIFY_CMD_RE = /^(?:npm\s+(?:run\s+[\w:-]+|test|ci)|pnpm\s+(?:run\s+)?[\w:-]+|yarn\s+(?:run\s+)?[\w:-]+|npx\s+(?:tsc|vue-tsc|eslint|vitest\s+run)\b[^&|;]*|node\s+[\w./\\-]+\.m?js(?:\s+[\w:-]+)*|python\s+-m\s+(?:pytest|compileall)\b[^&|;]*|pytest\b[^&|;]*|cargo\s+(?:build|test|check)\b[^&|;]*|go\s+(?:build|test|vet)\b[^&|;]*)$/i;

const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

function cleanTitle(raw, max = 72) {
  const s = String(raw || '').replace(/\s+/g, ' ').replace(/^[\s•*\-–—:\d.)]+/, '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.55 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

// Muletillas de dictado que no aportan al título ("Sí porfa", "oye", "necesito que", "por favor"...).
const FILLER_RE = /^(?:(?:s[ií]|ok(?:ey)?|ya|bueno|dale|perfecto|listo|oye|ya\s+pues|porfa(?:vor)?|por\s+favor|entonces|ahora(?:\s+s[ií])?|ahora\s+bien|y|pero|mira|necesito\s+que|quiero\s+que|me\s+gustar[ií]a\s+que|podr[ií]as|puedes|si\s+puedes|empiezo\s+con\s+eso|empieza\s+con\s+eso|hazlo|haz\s+que)(?=[\s,.:;!]|$)[\s,.:;!]*)+/i;

// Título determinista (0 tokens) cuando no hay modelo: primera cláusula útil, sin muletillas ni contexto pegado.
function titleFromGoal(goal = '', max = 60) {
  let s = String(goal || '')
    .replace(/^\[[^\]]*\]\s*/, '') // [Ejecutar en el equipo remoto ...]
    .split(/\n/).map((l) => l.replace(/^[\s•*\-–—\d.)]+/, '').trim()).find((l) => l.length > 3 && !/:\s*$/.test(l)) || String(goal || '');
  s = s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) s = s.replace(FILLER_RE, '').trim();
  s = s.split(/\s*(?:[.;!?]\s|,\s+(?:y\s+)?(?:luego|despu[eé]s|adem[aá]s)\b|\s+y\s+(?:luego|despu[eé]s|tambi[eé]n|adem[aá]s)\b|→)/i)[0].trim();
  s = s.replace(/[\s,.:;!?¿¡]+$/, '').replace(/^[¿¡]/, '');
  if (!s) return 'Plan sin título';
  return cleanTitle(s.charAt(0).toUpperCase() + s.slice(1), max);
}

const TITLE_RULES = 'El título resume la tarea en 3 a 8 palabras, en español, empieza con verbo en infinitivo o sustantivo (ej: "Revisar rechazo de Apple", "Rediseñar panel de anfitrión MiApp"), sin copiar muletillas del pedido ni terminar en puntos suspensivos.';

// Llamada rápida de una sola vuelta (Gemini flash-lite, ~2 s) para planes y títulos. null si no hay clave o falla.
async function quickLlm(prompt, timeoutMs = 20000) {
  let gemini;
  try { gemini = require('./gemini'); if (!gemini.resolveApiKey().key) return null; } catch { return null; }
  let timer;
  try {
    const r = await Promise.race([
      gemini.ask(prompt, { model: gemini.MODELS?.fast }),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })
    ]);
    return r?.ok && r.text ? r.text : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

async function generateTitle(goal) {
  const txt = await quickLlm(`Escribe SOLO el título (sin comillas ni nada más) de este pedido. ${TITLE_RULES}\nPedido: "${String(goal).slice(0, 1500)}"`, 10000);
  const t = cleanTitle(String(txt || '').split('\n').find((l) => l.trim()) || '', 72).replace(/^["'«“]+|["'»”.]+$/g, '').trim();
  return t && t.length >= 4 && !t.endsWith('…') ? t : titleFromGoal(goal);
}

function inferOwner(text = '') {
  const t = String(text || '');
  if (BROWSER_PC_RE.test(t) || /\b(forja|capturas?|dise[nñ]o\s+visual|panel\s+de\s+anfitri[oó]n|abre\s+la\s+web)\b/i.test(t)) return 'corvy';
  if (/\b(seguridad|rls|cors|csp|hsts|secretos|vulnerab|sanitizaci[oó]n|cabeceras)\b/i.test(t)) return 'secret';
  if (/\b(qa\b|e2e|end[- ]to[- ]end|links?\s+rotos|accesibilidad|wcag|validaci[oó]n\s+end)\b/i.test(t)) return 'inspector';
  if (/\b(base\s+de\s+datos|sql|supabase|postgres|sqlite|migraci[oó]n|esquema)\b/i.test(t)) return 'archi';
  if (/\b(optimiza\w*\s+im[aá]genes|webp|compresi[oó]n\s+de\s+im[aá]genes)\b/i.test(t)) return 'pixel';
  if (/\b(blender|model(?:o|ar|ado|a)\s+(?:en\s+)?3d|impres(?:i[oó]n|ora)\s+3d|\.?(?:stl|glb|blend))\b/i.test(t)) return 'modeler';
  if (/\b(edita\w*\s+(?:el\s+|la\s+|un\s+|una\s+|este\s+|esta\s+)?(?:video|foto|audio|clip)|photoshop|gimp|davinci|premiere|capcut|audacity)\b/i.test(t)) return 'editor';
  if (/\b(informe|excel|pdf|word|docx|pptx|entregable)\b/i.test(t)) return 'office';
  return 'corvy';
}

function isIncompleteTail(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  const tail = s.slice(-260);
  return INCOMPLETE_TAIL_RE.test(tail);
}

function isAskingPermissionOrDeferred(text = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/\[PREGUNTA\]/i.test(s) && s.length < 700) return true;
  if (isIncompleteTail(s)) return true;
  // Si solo anunció lo que va a hacer después sin reportar cambios concretos (editó/corrigió/implementó/creó/pasó/compiló).
  const didConcreteWork = /\b(actualic[eé]|correg[ií]|implement[eé]|agregu[eé]|cre[eé]|modifiqu[eé]|compil[oó]|pas[oó]\s+completo|pruebas?\s+pasaron|guard[eé]|elimin[eé]|actualizado|corregido|implementado|archivo\s+modificado|\[ARCHIVO:)\b/i.test(s);
  if (!didConcreteWork && DEFERRED_ONLY_RE.test(s)) return true;
  return false;
}

// Criterios verificables de un paso ("TERMINADO CUANDO"): el planner los ejecuta y decide con ellos, no con el texto.
function normalizeVerify(raw) {
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  const out = [];
  for (const v of list.slice(0, 4)) {
    if (typeof v === 'string') {
      const t = v.trim();
      if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\b/i.test(t)) out.push({ type: 'url', url: t });
      else if (VERIFY_CMD_RE.test(t)) out.push({ type: 'cmd', cmd: t });
      else if (/^(?:[a-z]:)?[\w./\\ ~-]+\.[a-z0-9]{1,6}$/i.test(t)) out.push({ type: 'file', path: t });
      continue;
    }
    if (!v || typeof v !== 'object') continue;
    if (v.type === 'cmd' && VERIFY_CMD_RE.test(String(v.cmd || '').trim())) out.push({ type: 'cmd', cmd: String(v.cmd).trim() });
    else if (v.type === 'url' && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/i.test(String(v.url || ''))) out.push({ type: 'url', url: String(v.url) });
    else if (v.type === 'file' && v.path) out.push({ type: 'file', path: String(v.path).slice(0, 260) });
  }
  return out;
}

function makeStep({ idx, title, owner, prompt, dependsOn = null, needsApproval = false, verify = null, epic = '' }) {
  const cleanT = cleanTitle(title || `Paso ${idx}`, 84);
  const cleanP = String(prompt || cleanT).trim().slice(0, 900);
  return {
    id: `s${idx}`,
    title: cleanT,
    owner: owner || inferOwner(`${cleanT} ${cleanP}`),
    prompt: cleanP,
    needsApproval: Boolean(needsApproval) || SENSITIVE_STEP_RE.test(`${cleanT} ${cleanP}`),
    dependsOn: Array.isArray(dependsOn) ? dependsOn : (idx > 1 ? [`s${idx - 1}`] : []),
    status: 'pending',
    output: '',
    model: '',
    ms: 0,
    attempts: 0,
    maxAttempts: DEFAULT_MAX_STEP_ATTEMPTS,
    strategy: 'initial',
    lastError: '',
    triedOwners: [],
    history: [],
    verify: normalizeVerify(verify),
    ...(epic ? { epic: cleanTitle(epic, 60) } : {})
  };
}

// Extractor 0-tokens cuando el usuario ya redactó misiones/pasos explícitos (Misión 1..., Paso 1..., 1. ... 2. ...).
function extractExplicitSteps(goal) {
  const raw = String(goal || '').trim();
  if (!raw) return null;

  // 1) Cabeceras explícitas: "Misión 1:", "Paso 1:", "Punto 1:", "Fase 1:", "Etapa 1:"
  const headingRe = /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*{1,2})?(Misi[oó]n|Paso|Punto|Fase|Etapa)\s+(\d+)\s*[:.\-–—]\s*([^\n]+)/gi;
  const matches = [...raw.matchAll(headingRe)];
  if (matches.length >= 2) {
    const sharedCtx = raw.slice(0, matches[0].index).trim().slice(0, 420);
    const steps = matches.slice(0, MAX_TOTAL_STEPS).map((m, i) => {
      const start = m.index;
      const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
      const block = raw.slice(start, end).trim();
      const label = `${m[1]} ${m[2]}: ${m[3].replace(/\*+/g, '').trim()}`;
      const prompt = sharedCtx ? `Contexto general: ${sharedCtx}\n\n${block}` : block;
      return makeStep({ idx: i + 1, title: label, prompt });
    });
    const planTitle = sharedCtx ? titleFromGoal(sharedCtx) : '';
    return { title: planTitle || `Plan de ${steps.length} misiones`, projectDir: '', steps };
  }

  // 2) Lista numerada en líneas separadas: "1. ...\n2. ...\n3. ..."
  const numRe = /(?:^|\n)\s*(\d+)\.\s+([^\n]+)/g;
  const numMatches = [...raw.matchAll(numRe)];
  if (numMatches.length >= 2 && numMatches[0][1] === '1') {
    const sharedCtx = raw.slice(0, numMatches[0].index).trim().slice(0, 360);
    const steps = numMatches.slice(0, MAX_TOTAL_STEPS).map((m, i) => {
      const start = m.index;
      const end = i + 1 < numMatches.length ? numMatches[i + 1].index : raw.length;
      const block = raw.slice(start, end).trim();
      const prompt = sharedCtx ? `Contexto: ${sharedCtx}\n\n${block}` : block;
      return makeStep({ idx: i + 1, title: m[2], prompt });
    });
    return { title: titleFromGoal(sharedCtx || raw), projectDir: '', steps };
  }

  return null;
}

// Respaldo 0-tokens para pedidos multi-cláusula ("Conectar X y revisar Y", "verifica X y luego continúa con Y") si el LLM falla o devuelve 1 solo paso.
const COMPOUND_ACTION_SPLIT_RE = /\s+(?:y\s+(?:luego|despu[eé]s|tambi[eé]n|adem[aá]s|contin[uú]a\s+con|mu[eé]stralo\s+con)|luego\s+|despu[eé]s\s+|entonces\s+(?=mejora|busca|revisa|haz|contin[uú]a|verifica)|y\s+(?=(?:revisar|revisa|verificar|verifica|arreglar|arregla|corregir|corrige|crear|crea|conectar|conecta|mejorar|mejora|actualizar|actualiza|probar|prueba|testear|testea|agregar|agrega|implementar|implementa|dise[nñ]ar|redise[nñ]ar|mostrar|muestra|mu[eé]stralo|continuar|contin[uú]a|auditar|audita|validar|valida|optimizar|optimiza)\b))/i;

function splitClausesToSteps(goal) {
  const raw = String(goal || '').replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const parts = raw
    .split(COMPOUND_ACTION_SPLIT_RE)
    .map((p) => p.replace(/^[,;.\s]+|[,;.\s]+$/g, '').trim())
    .filter((p) => p.length >= 10);
  if (parts.length < 2) return [];
  const capped = parts.slice(0, 5);
  return capped.map((part, i) => makeStep({
    idx: i + 1,
    title: titleFromGoal(part, 84),
    prompt: `${part} (parte ${i + 1}/${capped.length} del pedido general: "${raw.slice(0, 260)}")`
  }));
}

function isTransientError(msg = '') {
  return TRANSIENT_ERR_RE.test(String(msg || ''));
}

function isNoProgressOutput(text = '', prevOutputs = []) {
  const clean = String(text || '').trim();
  if (!clean || clean.length < 4) return true;
  if (clean.length < 140 && NO_PROGRESS_RE.test(clean)) return true;
  // "No pude abrir una, pero revisé las otras 20" sí avanzó: repetirlo duplicaría lo hecho.
  if (NOT_DONE_RE.test(clean) && !/\b(pero|aunque|sin embargo|en cambio)\b/i.test(clean.slice(0, 400))) return true;
  const norm = clean.toLowerCase().replace(/\s+/g, ' ');
  return prevOutputs.some((p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ') === norm);
}

const needsCorvyFor = (text) => BROWSER_PC_RE.test(text) || NEEDS_CORVY_RE.test(text);

/** El usuario conversa o plantea un caso, no pide que se haga. Con /plan siempre es una orden. */
function isTalk(text = '') {
  const t = String(text || '').trim();
  return Boolean(t) && !/^\/plan\b/i.test(t) && TALK_RE.test(t);
}

/** El mismo fallo de verificación dos veces seguidas: repetir solo gasta tokens, hay que mostrar la causa. */
function isLooping(step) {
  const last = (step.history || []).slice(-2);
  if (last.length < 2 || last.some((h) => h.ok || !/^Verificación falló/.test(h.error || ''))) return false;
  const norm = (e) => String(e).replace(/\d+/g, '#').trim();
  return norm(last[0].error) === norm(last[1].error);
}

function pickFallbackOwner(step, triedOwners = []) {
  const tried = new Set([step.owner, ...triedOwners]);
  const needsCorvy = needsCorvyFor(`${step.title || ''} ${step.prompt || ''}`);
  if (step.owner === 'ask') {
    if (!tried.has('corvy')) return 'corvy';
    return null;
  }
  if (step.owner === 'corvy') {
    if (!needsCorvy && !tried.has('ask')) return 'ask';
    return null;
  }
  // Especialista (secret, inspector, archi, etc.): primero respaldo barato 'ask', luego 'corvy' si hace falta.
  if (!needsCorvy && !tried.has('ask')) return 'ask';
  if (!tried.has('corvy')) return 'corvy';
  if (!tried.has('ask')) return 'ask';
  return null;
}

function shouldPlan(rawText) {
  const t = String(rawText || '').trim();
  if (!t) return { plan: false, waitApproval: false, goal: '' };
  if (/^\/plan\b/i.test(t)) {
    const goal = t.replace(/^\/plan\b\s*/i, '').trim();
    return { plan: Boolean(goal), waitApproval: true, goal };
  }
  // "No necesitas un plan", o respuestas a preguntas de Corvy ("• ¿Quién es...? → Benjamín"): se responden directo.
  if (NO_PLAN_RE.test(t) || (t.match(/\?\s*(?:→|->)/g) || []).length >= 2) {
    return { plan: false, waitApproval: false, goal: t };
  }
  if (t.length < 28 || SIMPLE_SKIP_RE.test(t) || isTalk(t)) {
    return { plan: false, waitApproval: false, goal: t };
  }
  // Pasos que el usuario ya numeró: dos "Paso N:" o una lista de cuatro o más. Una lista más corta se hace directo.
  const steps = extractExplicitSteps(t)?.steps || [];
  const listed = steps.length >= 4 || (steps.length >= 2 && STEP_HEADING_RE.test(steps[0].title));
  return { plan: listed || PLAN_REQUEST_RE.test(t), waitApproval: false, goal: t };
}

function loadMissions() {
  const list = readJson(MISSIONS_FILE, []);
  if (!Array.isArray(list)) return [];
  // Un plan "running" sin cambios en 30 min quedó colgado (reinicio del servidor): se muestra pausado para poder reanudarlo.
  const now = Date.now();
  return list.map((m) => (m?.status === 'running' && now - Date.parse(m.updatedAt || m.createdAt || 0) > STALE_RUNNING_MS
    ? { ...m, status: 'paused', pauseReason: m.pauseReason || 'Se interrumpió (Corvy se reinició). Reanúdalo para seguir.' }
    : m));
}

function saveMissions(list) {
  writeJson(MISSIONS_FILE, list.slice(0, 40));
}

function getMission(id) {
  return loadMissions().find((m) => m.id === id) || null;
}

function upsertMission(mission) {
  const list = loadMissions().filter((m) => m.id !== mission.id);
  list.unshift({ ...mission, updatedAt: new Date().toISOString() });
  saveMissions(list);
  return list[0];
}

function parsePlanJson(raw, fallbackGoal) {
  const txt = String(raw || '').trim();
  const block = txt.match(/\{[\s\S]*\}/);
  let parsed = null;
  if (block) {
    try { parsed = JSON.parse(block[0]); } catch {}
  }
  const rawSteps = Array.isArray(parsed?.steps) ? parsed.steps : [];
  const validOwners = new Set(['secret', 'inspector', 'archi', 'hunter', 'office', 'pixel', 'modeler', 'editor', 'watch', 'ask', 'corvy']);
  let steps = rawSteps.slice(0, MAX_TOTAL_STEPS).map((s, i) => {
    let owner = validOwners.has(String(s?.owner || '').toLowerCase()) ? String(s.owner).toLowerCase() : 'corvy';
    const title = cleanTitle(s?.title || `Paso ${i + 1}`, 84);
    const prompt = String(s?.prompt || title).trim().slice(0, 700);
    if (owner === 'ask' && needsCorvyFor(`${title} ${prompt}`)) owner = 'corvy';
    const needsApproval = Boolean(s?.needsApproval) && SENSITIVE_STEP_RE.test(`${title} ${prompt}`);
    const idx = i + 1;
    const dependsOn = Array.isArray(s?.dependsOn)
      ? s.dependsOn
          .map((d) => (typeof d === 'number' ? `s${d}` : String(d || '').trim()))
          .filter((d) => /^s\d+$/.test(d) && Number(d.slice(1)) < idx)
      : (idx > 1 ? [`s${idx - 1}`] : []);
    return makeStep({ idx, title, owner, prompt, dependsOn, needsApproval, verify: s?.verify, epic: s?.epic || '' });
  }).filter((s) => s.title);

  // Si el LLM falló o colapsó un pedido multi-paso en 1 solo paso, usar extractor/divisor determinista 0-tokens.
  if (steps.length < 2) {
    const explicit = extractExplicitSteps(fallbackGoal);
    if (explicit?.steps?.length >= 2) {
      return {
        title: parsed?.title ? cleanTitle(parsed.title, 72) : explicit.title,
        projectDir: String(parsed?.projectDir || '').trim(),
        steps: explicit.steps
      };
    }
    const split = splitClausesToSteps(fallbackGoal);
    if (split.length >= 2) {
      steps = split;
    }
  }

  if (!steps.length) {
    steps.push(makeStep({
      idx: 1,
      title: titleFromGoal(fallbackGoal, 84),
      owner: 'corvy',
      prompt: fallbackGoal,
      dependsOn: [],
      needsApproval: SENSITIVE_STEP_RE.test(fallbackGoal)
    }));
  }

  return {
    title: parsed?.title ? cleanTitle(parsed.title, 72) : titleFromGoal(fallbackGoal),
    projectDir: String(parsed?.projectDir || '').trim(),
    steps
  };
}

// --- Carpeta del proyecto ----------------------------------------------------------------------------
const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'composer.json', 'pubspec.yaml', 'index.html'];
const isProjectDir = (dir) => PROJECT_MARKERS.some((f) => fs.existsSync(path.join(dir, f)));

/** Proyectos reales dentro de Proyectos, también los agrupados en carpetas ("Clientes/MiApp"), con el nombre de su repo como alias. */
function listProjects(projectsDir, depth = 3) {
  const out = [];
  const walk = (dir, rel, left) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      const relDir = rel ? `${rel}/${e.name}` : e.name;
      if (isProjectDir(abs)) {
        const names = [e.name];
        try {
          const repo = fs.readFileSync(path.join(abs, '.git', 'config'), 'utf8').match(/url\s*=\s*\S*[/:]([^/\s]+?)(?:\.git)?\s*$/m);
          if (repo && repo[1].toLowerCase() !== e.name.toLowerCase()) names.push(repo[1]);
        } catch {}
        out.push({ dir: relDir, names });
      } else if (left > 1) walk(abs, relDir, left - 1);
    }
  };
  if (projectsDir) walk(projectsDir, '', depth);
  return out;
}

/** Proyectos nombrados en un texto. "MiApp" no calza dentro de "MiApp-Design". */
function projectsMentioned(text, projects) {
  const t = String(text || '');
  return projects.filter((p) => p.names.some((n) => n.length >= 4
    && new RegExp(`(?<![\\p{L}\\p{N}_-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'iu').test(t)));
}

/**
 * Corrige la carpeta que eligió el modelo. Una carpeta que solo agrupa proyectos ("Clientes") no sirve para compilar:
 * se busca el proyecto nombrado en el pedido y, si no hay, el último nombrado en el chat. Sin uno claro devuelve ''.
 */
function resolveProjectDir(raw, { projectsDir = '', texts = [], projects = null } = {}) {
  const dir = String(raw || '').trim();
  if (!dir || !projectsDir) return dir;
  const abs = path.join(projectsDir, dir);
  const exists = fs.existsSync(abs);
  if (exists && isProjectDir(abs)) return dir;
  const all = projects || listProjects(projectsDir);
  if (!exists) {
    // Nombre suelto de un proyecto agrupado ("MiApp"); si no calza con ninguno, es un proyecto nuevo.
    const base = path.basename(dir.replace(/\\/g, '/')).toLowerCase();
    const same = all.filter((p) => p.names.some((n) => n.toLowerCase() === base));
    return same.length === 1 ? same[0].dir : dir;
  }
  const rel = path.relative(projectsDir, abs).replace(/\\/g, '/').toLowerCase();
  // Carpeta propia sin marcadores y sin proyectos dentro: puede ser un proyecto recién empezado.
  if (rel && !all.some((p) => p.dir.toLowerCase().startsWith(`${rel}/`))) return dir;
  for (const t of texts) {
    const hit = projectsMentioned(t, all);
    if (hit.length === 1) return hit[0].dir;
  }
  return '';
}

/** Textos donde buscar el proyecto, del más al menos relevante: pedido, pasos y últimos turnos del chat. */
function projectHints(mission) {
  const texts = [mission.goal, (mission.steps || []).map((s) => `${s.title} ${s.prompt}`).join('\n')];
  try {
    const chat = mission.chatId ? require('./brain').getChat(mission.chatId) : null;
    for (const t of (chat?.turns || []).slice(-20).reverse()) texts.push(`${t.q || ''}\n${t.a || ''}`);
  } catch {}
  return texts;
}

async function generatePlan(goal, { projectsDir = '', agentsDefs = null } = {}) {
  // 1) Si el usuario ya enumeró misiones/pasos explícitos (Misión 1, Misión 2...), extráelos a 0 tokens y 0 ms.
  const explicit = extractExplicitSteps(goal);
  if (explicit && explicit.steps.length >= 2) {
    // Los pasos ya vienen del usuario; solo falta un título que resuma la tarea (~2 s, o 0 tokens si no hay modelo).
    return { ...explicit, title: await generateTitle(goal) };
  }

  // 2) Plantilla de una misión parecida que salió bien y el usuario aprobó (👍): 0 tokens.
  const tpl = findTemplate(goal);
  if (tpl) {
    const steps = tpl.steps.map((st, i) => makeStep({ idx: i + 1, title: st.title, owner: st.owner, prompt: `${st.prompt}\n\n(Pedido actual: ${String(goal).slice(0, 600)})`, dependsOn: st.dependsOn, verify: st.verify, epic: st.epic }));
    return { title: titleFromGoal(goal), projectDir: tpl.projectDir || '', steps, fromTemplate: tpl.key };
  }

  const ask = require('./ask');
  const agents = require('./agents');
  const defs = agentsDefs || agents.loadDefs();
  let dirs = [];
  try {
    if (projectsDir && fs.existsSync(projectsDir)) {
      dirs = listProjects(projectsDir).map((p) => (p.names[1] ? `${p.dir} (repo ${p.names[1]})` : p.dir)).slice(0, 60);
    }
  } catch {}

  const specLines = defs.map((d) => `- ${d.name}: ${d.description.split('.')[0]}`).join('\n');
  const prompt = [
    `Divide el siguiente pedido en un plan concreto de 2 a ${Math.min(MAX_TOTAL_STEPS, 12)} pasos secuenciales (agrúpalos en "epic" si es un proyecto grande) y asigna el mejor ejecutor a cada paso.`,
    `Ejecutores disponibles:`,
    specLines,
    `- ask: resúmenes, borradores o análisis cortos (modelos baratos/gratis)`,
    `- corvy: código, diseño UI, navegador, Brave, capturas, WhatsApp, Gmail o control del PC`,
    dirs.length ? `Proyectos (usa la ruta exacta en "projectDir", sin el repo; vacío si el pedido no es sobre uno): ${dirs.join(', ')}` : '',
    `Pedido: "${goal}"`,
    `Responde SOLO con JSON válido (sin markdown ni texto extra):`,
    `{"title":"título de la tarea","projectDir":"ruta del proyecto o vacío","steps":[{"title":"verbo + acción concreta","owner":"secret|inspector|archi|hunter|office|pixel|modeler|editor|watch|ask|corvy","prompt":"encargo autocontenido y ejecutable","needsApproval":false,"dependsOn":[],"epic":"","verify":["npm run build","http://localhost:5173","ruta/archivo.ext"]}]}`,
    `"verify" = cómo se comprueba que el paso quedó TERMINADO: comandos de build o pruebas (npm run build, npm test), una URL local que debe responder 200, o archivos que deben existir. Usa build o pruebas SOLO en pasos que cambian código. Déjalo vacío en pasos de navegador, revisión, avisos o consultas, y si el paso no se puede comprobar así.`,
    `Reglas: ${TITLE_RULES} Los títulos de los pasos también: cortos, con verbo, sin copiar el dictado literal. El pedido suele venir dictado por voz: ignora muletillas y repeticiones. SIEMPRE genera al menos 2 pasos si el pedido implica varias acciones. dependsOn es un array de índices 1-based de pasos previos requeridos. Marca needsApproval:false en todo trabajo local, código, diseño, pruebas o capturas; solo true en git push o envío de correos/WhatsApp a terceros.`
  ].filter(Boolean).join('\n');

  // 1) Gemini flash-lite directo (~2 s). 2) Si no hay clave o falla, opencode/Ollama (más lento: arranca un agente).
  let text = await quickLlm(prompt, 20000);
  if (!text || !/"steps"\s*:/.test(text)) {
    let timer;
    const r = await Promise.race([
      ask.delegate({ target: 'auto', prompt, noBrowser: true, rawPrompt: true }),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false }), 35000); })
    ]).finally(() => clearTimeout(timer));
    text = r?.ok ? r.text : '';
  }
  return parsePlanJson(text, goal);
}

function createMission({ goal, chatId = '', plan, waitApproval = false }) {
  const id = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const steps = (plan.steps || []).map((s, i) => ({
    attempts: 0,
    maxAttempts: DEFAULT_MAX_STEP_ATTEMPTS,
    strategy: 'initial',
    lastError: '',
    triedOwners: [],
    history: [],
    ...s,
    needsApproval: i === 0 && waitApproval ? true : Boolean(s.needsApproval)
  }));
  const mission = {
    id,
    chatId,
    goal,
    title: plan.title || titleFromGoal(goal),
    projectDir: plan.projectDir || '',
    status: waitApproval ? 'waiting_approval' : 'pending',
    pauseReason: '',
    currentStepId: steps[0]?.id || null,
    recoveries: 0,
    budget: {
      maxTotalAttempts: Math.max(4, steps.length * 2 + 2),
      usedAttempts: 0,
      maxRecoveryCalls: DEFAULT_MAX_RECOVERY_CALLS,
      usedRecoveryCalls: 0,
      maxTokens: DEFAULT_MAX_TOKENS,
      maxReportCalls: 1,
      usedReportCalls: 0
    },
    rounds: 0,
    metrics: { tokens: 0, tokensEstimated: true, calls: 0, rounds: 0, ms: 0 },
    ...(plan.fromTemplate ? { fromTemplate: plan.fromTemplate } : {}),
    steps,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  return upsertMission(mission);
}

function ownerLabel(owner) {
  const map = {
    secret: 'Secret Corvy',
    inspector: 'Inspector Corvy',
    archi: 'Archi Corvy',
    hunter: 'Hunter Corvy',
    office: 'Office Corvy',
    pixel: 'Pixel Corvy',
    modeler: 'Modeler Corvy',
    editor: 'Editor Corvy',
    watch: 'Watch Corvy',
    ask: 'Modelo rápido',
    corvy: 'Corvy'
  };
  return map[owner] || owner;
}

function formatSummary(mission) {
  const header = mission.status === 'paused'
    ? `Plan pausado: ${mission.title}${mission.pauseReason ? ` (${mission.pauseReason})` : ''}`
    : mission.status === 'failed'
      ? `Plan detenido con error: ${mission.title}`
      : `Plan completado: ${mission.title}`;
  const lines = [header];
  for (const s of mission.steps || []) {
    const icon = s.status === 'done' ? '✓' : s.status === 'skipped' ? '↷' : s.status === 'paused' ? '⏸' : s.status === 'failed' ? '✗' : '•';
    const brief = String(s.output || s.lastError || '').trim();
    lines.push(`${icon} ${s.title} (${ownerLabel(s.owner)})${brief ? ` — ${brief}` : ''}`);
  }
  return lines.join('\n');
}

function ensureBudget(mission, maxRecoveryCalls = DEFAULT_MAX_RECOVERY_CALLS) {
  if (!mission.budget) {
    mission.budget = {
      maxTotalAttempts: Math.max(4, (mission.steps?.length || 1) * 2 + 2),
      usedAttempts: 0,
      maxRecoveryCalls,
      usedRecoveryCalls: 0
    };
  }
  if (typeof mission.recoveries !== 'number') mission.recoveries = 0;
  for (const s of mission.steps || []) {
    if (typeof s.attempts !== 'number') s.attempts = 0;
    if (typeof s.maxAttempts !== 'number') s.maxAttempts = DEFAULT_MAX_STEP_ATTEMPTS;
    if (!Array.isArray(s.triedOwners)) s.triedOwners = [];
    if (!Array.isArray(s.history)) s.history = [];
    if (!s.strategy) s.strategy = 'initial';
    if (typeof s.lastError !== 'string') s.lastError = '';
  }
  return mission.budget;
}

// Diagnóstico barato (~150 tokens, solo modelo gratis/barato) cuando un paso se atasca tras el primer respaldo 0-tokens.
async function diagnoseStuckStep(mission, step) {
  const ask = require('./ask');
  const validOwners = new Set(['secret', 'inspector', 'archi', 'hunter', 'office', 'pixel', 'modeler', 'editor', 'watch', 'ask', 'corvy']);
  const hist = (step.history || []).slice(-3).map((h) => `- [${h.owner}] ${h.error || h.output || 'sin avance'}`).join('\n');
  const prompt = [
    `Un paso del plan se atascó. Propón la solución más simple en JSON válido (sin texto extra).`,
    `Objetivo: ${String(mission.goal || '').slice(0, 180)}`,
    `Paso atascado: "${step.title}" (owner actual: ${step.owner})`,
    `Prompt actual: ${String(step.prompt || '').slice(0, 260)}`,
    hist ? `Intentos fallidos:\n${hist}` : '',
    `Opciones de action:`,
    `- "retry_narrow": reescribe un prompt más corto/concreto y opcionalmente cambia owner`,
    `- "split": divide en máx 2 subpasos simples (substeps: [{title, owner, prompt}])`,
    `- "skip": si el paso no es crítico y se puede saltar`,
    `- "pause_user": si falta un dato, credencial o decisión del usuario`,
    `JSON: {"action":"retry_narrow|split|skip|pause_user","reason":"máx 12 palabras","owner":"ask|corvy|...","prompt":"...","substeps":[]}`
  ].filter(Boolean).join('\n');

  let timer;
  const r = await Promise.race([
    ask.delegate({ target: 'auto', prompt, noBrowser: true, rawPrompt: true }),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false }), 15000); })
  ]).finally(() => clearTimeout(timer));
  const raw = String(r?.ok ? r.text : '').trim();
  const block = raw.match(/\{[\s\S]*\}/);
  if (!block) return { action: 'pause_user', reason: 'No se encontró alternativa automática' };
  try {
    const parsed = JSON.parse(block[0]);
    const action = ['retry_narrow', 'split', 'skip', 'pause_user'].includes(parsed.action) ? parsed.action : 'pause_user';
    const owner = validOwners.has(String(parsed.owner || '').toLowerCase()) ? String(parsed.owner).toLowerCase() : '';
    const substeps = Array.isArray(parsed.substeps)
      ? parsed.substeps.slice(0, 2).map((sub, i) => ({
          title: String(sub?.title || `${step.title} (${i + 1})`).trim().slice(0, 90),
          owner: validOwners.has(String(sub?.owner || '').toLowerCase()) ? String(sub.owner).toLowerCase() : 'ask',
          prompt: String(sub?.prompt || sub?.title || '').trim().slice(0, 500)
        })).filter((sub) => sub.title && sub.prompt)
      : [];
    return {
      action,
      reason: String(parsed.reason || '').trim().slice(0, 140),
      owner,
      prompt: String(parsed.prompt || '').trim().slice(0, 500),
      substeps
    };
  } catch {
    return { action: 'pause_user', reason: 'Diagnóstico inválido; esperando revisión' };
  }
}

function splitBlockedStep(mission, step, substeps) {
  if (!Array.isArray(substeps) || !substeps.length) return false;
  if (mission.steps.length + substeps.length - 1 > MAX_TOTAL_STEPS) return false;
  const idx = mission.steps.findIndex((s) => s.id === step.id);
  if (idx < 0) return false;
  const baseDeps = Array.isArray(step.dependsOn) ? step.dependsOn : [];
  const created = substeps.map((sub, i) => ({
    id: `${step.id}_${i + 1}`,
    title: sub.title,
    owner: sub.owner || 'ask',
    prompt: sub.prompt,
    needsApproval: SENSITIVE_STEP_RE.test(`${sub.title} ${sub.prompt}`),
    dependsOn: i === 0 ? baseDeps : [`${step.id}_${i}`],
    status: 'pending',
    output: '',
    model: '',
    ms: 0,
    attempts: 0,
    maxAttempts: DEFAULT_MAX_STEP_ATTEMPTS,
    strategy: 'split_recovery',
    lastError: '',
    triedOwners: [],
    history: []
  }));
  const lastNewId = created[created.length - 1].id;
  mission.steps.splice(idx, 1, ...created);
  for (const s of mission.steps) {
    if (Array.isArray(s.dependsOn) && s.dependsOn.includes(step.id)) {
      s.dependsOn = s.dependsOn.map((d) => (d === step.id ? lastNewId : d));
    }
  }
  return true;
}

// ============================================================================
// Especificación 2: informe de entrega, revisión del objetivo, "continúa", lecciones, plantillas y métricas.
// ============================================================================
const dataPath = (name) => path.join(path.dirname(MISSIONS_FILE), name);
const estTokens = (s) => Math.ceil(String(s || '').length / 4);
const FILE_MARK_RE = /\[ARCHIVO:\s*([^\]\n]+)\]/g;
const LOCAL_URL_RE = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(?::\d+)?(?:\/[^\s)\]'"`]*)?/g;

function ensureMetrics(mission) {
  if (!mission.metrics) mission.metrics = { tokens: 0, tokensEstimated: true, calls: 0, rounds: 0, ms: 0 };
  return mission.metrics;
}
function addUsage(mission, { prompt = '', text = '', usage = null } = {}) {
  const m = ensureMetrics(mission);
  m.calls += 1;
  const real = usage && (Number(usage.input_tokens || usage.inputTokens || usage.prompt_tokens || 0) + Number(usage.output_tokens || usage.outputTokens || usage.completion_tokens || 0));
  // tokensEstimated queda en true si al menos una llamada se estimó (chars/4) en vez de venir del proveedor.
  if (real) { m.tokens += real; m.realCalls = (m.realCalls || 0) + 1; if (m.calls === 1) m.tokensEstimated = false; }
  else { m.tokens += estTokens(prompt) + estTokens(text); m.tokensEstimated = true; }
  return m;
}

/** Informe determinista (0 tokens) de una misión. */
function buildReport(mission) {
  const steps = mission.steps || [];
  const files = new Set();
  const urls = new Set();
  for (const st of steps) {
    const out = String(st.output || '');
    for (const mm of out.matchAll(FILE_MARK_RE)) files.add(mm[1].trim());
    for (const mm of out.matchAll(LOCAL_URL_RE)) urls.add(mm[0].replace(/[.,;:]+$/, ''));
  }
  const verificaciones = [];
  for (const st of steps) for (const v of st.verifyResults || []) verificaciones.push({ paso: st.title, ...v });
  for (const v of mission.review?.checks || []) verificaciones.push({ paso: 'Revisión final', ...v });
  const pendientes = steps.filter((st) => !['done', 'skipped'].includes(st.status)).map((st) => ({ titulo: st.title, estado: st.status, error: String(st.lastError || '').slice(0, 160) }));
  const created = Date.parse(mission.createdAt || '') || Date.now();
  const metrics = ensureMetrics(mission);
  return {
    objetivo: String(mission.goal || '').slice(0, 400),
    titulo: mission.title,
    estado: mission.status,
    pasos: steps.map((st) => ({ titulo: st.title, estado: st.status, ms: st.ms || 0, modelo: st.model || ownerLabel(st.owner), intentos: st.attempts || 0, ...(st.role ? { rol: st.role } : {}), ...(st.epic ? { epic: st.epic } : {}) })),
    archivos: [...files].slice(0, 12),
    url: [...urls][0] || '',
    verificaciones: verificaciones.slice(0, 12),
    pendientes,
    rondas: mission.rounds || 0,
    recuperaciones: mission.recoveries || 0,
    brechas: (mission.review?.gaps || []).map((g) => g.titulo || g.title).filter(Boolean),
    bloqueo: mission.status === 'paused' ? String(mission.pauseReason || '') : '',
    tokens: metrics.tokens,
    tokensEstimados: metrics.tokensEstimated !== false,
    duracion_ms: Math.max(0, (Date.parse(mission.updatedAt || '') || Date.now()) - created)
  };
}

const fmtDur = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

/** Informe por plantilla (0 tokens): mismas secciones que el resumen con modelo. Máx. 6 líneas. */
function templateReport(report) {
  const done = report.pasos.filter((p) => p.estado === 'done');
  const lines = [];
  const paused = report.estado === 'paused' || report.estado === 'waiting_approval' || report.estado === 'failed';
  const hecho = done.length ? done.slice(0, 3).map((p) => p.titulo).join('; ') + (done.length > 3 ? ` y ${done.length - 3} más` : '') : 'nada todavía';
  lines.push(`**${paused ? 'Hecho hasta ahora' : 'Hecho'}:** ${hecho}.`);
  if (paused) {
    lines.push(`**Bloqueo:** ${report.bloqueo || (report.pendientes[0] ? `${report.pendientes[0].titulo}${report.pendientes[0].error ? ` (${report.pendientes[0].error})` : ''}` : 'espera tu aprobación')}.`);
    lines.push(`**Qué necesito de ti:** ${report.estado === 'waiting_approval' ? 'aprueba el paso pendiente' : 'revisa el bloqueo y escribe "continúa", o salta el paso'}.`);
  } else {
    const prueba = report.url ? `abre ${report.url}` : report.archivos.length ? `revisa ${report.archivos.slice(0, 2).join(', ')}` : report.verificaciones.some((v) => !v.skipped) ? 'las verificaciones automáticas pasaron' : 'revisa el resultado de cada paso';
    lines.push(`**Cómo probarlo:** ${prueba}.`);
    lines.push(`**Falta:** ${report.brechas.length ? report.brechas.join('; ') : report.pendientes.length ? report.pendientes.map((p) => p.titulo).join('; ') : 'nada pendiente'}.`);
    lines.push(`**Siguiente paso recomendado:** ${report.brechas.length || report.pendientes.length ? 'escribe "continúa" para cerrar lo que falta' : 'pruébalo tú y califica con 👍 o 👎'}.`);
  }
  lines.push(`_${report.pasos.length} pasos · ${report.rondas} ronda(s) de revisión · ${report.recuperaciones} recuperación(es) · ~${report.tokens} tokens${report.tokensEstimados ? ' (estimado)' : ''} · ${fmtDur(report.duracion_ms)}_`);
  return lines.slice(0, 6).join('\n');
}

/** Resumen corto (1 llamada barata, ~2 s, timeout 10 s). Si falla o no hay modelo, plantilla determinista. */
async function summarizeReport(report, { llm = quickLlm, timeoutMs = 10000 } = {}) {
  const paused = ['paused', 'waiting_approval', 'failed'].includes(report.estado);
  const base = templateReport(report);
  if (!llm) return { text: base, via: 'plantilla' };
  const compact = JSON.stringify({ ...report, pasos: report.pasos.map((p) => `${p.estado === 'done' ? '✓' : p.estado} ${p.titulo}`) }).slice(0, 1500);
  const prompt = [
    'Escribe el informe de entrega de esta tarea en español, para el usuario final. Máximo 6 líneas, sin introducción.',
    paused
      ? 'Usa exactamente estas etiquetas en negrita: **Hecho hasta ahora:**, **Bloqueo:**, **Qué necesito de ti:**.'
      : 'Usa exactamente estas etiquetas en negrita: **Hecho:**, **Cómo probarlo:**, **Falta:**, **Siguiente paso recomendado:**.',
    'No inventes archivos, URLs ni resultados que no estén en los datos. Si una verificación falló, dilo.',
    `Datos: ${compact}`
  ].join('\n');
  let timer;
  try {
    const txt = await Promise.race([llm(prompt, timeoutMs), new Promise((r) => { timer = setTimeout(() => r(null), timeoutMs); })]);
    const clean = String(txt || '').trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 5).join('\n');
    const needs = paused ? /Hecho hasta ahora/i : /\*\*Hecho:\*\*/i;
    if (clean && needs.test(clean)) {
      const tail = base.split('\n').pop();
      return { text: `${clean}\n${tail}`, via: 'modelo', prompt, out: clean };
    }
  } catch {} finally { clearTimeout(timer); }
  return { text: base, via: 'plantilla' };
}

// --- Comprobaciones por código (sin IA) --------------------------------------------------------------
/** Motivo para omitir un comando de npm/pnpm/yarn que no existe en esa carpeta; '' si se puede correr. */
function missingScript(cmd, cwd) {
  const m = String(cmd || '').trim().match(/^(npm|pnpm|yarn)\s+(run\s+)?([\w:-]+)/i);
  if (!m) return '';
  const pkgFile = path.join(cwd || ROOT, 'package.json');
  if (!fs.existsSync(pkgFile)) return 'Omitido: no hay package.json en esta carpeta.';
  if (!m[2] && /^(?:ci|install)$/i.test(m[3])) return '';
  const script = (readJson(pkgFile, {}).scripts || {})[m[3]];
  if (!script || (m[3] === 'test' && /no test specified/i.test(script))) return `Omitido: el proyecto no tiene el script "${m[3]}".`;
  return '';
}

/** La línea que explica el fallo, no la última: npm cierra con "A complete log of this run…". */
function errorLine(detail) {
  const lines = String(detail || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/complete log of this run|_logs[\\/]|^npm (?:error|ERR!)\s*$/i.test(l));
  return lines.find((l) => /could not read|missing script|cannot find|error TS\d+|\b\w*Error:|\bFAIL/i.test(l)) || lines[lines.length - 1] || '';
}

function runCheckCmd(cmd, cwd, timeoutMs = 0) {
  return new Promise((resolve) => {
    if (!VERIFY_CMD_RE.test(cmd)) return resolve({ type: 'cmd', cmd, ok: false, detail: 'Comando no permitido para verificación automática.' });
    const missing = missingScript(cmd, cwd);
    if (missing) return resolve({ type: 'cmd', cmd, ok: true, skipped: true, detail: missing });
    try {
      const g = require('./guard').decide({ toolCall: { args: { command: cmd } }, lastUserInput: '', cwd });
      if (g && g.decision === 'deny') return resolve({ type: 'cmd', cmd, ok: false, detail: g.reason || 'Bloqueado por la guardia.' });
    } catch {}
    const t0 = Date.now();
    require('child_process').exec(cmd, { cwd, timeout: timeoutMs > 0 ? timeoutMs : 0, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, CI: '1' } }, (err, stdout, stderr) => {
      const tail = String(stderr || stdout || (err && err.message) || '').trim().split(/\r?\n/).slice(-12).join('\n').slice(-1200);
      resolve({ type: 'cmd', cmd, ok: !err, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, ms: Date.now() - t0, detail: err ? tail : '' });
    });
  });
}
async function checkUrl(url, timeoutMs = 8000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    return { type: 'url', url, ok: r.status === 200, status: r.status, detail: r.status === 200 ? '' : `HTTP ${r.status}` };
  } catch (e) {
    return { type: 'url', url, ok: false, detail: e.message };
  }
}
function checkFile(p, baseDir) {
  const abs = path.isAbsolute(p) ? p : path.join(baseDir || ROOT, p);
  const ok = fs.existsSync(abs) && fs.statSync(abs).size > 0;
  return { type: 'file', path: p, ok, detail: ok ? '' : 'No existe o está vacío.' };
}
async function runVerify(list, cwd, { runCmd = runCheckCmd, fetchUrl = checkUrl } = {}) {
  const results = [];
  for (const v of list || []) {
    if (v.type === 'cmd') results.push(await runCmd(v.cmd, cwd || ROOT));
    else if (v.type === 'url') results.push(await fetchUrl(v.url));
    else if (v.type === 'file') results.push(checkFile(v.path, cwd));
  }
  return results;
}

/** Comprobaciones por tipo de misión: build/tests si hay package.json, URL local prometida, archivos entregados. */
function defaultChecksFor(mission, dir) {
  const checks = [];
  if (dir && fs.existsSync(path.join(dir, 'package.json'))) {
    const pkg = readJson(path.join(dir, 'package.json'), {});
    const sc = pkg.scripts || {};
    if (sc.build) checks.push({ type: 'cmd', cmd: 'npm run build' });
    if (sc.test && !/no test specified/i.test(sc.test)) checks.push({ type: 'cmd', cmd: 'npm test' });
  }
  const rep = buildReport(mission);
  for (const f of rep.archivos.slice(0, 6)) checks.push({ type: 'file', path: f });
  if (rep.url && /localhost|127\.0\.0\.1/.test(rep.url)) checks.push({ type: 'url', url: rep.url });
  return checks;
}

const normGap = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Revisión del objetivo antes de marcar "done": comprobaciones por código + 1 llamada barata.
 * Devuelve { cumplido, brechas: [{titulo, owner, prompt}], checks, via }.
 */
async function reviewGoal(mission, { dir = '', llm = quickLlm, runCmd, fetchUrl, checks = null } = {}) {
  const list = checks || defaultChecksFor(mission, dir);
  const results = await runVerify(list, dir, { runCmd, fetchUrl });
  const failed = results.filter((r) => !r.ok);
  const brechas = failed.slice(0, 3).map((r) => ({
    titulo: r.type === 'cmd' ? `Corregir fallo de "${r.cmd}"` : r.type === 'url' ? `Levantar y verificar ${r.url}` : `Generar archivo faltante ${r.path}`,
    owner: 'corvy',
    prompt: r.type === 'cmd'
      ? `El comando "${r.cmd}" falla en ${dir || 'el proyecto'}. Salida:\n${r.detail}\nCorrige la causa raíz y vuelve a correrlo hasta que pase.`
      : r.type === 'url' ? `La URL ${r.url} no responde 200 (${r.detail}). Levanta el servidor y corrige lo necesario.` : `El archivo ${r.path} que se entregó no existe o está vacío. Genéralo correctamente.`,
    verify: [r.type === 'cmd' ? { type: 'cmd', cmd: r.cmd } : r.type === 'url' ? { type: 'url', url: r.url } : { type: 'file', path: r.path }]
  }));
  let via = 'código';
  if (!brechas.length && llm) {
    const rep = buildReport(mission);
    const prompt = [
      'Revisa si este objetivo quedó cumplido con lo que se hizo. Responde SOLO JSON: {"cumplido":true|false,"brechas":[{"titulo":"verbo + qué falta","owner":"corvy|inspector|secret|office|ask","prompt":"encargo concreto"}]}. Máximo 3 brechas, solo cosas que el objetivo pidió explícitamente y no están hechas. No pidas mejoras opcionales.',
      `Objetivo: ${String(mission.goal || '').slice(0, 700)}`,
      `Pasos: ${rep.pasos.map((p) => `${p.estado === 'done' ? '✓' : p.estado} ${p.titulo}`).join(' | ').slice(0, 600)}`,
      `Salidas: ${(mission.steps || []).map((st) => String(st.output || '').slice(0, 160)).join(' | ').slice(0, 900)}`,
      results.length ? `Verificaciones: ${results.map((r) => `${r.skipped ? 'OMITIDA' : r.ok ? 'OK' : 'FALLA'} ${r.cmd || r.url || r.path}`).join('; ')}` : ''
    ].filter(Boolean).join('\n');
    let timer;
    try {
      const txt = await Promise.race([llm(prompt, 15000), new Promise((r) => { timer = setTimeout(() => r(null), 15000); })]);
      const m = String(txt || '').match(/\{[\s\S]*\}/);
      const parsed = m ? JSON.parse(m[0]) : null;
      if (parsed && parsed.cumplido === false && Array.isArray(parsed.brechas)) {
        for (const b of parsed.brechas.slice(0, 3)) {
          if (b && b.titulo) brechas.push({ titulo: cleanTitle(b.titulo, 84), owner: b.owner || 'corvy', prompt: String(b.prompt || b.titulo).slice(0, 700) });
        }
      }
      via = 'código+modelo';
      if (mission.metrics) addUsage(mission, { prompt, text: txt || '' });
    } catch {} finally { clearTimeout(timer); }
  }
  return { cumplido: brechas.length === 0, brechas, checks: results, via };
}

/** Agrega pasos al final de una misión (brechas de la revisión o "y ahora X"). Pasos sensibles quedan esperando aprobación. */
function appendSteps(mission, items, { round = 0 } = {}) {
  const added = [];
  let idx = Math.max(0, ...mission.steps.map((st) => Number(String(st.id).replace(/\D/g, '')) || 0));
  const lastId = mission.steps[mission.steps.length - 1]?.id;
  let prev = lastId;
  for (const it of items) {
    if (mission.steps.length >= Math.max(MAX_TOTAL_STEPS, 25)) break;
    const item = typeof it === 'string' ? { titulo: titleFromGoal(it, 84), prompt: it } : it;
    idx += 1;
    const st = makeStep({ idx, title: item.titulo || item.title, owner: item.owner && ['secret', 'inspector', 'archi', 'hunter', 'office', 'pixel', 'modeler', 'editor', 'watch', 'ask', 'corvy'].includes(item.owner) ? item.owner : undefined, prompt: item.prompt, dependsOn: prev ? [prev] : [], verify: item.verify });
    if (SENSITIVE_STEP_RE.test(`${st.title} ${st.prompt}`)) st.needsApproval = true;
    if (round) st.round = round;
    else if (activeRuns.has(mission.id)) st.queued = true; // "y ahora X" con el plan en marcha
    mission.steps.push(st);
    added.push(st);
    prev = st.id;
  }
  return added;
}

// --- "Continúa" con contexto ------------------------------------------------------------------------
const CONTINUE_RE = /^(?:ya\s*,?\s*)?(?:ok\s*,?\s*)?(?:contin[uú]a(?:r)?|sigue|segu[ií]|dale|termina(?:lo)?|retoma(?:lo)?|reanuda(?:lo)?|prosigue|contin[uú]a\s+(?:con\s+)?(?:eso|lo\s+que\s+(?:quedaste|estabas)(?:\s+haciendo)?|donde\s+quedaste)|sigue\s+(?:con\s+)?(?:eso|donde\s+quedaste|lo\s+que\s+estabas\s+haciendo))(?:\s+por\s+favor|\s+porfa)?[.!]*$/i;
const CONTINUE_PLUS_RE = /^(?:ya\s*,?\s*)?(?:y\s+)?(?:contin[uú]a|sigue|dale)?\s*,?\s*y\s+ahora\s+(.{4,400})$/i;
function matchContinuation(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 420) return null;
  const n = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  if (n.length <= 60 && CONTINUE_RE.test(n.normalize('NFC'))) return { kind: 'continue', extra: '' };
  const plus = t.match(CONTINUE_PLUS_RE);
  if (plus) return { kind: 'continue', extra: plus[1].trim() };
  return null;
}

/**
 * Misión que retoma "continúa": la que está corriendo en este chat (para no saltar a un plan viejo) o, si no hay,
 * la última que quedó pausada, esperando aprobación o cortada por un reinicio.
 */
function findResumableMission(chatId) {
  if (!chatId) return null;
  const own = loadMissions().filter((m) => m.chatId === chatId);
  const active = own.find((m) => activeRuns.has(m.id));
  if (active) return active;
  return own
    .filter((m) => ['paused', 'waiting_approval', 'pending', 'running'].includes(m.status))
    .sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0))[0] || null;
}

// --- Aprender de cada misión (0 tokens) --------------------------------------------------------------
function appendJsonlFile(file, obj) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8'); } catch {}
}
function recordLesson(mission) {
  const recov = (mission.steps || []).filter((st) => ['fallback_owner', 'replan_narrow', 'split'].includes(st.strategy) && st.status === 'done');
  const lesson = {
    t: new Date().toISOString(),
    misionId: mission.id,
    objetivo: String(mission.goal || '').slice(0, 300),
    estado: mission.status,
    pasos: (mission.steps || []).map((st) => ({ titulo: st.title, owner: st.owner, estado: st.status, intentos: st.attempts, estrategia: st.strategy })),
    fallos: (mission.steps || []).filter((st) => (st.history || []).some((h) => !h.ok)).map((st) => ({ titulo: st.title, error: String(st.lastError || (st.history || []).find((h) => !h.ok)?.error || '').slice(0, 160) })),
    recuperacion_que_funciono: recov.map((st) => ({ titulo: st.title, estrategia: st.strategy, owner: st.owner, triedOwners: st.triedOwners })),
    rondas: mission.rounds || 0,
    duracion_ms: buildReport(mission).duracion_ms,
    modelo_por_paso: (mission.steps || []).map((st) => st.model || st.owner),
    tokens: mission.metrics?.tokens || 0,
    calificacion: mission.rating || null
  };
  appendJsonlFile(dataPath('mission-lessons.jsonl'), lesson);
  // Reglas candidatas: una recuperación que resolvió un paso sugiere empezar directo con ese ejecutor.
  for (const r of lesson.recuperacion_que_funciono) {
    const first = (r.triedOwners || [])[0];
    if (r.estrategia === 'fallback_owner' && first && first !== r.owner) {
      appendJsonlFile(dataPath('rule-candidates.jsonl'), {
        t: lesson.t, estado: 'candidata', tema: 'planner', origen: `mision:${mission.id}`,
        regla: `Para pasos como "${r.titulo}", empezar con ${ownerLabel(r.owner)} en vez de ${ownerLabel(first)}.`,
        condicion_de_uso: 'al asignar ejecutor en generatePlan', confianza: 0.4, fuentes: 1
      });
    } else if (r.estrategia === 'split' || r.estrategia === 'replan_narrow') {
      appendJsonlFile(dataPath('rule-candidates.jsonl'), {
        t: lesson.t, estado: 'candidata', tema: 'planner', origen: `mision:${mission.id}`,
        regla: `Pasos como "${r.titulo}" salen mejor divididos en encargos más chicos y concretos.`,
        condicion_de_uso: 'al planificar tareas parecidas', confianza: 0.35, fuentes: 1
      });
    }
  }
  return lesson;
}

function loadTemplates() { const t = readJson(dataPath('mission-templates.json'), []); return Array.isArray(t) ? t : []; }
function saveTemplateFrom(mission) {
  if (!mission || mission.status !== 'done' || (mission.recoveries || 0) > 0 || !(mission.steps || []).length) return null;
  const key = normGap(mission.goal).slice(0, 160);
  const list = loadTemplates().filter((x) => x.key !== key);
  const tpl = {
    key, goal: String(mission.goal || '').slice(0, 400), title: mission.title, projectDir: mission.projectDir || '', savedAt: new Date().toISOString(), uses: 0,
    steps: mission.steps.filter((st) => st.status === 'done').map((st) => ({ title: st.title, owner: st.owner, prompt: String(st.prompt || '').slice(0, 600), dependsOn: st.dependsOn, verify: st.verify || [], epic: st.epic || '' }))
  };
  list.unshift(tpl);
  writeJson(dataPath('mission-templates.json'), list.slice(0, 50));
  return tpl;
}
function findTemplate(goal) {
  let similar;
  try { similar = require('./brain').similarRequest; } catch { return null; }
  const tpl = loadTemplates().find((x) => x.steps?.length >= 2 && similar(x.goal, goal));
  return tpl || null;
}
/** 👍/👎 de la tarjeta de misión: 👍 en una misión limpia la guarda como plantilla. */
function rateMission(missionId, rating, note = '') {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  m.rating = rating === 'up' || rating === 'down' ? rating : null;
  if (note) m.ratingNote = String(note).slice(0, 300);
  const saved = upsertMission(m);
  let template = null;
  if (m.rating === 'up') template = saveTemplateFrom(saved);
  appendJsonlFile(dataPath('mission-lessons.jsonl'), { t: new Date().toISOString(), misionId: m.id, calificacion: m.rating, nota: m.ratingNote || '' });
  return { mission: saved, template };
}

// --- Puntos de control de git por paso (solo en proyectos nuevos, nunca en el repo de Corvy) ---------
function gitRun(args, cwd) {
  try {
    return { ok: true, out: require('child_process').execFileSync('git', args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).toString() };
  } catch (e) { return { ok: false, out: String(e.stderr || e.message || '') }; }
}
function gitCheckpoint(mission, dir, step) {
  if (!dir || !mission.gitAuto) return null;
  const abs = path.resolve(dir);
  if (abs.toLowerCase() === path.resolve(ROOT).toLowerCase() || abs.toLowerCase().startsWith(path.resolve(ROOT).toLowerCase() + path.sep)) return null;
  if (!fs.existsSync(path.join(abs, '.git'))) {
    const init = gitRun(['init'], abs);
    if (!init.ok) return null;
    if (!fs.existsSync(path.join(abs, '.gitignore'))) { try { fs.writeFileSync(path.join(abs, '.gitignore'), 'node_modules/\ndist/\n.env\n.env.*\n*.log\n', 'utf8'); } catch {} }
  }
  gitRun(['add', '-A'], abs);
  const idx = mission.steps.indexOf(step) + 1;
  const msg = `corvy: paso ${idx} — ${step.title}`;
  const c = gitRun(['-c', 'user.name=Corvy', '-c', 'user.email=corvy@localhost', 'commit', '-m', msg, '--allow-empty'], abs);
  if (!c.ok) return null;
  const tag = `corvy-${mission.id}-s${idx}`;
  gitRun(['tag', '-f', tag], abs);
  return tag;
}

const activeRuns = new Set();

async function runMission(missionId, {
  projectsDir = '',
  runCorvyStep,
  runStepOverride = null,
  diagnoseFn = null,
  stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxRecoveryCalls = DEFAULT_MAX_RECOVERY_CALLS,
  notify,
  onUpdate,
  review = undefined,
  summarize = undefined,
  verifyOverride = null,
  gitCheckpoints = undefined
} = {}) {
  if (activeRuns.has(missionId)) return getMission(missionId);
  // En pruebas (runStepOverride) nada llama a modelos ni a git salvo que se pida explícitamente.
  const testing = typeof runStepOverride === 'function';
  const reviewFn = review === false ? null : (typeof review === 'function' ? review : (m, o) => reviewGoal(m, { ...o, llm: testing ? null : quickLlm, ...(verifyOverride || {}) }));
  const summarizeFn = summarize === false ? null : (typeof summarize === 'function' ? summarize : (rep) => summarizeReport(rep, { llm: testing ? null : quickLlm }));
  const useGit = gitCheckpoints === undefined ? !testing : Boolean(gitCheckpoints);
  let mission = getMission(missionId);
  if (!mission) throw new Error(`Misión no encontrada: ${missionId}`);
  if (mission.status === 'done' || mission.status === 'cancelled') return mission;

  activeRuns.add(missionId);
  const ask = require('./ask');
  const agents = require('./agents');
  const emit = (m) => {
    // Pasos agregados desde el chat mientras corría: están en disco pero no en esta copia.
    for (const st of getMission(missionId)?.steps || []) {
      if (st.queued && !m.steps.some((x) => x.id === st.id)) m.steps.push(st);
    }
    mission = upsertMission(m);
    try { onUpdate?.(mission); } catch {}
    return mission;
  };
  const job_step = (m, text) => { m.phase = text; };
  // Informe de entrega (chat, notificación y push): 1 llamada barata por misión como máximo; el resto, plantilla.
  const finalizeReport = async (m) => {
    m.phase = '';
    m.updatedAt = new Date().toISOString();
    const rep = buildReport(m);
    const b = m.budget || {};
    let out = { text: templateReport(rep), via: 'plantilla' };
    if (summarizeFn && (b.usedReportCalls || 0) < (b.maxReportCalls ?? 1) && m.status === 'done') {
      b.usedReportCalls = (b.usedReportCalls || 0) + 1;
      out = await summarizeFn(rep);
      if (out.via === 'modelo') addUsage(m, { prompt: out.prompt || '', text: out.out || '' });
    }
    m.report = rep;
    m.summary = out.text;
    m.summaryVia = out.via;
    m.detail = formatSummary(m);
    return m;
  };

  try {
    const budget = ensureBudget(mission, maxRecoveryCalls);
    if (!budget.maxTokens) budget.maxTokens = DEFAULT_MAX_TOKENS;
    if (budget.maxReportCalls === undefined) { budget.maxReportCalls = 1; budget.usedReportCalls = 0; }
    ensureMetrics(mission);
    if (mission.rounds === undefined) mission.rounds = 0;

    // Recupera pasos que quedaron colgados en "running" (ej. tras reinicio del servidor).
    let recoveredStale = false;
    for (const s of mission.steps) {
      if (s.status === 'running') {
        s.status = s.attempts < s.maxAttempts ? 'pending' : 'paused';
        s.lastError = s.lastError || 'Interrumpido antes de terminar';
        recoveredStale = true;
      }
    }
    if (recoveredStale) {
      mission.pauseReason = '';
      emit(mission);
    }

    const fixedDir = resolveProjectDir(mission.projectDir, { projectsDir, texts: mission.projectDir ? projectHints(mission) : [] });
    if (fixedDir !== (mission.projectDir || '')) {
      mission.projectDir = fixedDir;
      mission.gitAuto = undefined;
      emit(mission);
    }
    const stepDir = mission.projectDir && projectsDir
      ? (fs.existsSync(path.join(projectsDir, mission.projectDir)) ? path.join(projectsDir, mission.projectDir) : projectsDir)
      : projectsDir;
    const projectPath = mission.projectDir && projectsDir ? path.join(projectsDir, mission.projectDir) : '';
    // Proyecto nuevo (la carpeta aún no existe o no tiene git): un commit + etiqueta por paso terminado.
    if (mission.gitAuto === undefined) {
      mission.gitAuto = Boolean(useGit && projectPath && (!fs.existsSync(projectPath) || !fs.existsSync(path.join(projectPath, '.git'))) && !fs.existsSync(path.join(projectPath, '..', '.git')));
    }
    if (!useGit) mission.gitAuto = false;

    const executeOneStep = async (step) => {
      const prevCtx = mission.steps
        .filter((s) => s.status === 'done' && s.output && s.id !== step.id)
        .map((s) => `- ${s.title}: ${s.output.slice(0, 220)}`)
        .join('\n');

      const retryNote = step.attempts > 0 && step.lastError
        ? `Nota de recuperación: el intento anterior no avanzó (${step.lastError.slice(0, 140)}). Prueba un enfoque directo y concreto.`
        : '';

      const stepPrompt = [
        `Objetivo general: ${mission.goal}`,
        prevCtx ? `Resultados previos:\n${prevCtx}` : '',
        `Tu paso actual (${step.title}): ${step.prompt}`,
        retryNote,
        `REGLA DE AUTONOMÍA: Ejecuta este paso por completo ahora mismo sin pedir permiso ni confirmación. NO incluyas [PREGUNTA], NO te detengas solo diciendo lo que harás después: haz los cambios/verificaciones concretas y reporta (máx 6 líneas) lo que YA completaste.`
      ].filter(Boolean).join('\n\n');

      step.attempts += 1;
      budget.usedAttempts += 1;
      if (!step.triedOwners.includes(step.owner)) step.triedOwners.push(step.owner);

      const t0 = Date.now();
      let res = { ok: false, error: 'Sin ejecutor' };
      // Modelo por rol (data/model-ladder.json "roles"): planificar, arquitectura y revisión con el modelo fuerte;
      // implementar con el barato; revisión cruzada con otra familia en misiones grandes.
      let policy = { role: 'code', task: null, wanted: '' };
      try {
        const writer = [...mission.steps].reverse().find((s) => s.status === 'done' && s.model && s.id !== step.id)?.model || '';
        policy = require('./ladder').policyFor(step, { writerModel: writer, totalSteps: mission.steps.length, forceCross: mission.crossReview === true });
      } catch {}
      step.role = policy.role;
      const policyTarget = policy.wanted || policy.task || '';
      const runStep = async () => {
        if (typeof runStepOverride === 'function') {
          return runStepOverride(step, stepPrompt, stepDir);
        }
        if (step.owner === 'ask') {
          return ask.delegate({ target: policyTarget || 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        if (step.owner === 'corvy') {
          if (typeof runCorvyStep === 'function') {
            const out = await runCorvyStep(stepPrompt, stepDir);
            return { ok: true, text: String(out || 'Listo.'), model: 'Corvy' };
          }
          return ask.delegate({ target: policyTarget || 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        return agents.runAgent(step.owner, stepPrompt, stepDir || null);
      };
      // ask y los especialistas arrancan un agente en frío (opencode, mediana ~57 s): con 120 s morían 1 de cada 4.
      // Corvy también: 13 de 77 pasos se cortaban a los 120 s con el trabajo a medias y otro ejecutor lo repetía encima.
      const limitMs = stepTimeoutMs === DEFAULT_STEP_TIMEOUT_MS ? Math.max(stepTimeoutMs, COLD_AGENT_TIMEOUT_MS) : stepTimeoutMs;
      let stepTimer;
      try {
        res = await Promise.race([
          runStep(),
          new Promise((resolve) => { stepTimer = setTimeout(() => resolve({ ok: false, error: `Timeout del paso (${Math.round(limitMs / 1000)}s)` }), limitMs); })
        ]);
      } catch (e) {
        res = { ok: false, error: e.message };
      } finally {
        clearTimeout(stepTimer);
      }

      step.ms = Date.now() - t0;
      addUsage(mission, { prompt: stepPrompt, text: res?.text || '', usage: res?.usage || null });
      const prevOutputs = (step.history || []).map((h) => h.output).filter(Boolean);
      let combinedRaw = String(res?.text || '').replace(QUESTION_TAG_RE, '').trim();

      // Auto-continuación silenciosa (máx 1 vez por paso) si el modelo cerró diciendo "apenas termine te muestro" / "ahora estoy..."
      if (res?.ok && isIncompleteTail(combinedRaw) && budget.usedAttempts < budget.maxTotalAttempts) {
        budget.usedAttempts += 1;
        const contPrompt = [
          `Paso en curso (${step.title}): ${step.prompt}`,
          `Tu avance anterior quedó a medias:\n${combinedRaw.slice(-420)}`,
          `Continúa y TERMINA exactamente lo que dejaste pendiente ahora mismo. Espera a que terminen los comandos/capturas y entrega el resultado final ya completado (sin decir "apenas termine" ni pedir permiso).`
        ].join('\n\n');
        let contTimer;
        try {
          const contRes = await Promise.race([
            (async () => {
              if (typeof runStepOverride === 'function') return runStepOverride(step, contPrompt, stepDir);
              if (step.owner === 'corvy' && typeof runCorvyStep === 'function') {
                const out = await runCorvyStep(contPrompt, stepDir);
                return { ok: true, text: String(out || ''), model: 'Corvy' };
              }
              return ask.delegate({ target: 'auto', dir: stepDir || null, prompt: contPrompt });
            })(),
            new Promise((resolve) => { contTimer = setTimeout(() => resolve({ ok: false }), stepTimeoutMs); })
          ]);
          const contText = String(contRes?.text || '').replace(QUESTION_TAG_RE, '').trim();
          if (contRes?.ok && contText) {
            combinedRaw = `${combinedRaw}\n${contText}`.trim();
            res = { ...contRes, text: combinedRaw };
          }
        } catch {} finally {
          clearTimeout(contTimer);
        }
        step.ms = Date.now() - t0;
      }

      const rawText = combinedRaw;
      const deferred = isAskingPermissionOrDeferred(String(res?.text || ''));
      const noProgress = !res?.ok || isNoProgressOutput(rawText, prevOutputs) || deferred;

      // Criterios verificables: si el paso declaró cómo se comprueba, el resultado sale de ahí y no del texto del modelo.
      let verifyFail = '';
      if (!noProgress && Array.isArray(step.verify) && step.verify.length) {
        const vDir = projectPath && fs.existsSync(projectPath) ? projectPath : stepDir;
        step.verifyResults = await runVerify(step.verify, vDir, verifyOverride || {});
        const bad = step.verifyResults.filter((r) => !r.ok);
        if (bad.length) verifyFail = `Verificación falló: ${bad.map((r) => `${r.cmd || r.url || r.path}${r.detail ? ` (${errorLine(r.detail).slice(0, 220)})` : ''}`).join('; ')}`;
      }

      if (!noProgress && !verifyFail) {
        step.status = 'done';
        step.output = rawText.slice(0, 1200);
        step.model = res.model || ownerLabel(step.owner);
        step.lastError = '';
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: true, ms: step.ms, output: step.output.slice(0, 140) });
        if (mission.gitAuto && projectPath && fs.existsSync(projectPath)) {
          const tag = gitCheckpoint(mission, projectPath, step);
          if (tag) step.gitTag = tag;
        }
      } else if (verifyFail) {
        step.status = 'failed';
        step.lastError = verifyFail.slice(0, 400);
        step.output = `${rawText.slice(0, 600)}\n${verifyFail}`.trim();
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: false, ms: step.ms, error: verifyFail.slice(0, 300), output: rawText.slice(0, 140) });
      } else {
        const errMsg = String(res?.error || (deferred ? 'Solo anunció o pidió permiso sin ejecutar el paso.' : (rawText ? `Sin avance útil: ${rawText}` : 'El paso no devolvió resultado útil.'))).slice(0, 300);
        step.status = 'failed';
        step.lastError = errMsg;
        step.output = errMsg;
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: false, ms: step.ms, error: errMsg.slice(0, 140), output: rawText.slice(0, 140) });
      }
      if (step.history.length > 4) step.history = step.history.slice(-4);
      return step;
    };

    const attemptRecovery = async (step) => {
      // Presupuesto agotado: pausar en vez de quemar más tokens.
      if (budget.usedAttempts >= budget.maxTotalAttempts) {
        return { recovered: false, reason: `Límite de intentos del plan alcanzado (${budget.maxTotalAttempts}) para ahorrar tokens.` };
      }

      if (isLooping(step)) {
        return { recovered: false, reason: `Falló igual dos veces seguidas, así que no lo repito. ${step.lastError}` };
      }

      // Nivel 1 (0 tokens): pausa breve + cambio de ejecutor de respaldo o reintento limpio si fue error transitorio.
      const altOwner = pickFallbackOwner(step, step.triedOwners);
      if (step.attempts < step.maxAttempts && (altOwner || isTransientError(step.lastError))) {
        const reason = altOwner
          ? `Paso sin avance con ${ownerLabel(step.owner)}; pausando brevemente para probar con ${ownerLabel(altOwner)}`
          : `Error temporal (${step.lastError.slice(0, 60)}); pausando brevemente antes de reintentar`;
        step.status = 'paused';
        mission.status = 'paused';
        mission.pauseReason = reason;
        mission.currentStepId = step.id;
        emit(mission);

        await sleep(retryDelayMs);

        // Si el usuario canceló o pausó manualmente durante la pausa, respetar su decisión.
        const latest = getMission(missionId);
        if (latest?.status === 'cancelled') {
          mission = latest;
          return { recovered: false, cancelled: true };
        }

        if (altOwner) {
          step.owner = altOwner;
          step.strategy = 'fallback_owner';
        } else {
          step.strategy = 'retry_backoff';
        }
        step.status = 'pending';
        mission.status = 'running';
        mission.pauseReason = '';
        mission.recoveries += 1;
        emit(mission);
        return { recovered: true };
      }

      // Nivel 2 (1 llamada barata, acotada por maxRecoveryCalls): diagnosticar y replanificar el paso atascado.
      if (budget.usedRecoveryCalls < budget.maxRecoveryCalls) {
        budget.usedRecoveryCalls += 1;
        step.status = 'paused';
        mission.status = 'paused';
        mission.pauseReason = `Buscando solución alternativa para "${step.title}"…`;
        emit(mission);

        const diag = typeof diagnoseFn === 'function'
          ? await diagnoseFn(mission, step)
          : await diagnoseStuckStep(mission, step);

        if (diag.action === 'skip') {
          step.status = 'skipped';
          step.strategy = 'auto_skipped';
          step.output = `Saltado automáticamente: ${diag.reason || 'paso no crítico bloqueado'}`;
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        if (diag.action === 'split' && splitBlockedStep(mission, step, diag.substeps)) {
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        if (diag.action === 'retry_narrow' && diag.prompt && budget.usedAttempts < budget.maxTotalAttempts) {
          step.prompt = diag.prompt;
          if (diag.owner) step.owner = diag.owner;
          step.maxAttempts = Math.max(step.maxAttempts, step.attempts + 1);
          step.strategy = 'replan_narrow';
          step.status = 'pending';
          mission.status = 'running';
          mission.pauseReason = '';
          mission.recoveries += 1;
          emit(mission);
          return { recovered: true };
        }

        const cause = step.lastError ? `Error: ${step.lastError}` : '';
        return { recovered: false, reason: [String(diag.reason || '').replace(/[.\s]+$/, ''), cause].filter(Boolean).join('. ') || 'El paso necesita tu intervención.' };
      }

      return { recovered: false, reason: step.lastError || 'El paso no avanzó tras los intentos permitidos.' };
    };

    // eslint-disable-next-line no-constant-condition
    outer: while (true) {
    while (true) {
      mission = getMission(missionId) || mission;
      if (mission.status === 'cancelled') return mission;
      if (mission.status === 'paused' && mission.manualPause) return mission;

      const doneIds = new Set(
        mission.steps.filter((s) => s.status === 'done' || s.status === 'skipped').map((s) => s.id)
      );
      const ready = mission.steps.filter((s, idx) => {
        if (s.status !== 'pending') return false;
        const deps = Array.isArray(s.dependsOn)
          ? s.dependsOn
          : (idx > 0 ? [mission.steps[idx - 1].id] : []);
        return deps.every((d) => doneIds.has(d));
      });

      if (!ready.length) break;

      const needApprovalStep = ready.find((s) => s.needsApproval && !s.approved);
      if (needApprovalStep) {
        needApprovalStep.status = 'waiting_approval';
        mission.status = 'waiting_approval';
        mission.currentStepId = needApprovalStep.id;
        emit(mission);
        notify?.add?.('alert', `Plan pausado: ${mission.title}`, `Paso "${needApprovalStep.title}" (${ownerLabel(needApprovalStep.owner)}) espera tu aprobación.`, {
          actions: {
            'Aprobar y seguir': { type: 'mission.approve', missionId: mission.id },
            'Cancelar plan': { type: 'mission.cancel', missionId: mission.id }
          }
        });
        return mission;
      }

      if (ensureMetrics(mission).tokens >= budget.maxTokens) {
        mission.status = 'paused';
        mission.pauseReason = `Tope de tokens de la misión alcanzado (~${mission.metrics.tokens} de ${budget.maxTokens}). Escribe "continúa" para ampliarlo.`;
        mission.budgetHit = 'tokens';
        await finalizeReport(mission);
        emit(mission);
        notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary, { actions: { 'Reanudar': { type: 'mission.resume', missionId: mission.id }, 'Cancelar plan': { type: 'mission.cancel', missionId: mission.id } } });
        return mission;
      }

      for (const s of ready) s.status = 'running';
      mission.status = 'running';
      mission.pauseReason = '';
      mission.currentStepId = ready[0].id;
      emit(mission);

      await Promise.all(ready.map((s) => executeOneStep(s)));
      emit(mission);

      const failedSteps = ready.filter((s) => s.status === 'failed');
      if (failedSteps.length) {
        let allRecovered = true;
        let pauseMsg = '';
        for (const fsStep of failedSteps) {
          const rec = await attemptRecovery(fsStep);
          if (rec.cancelled) return mission;
          if (!rec.recovered) {
            fsStep.status = 'paused';
            allRecovered = false;
            pauseMsg = pauseMsg || `${fsStep.title}: ${rec.reason}`;
          }
        }
        if (!allRecovered) {
          mission.status = 'paused';
          mission.pauseReason = pauseMsg.slice(0, 500);
          mission.currentStepId = failedSteps.find((s) => s.status === 'paused')?.id || mission.currentStepId;
          await finalizeReport(mission);
          emit(mission);
          notify?.add?.('alert', `Plan pausado por bloqueo: ${mission.title}`, mission.summary || mission.pauseReason, {
            actions: {
              'Reanudar': { type: 'mission.resume', missionId: mission.id },
              'Saltar paso': { type: 'mission.skip', missionId: mission.id },
              'Cancelar plan': { type: 'mission.cancel', missionId: mission.id }
            }
          });
          return mission;
        }
      }
    }

    const allFinished = mission.steps.every((s) => s.status === 'done' || s.status === 'skipped');
    if (!allFinished) {
      mission.status = 'paused';
      mission.pauseReason = mission.pauseReason || 'Hay pasos bloqueados por dependencias sin completar.';
      await finalizeReport(mission);
      emit(mission);
      notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary || mission.pauseReason);
      return mission;
    }

    // Revisión del objetivo: ¿se cumplió? Si faltan cosas, nuevas rondas de pasos (máx. 2 por defecto, nunca más de 3).
    const maxRounds = Math.min(HARD_MAX_ROUNDS, clampInt(mission.maxRounds, 0, HARD_MAX_ROUNDS, DEFAULT_MAX_ROUNDS));
    if (reviewFn && !mission.noReview && plannerConfig().review !== false) {
      const dir = projectPath && fs.existsSync(projectPath) ? projectPath : (mission.projectDir ? stepDir : '');
      mission.status = 'running';
      mission.pauseReason = '';
      job_step(mission, 'Revisando si el objetivo quedó cumplido…');
      emit(mission);
      let rv = null;
      try { rv = await reviewFn(mission, { dir }); } catch (e) { rv = { cumplido: true, brechas: [], checks: [], via: `error: ${e.message}` }; }
      const codeFails = (rv.checks || []).filter((c) => !c.ok);
      mission.review = { at: new Date().toISOString(), via: rv.via, checks: rv.checks || [], gaps: rv.brechas || [] };
      if (!rv.cumplido && (rv.brechas || []).length) {
        const seen = new Set(mission.gapHistory || []);
        const fresh = rv.brechas.filter((b) => !seen.has(normGap(b.titulo)));
        const stopReason = !fresh.length
          ? `La misma brecha se repite: ${rv.brechas[0].titulo}. Me detengo para no gastar más.`
          : mission.rounds >= maxRounds
            ? `Se alcanzó el máximo de ${maxRounds} ronda(s) de revisión y aún falta: ${rv.brechas.map((b) => b.titulo).join('; ')}.`
            : ensureMetrics(mission).tokens >= budget.maxTokens ? 'Se alcanzó el tope de tokens de la misión.' : '';
        if (!stopReason) {
          mission.rounds += 1;
          mission.metrics.rounds = mission.rounds;
          mission.gapHistory = [...seen, ...fresh.map((b) => normGap(b.titulo))].slice(-20);
          const added = appendSteps(mission, fresh, { round: mission.rounds });
          budget.maxTotalAttempts = Math.min(budget.maxTotalAttempts + added.length * 2, budget.usedAttempts + 2 * added.length + 2 + (mission.steps.length * 2));
          mission.status = 'running';
          emit(mission);
          if (added.length) continue outer;
        }
        if (codeFails.length || !fresh.length) {
          mission.status = 'paused';
          mission.pauseReason = stopReason.slice(0, 300);
          await finalizeReport(mission);
          emit(mission);
          recordLesson(mission);
          notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.summary, { actions: { 'Reanudar': { type: 'mission.resume', missionId: mission.id }, 'Cancelar plan': { type: 'mission.cancel', missionId: mission.id } } });
          return mission;
        }
      }
    }

    mission.status = 'done';
    mission.pauseReason = '';
    mission.currentStepId = null;
    await finalizeReport(mission);
    emit(mission);
    recordLesson(mission);
    notify?.add?.('system', `Listo: ${mission.title}`, mission.summary, { actions: { 'Ver detalle': { type: 'mission.open', missionId: mission.id } } });
    return mission;
    }
  } finally {
    activeRuns.delete(missionId);
  }
}

function pauseMission(missionId, reason = 'Pausado por el usuario') {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  if (m.status === 'done' || m.status === 'cancelled') return m;
  for (const s of m.steps) {
    if (s.status === 'running') s.status = 'paused';
  }
  m.status = 'paused';
  m.manualPause = true;
  m.pauseReason = String(reason || 'Pausado por el usuario').slice(0, 200);
  return upsertMission(m);
}

function resumeMission(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  if (m.status === 'done' || m.status === 'cancelled') return m;
  if (activeRuns.has(m.id)) return m; // ya está corriendo: no se toca su estado
  const budget = ensureBudget(m);
  let resumedAny = false;
  for (const s of m.steps) {
    if (s.status === 'paused' || s.status === 'failed') {
      s.status = 'pending';
      s.approved = true;
      if (s.attempts >= s.maxAttempts) s.maxAttempts = s.attempts + 1;
      resumedAny = true;
    }
  }
  if (resumedAny && budget.usedAttempts >= budget.maxTotalAttempts) {
    budget.maxTotalAttempts = budget.usedAttempts + 2;
  }
  // Pausada por tope de tokens: se amplía un 50 % al reanudar (el usuario lo pidió explícitamente).
  if (m.budgetHit === 'tokens') { budget.maxTokens = Math.round((budget.maxTokens || DEFAULT_MAX_TOKENS) * 1.5); delete m.budgetHit; }
  // Pausada por la revisión final (brecha repetida o rondas agotadas): una ronda más y se olvida el historial de brechas.
  if (!resumedAny && m.review?.gaps?.length) {
    m.maxRounds = Math.min(HARD_MAX_ROUNDS, (m.rounds || 0) + 1);
    m.gapHistory = [];
    budget.maxTotalAttempts = Math.max(budget.maxTotalAttempts, budget.usedAttempts + 6);
  }
  m.manualPause = false;
  m.pauseReason = '';
  m.status = 'pending';
  return upsertMission(m);
}

function approveStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const step = m.steps.find((s) => s.status === 'waiting_approval' || s.status === 'pending');
  if (step) {
    step.approved = true;
    step.status = 'pending';
  }
  m.manualPause = false;
  m.pauseReason = '';
  m.status = 'pending';
  return upsertMission(m);
}

function skipStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const step = m.steps.find((s) => s.status === 'waiting_approval' || s.status === 'paused' || s.status === 'failed' || s.status === 'pending');
  if (step) {
    step.status = 'skipped';
    step.output = 'Saltado por el usuario';
  }
  m.manualPause = false;
  m.pauseReason = '';
  m.status = 'pending';
  return upsertMission(m);
}

function retryStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const budget = ensureBudget(m);
  const step = m.steps.find((s) => s.status === 'failed' || s.status === 'paused');
  if (step) {
    step.status = 'pending';
    step.approved = true;
    step.output = '';
    if (step.attempts >= step.maxAttempts) step.maxAttempts = step.attempts + 1;
    if (budget.usedAttempts >= budget.maxTotalAttempts) budget.maxTotalAttempts = budget.usedAttempts + 2;
  }
  m.manualPause = false;
  m.pauseReason = '';
  m.status = 'pending';
  return upsertMission(m);
}

function cancelMission(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  m.status = 'cancelled';
  m.manualPause = false;
  return upsertMission(m);
}

async function selftest() {
  const assert = require('assert');
  const os = require('os');
  const origFile = MISSIONS_FILE;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-planner-'));
  MISSIONS_FILE = path.join(tmpDir, 'missions.json');

  try {
    // 1. Clasificador 0-tokens
    assert.strictEqual(shouldPlan('qué hora es').plan, false);
    assert.strictEqual(shouldPlan('sube el volumen').plan, false);
    assert.strictEqual(shouldPlan('/plan revisa MiProyecto').plan, true);
    assert.strictEqual(shouldPlan('/plan revisa MiProyecto').waitApproval, true);
    // Pedidos reales que antes se volvían plan y tardaban minutos: se hacen de corrido.
    for (const t of ['revisa seguridad de MiProyecto y luego haz QA de la web', 'Commit y Push y revisa a ver si se subió', 'Podrías abrir Apple connect y revisar si aceptaron las apps?', 'Revisa mas detalles y luego commitea y push', 'Haz esto:\n1. corrige el título\n2. cambia el color\n3. súbelo', 'genera el mensaje con un resumen del paso a paso']) assert.strictEqual(shouldPlan(t).plan, false, t);
    for (const t of ['Paso 1: audita la seguridad\nPaso 2: corrige lo grave', 'Haz:\n1. crea la base\n2. crea la API\n3. crea la web\n4. publica', 'crea una app de reservas para la barbería', 'arma un plan y ejecútalo para migrar la base']) assert.deepStrictEqual([shouldPlan(t).plan, shouldPlan(t).waitApproval], [true, false], t);

    assert.strictEqual(shouldPlan('No necesitas un plan para esto, hazlo rapido y luego verifica todo local').plan, false);
    assert.strictEqual(shouldPlan('• ¿Quién es el de lentes? → Benjamín\n• ¿Quién tiene tatuaje? → Hans y luego revisa').plan, false);

    // 1b. Títulos sin modelo: sin muletillas ni dictado literal
    assert.strictEqual(titleFromGoal('Sí Porfa Empiezo con eso y si puedes abre el link donde está el Line y revisa por qué'), 'Abre el link donde está el Line y revisa por qué');
    assert.strictEqual(titleFromGoal('Oye, necesito que arregles el login. Después revisa el CSS'), 'Arregles el login');
    assert.strictEqual(titleFromGoal('Contexto y Regla de Entorno Local:\nAntes de iniciar, investiga KYC'), 'Antes de iniciar, investiga KYC');
    assert.strictEqual(titleFromGoal('[Ejecutar en el equipo remoto Mini-Corvy: "x"]\n• ¿En qué URL va la API? → api.x.cl'), 'En qué URL va la API');
    assert.ok(!titleFromGoal('a'.repeat(200)).includes('\n') && titleFromGoal('').length > 0);
    assert.strictEqual(parsePlanJson('', 'Sí porfa revisa el deploy de Render y luego arregla el build').title, 'Revisa el deploy de Render');

    const gated = parsePlanJson('', '1. Lee la reserva y pídeme confirmación antes de escribir.\n2. Con mi sí, actualiza la reserva.').steps;
    assert.deepStrictEqual(gated.map((x) => x.needsApproval), [false, true], 'pausa solo el paso que espera el sí');

    // 2. Parseo JSON + detección de pasos sensibles
    const p = parsePlanJson('```json\n{"title":"Release","steps":[{"title":"Auditar RLS","owner":"secret","prompt":"revisa RLS","needsApproval":false},{"title":"Hacer git push","owner":"corvy","prompt":"git push origin main","needsApproval":false}]}\n```', 'Release');
    assert.strictEqual(p.steps.length, 2);
    assert.strictEqual(p.steps[0].owner, 'secret');
    assert.strictEqual(p.steps[0].needsApproval, false);
    assert.strictEqual(p.steps[1].needsApproval, true, 'detecta git push como sensible aunque el modelo diga false');

    // 3. Resumen 0-tokens
    const sum = formatSummary({ title: 'Demo', steps: [{ title: 'Paso 1', owner: 'secret', status: 'done', output: 'Sin hallazgos críticos.' }] });
    assert.ok(sum.includes('✓ Paso 1 (Secret Corvy)'));

    // 4. Recuperación 0-tokens: paso falla en especialista -> pausa breve y cambia a ejecutor alternativo ('ask') sin gastar tokens extra
    const m1 = createMission({
      goal: 'Auditar repo',
      plan: parsePlanJson('{"title":"Audit","steps":[{"title":"Revisar código","owner":"secret","prompt":"revisa código","dependsOn":[]}]}', 'Auditar repo')
    });
    const ownersSeen = [];
    const r1 = await runMission(m1.id, {
      retryDelayMs: 0,
      runStepOverride: async (step) => {
        ownersSeen.push(step.owner);
        if (step.owner === 'secret') return { ok: false, error: 'Timeout del paso (90s)' };
        return { ok: true, text: 'Revisión completada sin hallazgos.', model: 'opencode/free' };
      }
    });
    assert.strictEqual(r1.status, 'done');
    assert.deepStrictEqual(ownersSeen, ['secret', 'ask']);
    assert.strictEqual(r1.recoveries, 1);
    assert.strictEqual(r1.budget.usedRecoveryCalls, 0, 'recuperación nivel 1 cuesta 0 llamadas LLM extra');

    // 5. Recuperación nivel 2: si sigue bloqueado, diagnostica y divide el paso (o pausa limpiamente sin loop infinito)
    const m2 = createMission({
      goal: 'Arreglar flujo',
      plan: parsePlanJson('{"title":"Fix","steps":[{"title":"Tarea compleja","owner":"ask","prompt":"arregla todo","dependsOn":[]}]}', 'Arreglar flujo')
    });
    let diagCalls = 0;
    const r2 = await runMission(m2.id, {
      retryDelayMs: 0,
      runStepOverride: async (step) => {
        if (step.id === 's1') return { ok: false, error: 'Sin avance' };
        return { ok: true, text: `Subpaso ${step.id} OK`, model: 'opencode/free' };
      },
      diagnoseFn: async () => {
        diagCalls++;
        return {
          action: 'split',
          reason: 'Dividir en 2 pasos simples',
          substeps: [
            { title: 'Subpaso A', owner: 'ask', prompt: 'hacer A' },
            { title: 'Subpaso B', owner: 'ask', prompt: 'hacer B' }
          ]
        };
      }
    });
    assert.strictEqual(r2.status, 'done');
    assert.strictEqual(diagCalls, 1);
    assert.strictEqual(r2.steps.length, 2);

    // 6. Pausa limpia cuando un paso realmente requiere intervención del usuario (sin quemar presupuesto)
    const m3 = createMission({
      goal: 'Desplegar',
      plan: parsePlanJson('{"title":"Deploy","steps":[{"title":"Conectar credencial","owner":"corvy","prompt":"abre navegador y logueate","dependsOn":[]}]}', 'Desplegar')
    });
    const r3 = await runMission(m3.id, {
      retryDelayMs: 0,
      runStepOverride: async () => ({ ok: false, error: 'Falta token de acceso' }),
      diagnoseFn: async () => ({ action: 'pause_user', reason: 'Falta credencial del usuario' })
    });
    assert.strictEqual(r3.status, 'paused');
    assert.ok(r3.pauseReason.includes('Falta credencial'));
    const resumed = resumeMission(m3.id);
    assert.strictEqual(resumed.status, 'pending');
    assert.strictEqual(resumed.steps[0].status, 'pending');

    // 7. Extracción 0-tokens de misiones explícitas (nunca colapsa 4 misiones en 1 paso)
    const multiGoal = [
      'Contexto: trabajar en local sobre MiApp.',
      'Misión 1: UI Principal y Paridad Web vs. Móvil',
      'Audita web y móvil.',
      'Misión 2: Flujo de Registro Web y KYC en Móvil',
      'Genera QR dinámico.',
      'Misión 3: Auditoría Técnica y Seguridad Web',
      'Revisa CSP y CORS.',
      'Misión 4: Validación End-to-End Local',
      'Corre pruebas completas.'
    ].join('\n');
    const ex = extractExplicitSteps(multiGoal);
    assert.strictEqual(ex.steps.length, 4);
    assert.strictEqual(ex.steps[0].needsApproval, false, 'trabajo local no pide permiso');
    assert.deepStrictEqual(ex.steps[1].dependsOn, ['s1']);

    // 8. Respaldo multi-cláusula cuando el LLM falla o devuelve vacío
    const fb = parsePlanJson('', 'Está todo descuadrado verifica el diseño completo y luego continúa con el panel de anfitrión y después muéstralo con capturas');
    assert.ok(fb.steps.length >= 2, 'divide pedidos multi-cláusula en al menos 2 pasos');
    assert.strictEqual(fb.steps.every((s) => !s.needsApproval), true, 'pasos locales autónomos sin pedir permiso');
    const fb2 = parsePlanJson('', 'Conectar Mis departamentos en /anfitrion y revisar Descargar comprobante');
    assert.strictEqual(fb2.steps.length, 2, 'divide "Conectar X y revisar Y" en 2 pasos reales, no 1/1');

    // 9. Detecta respuesta que solo promete, pide permiso o deja trabajo a medias ("apenas termine te muestro")
    assert.strictEqual(isAskingPermissionOrDeferred('Con esto verificado, paso a buscar referencias y mejorar la web.'), true);
    assert.strictEqual(isAskingPermissionOrDeferred('Listo.\n[PREGUNTA] ¿Seguimos ahora? | Sí | No'), true);
    assert.strictEqual(isIncompleteTail('Ya conecté /anfitrion y pasó typecheck. Ahora estoy tomando la captura de /anfitrion; apenas termine te muestro el resultado.'), true);
    assert.strictEqual(isIncompleteTail("I'll follow the attached instructions. First, let me load the work-method skill and inspect the current state of the MiApp project."), true);
    assert.strictEqual(isAskingPermissionOrDeferred('Actualicé Navbar.tsx y compiló sin errores (46 rutas).'), false);

    // 10. Informe de entrega determinista (Spec 2.1): <= 6 líneas, con secciones, sin cortar a 300 caracteres
    const m4 = createMission({ goal: 'Crear landing de prueba', plan: parsePlanJson('{"title":"Landing","steps":[{"title":"Crear página","owner":"ask","prompt":"crea index.html"},{"title":"Revisar enlaces","owner":"ask","prompt":"revisa"},{"title":"Optimizar","owner":"ask","prompt":"x"},{"title":"Entregar","owner":"ask","prompt":"y"}]}', 'Crear landing') });
    const r4 = await runMission(m4.id, { retryDelayMs: 0, review: false, runStepOverride: async (st) => ({ ok: true, text: `Creé ${st.title}. [ARCHIVO: C:\\tmp\\${st.id}.html] Servido en http://localhost:5173/`, model: 'opencode/free' }) });
    assert.strictEqual(r4.status, 'done');
    const lines4 = r4.summary.split('\n');
    assert.ok(lines4.length <= 6, 'informe de 6 líneas como máximo');
    assert.ok(/\*\*Hecho:\*\*/.test(r4.summary) && /Cómo probarlo/.test(r4.summary) && /Falta/.test(r4.summary) && /Siguiente paso/.test(r4.summary));
    assert.ok(/tokens \(estimado\)/.test(r4.summary) && /ronda/.test(r4.summary), 'incluye rondas y tokens estimados');
    assert.ok(r4.detail.includes('✓ Crear página'), 'detalle por paso queda aparte');
    const rep4 = buildReport(r4);
    assert.strictEqual(rep4.url, 'http://localhost:5173/');
    assert.strictEqual(rep4.archivos.length, 4);
    // Con el modelo caído, plantilla en < 1 s
    const tS = Date.now();
    const failing = await summarizeReport(rep4, { llm: async () => { throw new Error('caído'); } });
    assert.strictEqual(failing.via, 'plantilla');
    assert.ok(Date.now() - tS < 1000);

    // 11. Revisión del objetivo: build roto agrega un paso de corrección y lo ejecuta; nunca más de 3 rondas
    let buildOk = false;
    const m5 = createMission({ goal: 'Arreglar build de la app', plan: parsePlanJson('{"title":"Build","steps":[{"title":"Editar código","owner":"ask","prompt":"edita"},{"title":"Compilar","owner":"ask","prompt":"compila"}]}', 'x') });
    const ran5 = [];
    const r5 = await runMission(m5.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => { ran5.push(st.title); if (/Corregir fallo/.test(st.title)) buildOk = true; return { ok: true, text: `Actualicé ${st.title}.` }; },
      verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: buildOk, detail: buildOk ? '' : 'error TS2304' }) },
      review: (m) => reviewGoal(m, { llm: null, checks: [{ type: 'cmd', cmd: 'npm run build' }], runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: buildOk, detail: buildOk ? '' : 'error TS2304' }) })
    });
    assert.strictEqual(r5.status, 'done', 'termina cuando el build pasa');
    assert.ok(ran5.some((t) => /Corregir fallo de "npm run build"/.test(t)), 'agregó y ejecutó el paso de corrección');
    assert.strictEqual(r5.rounds, 1);

    const m6 = createMission({ goal: 'Arreglar build imposible', plan: parsePlanJson('{"title":"Build","steps":[{"title":"Editar","owner":"ask","prompt":"edita"},{"title":"Compilar","owner":"ask","prompt":"c"}]}', 'x') });
    const r6 = await runMission(m6.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => ({ ok: true, text: `Actualicé ${st.title}.` }),
      review: async () => ({ cumplido: false, brechas: [{ titulo: 'Corregir fallo de "npm run build"', owner: 'corvy', prompt: 'corrige' }], checks: [{ type: 'cmd', cmd: 'npm run build', ok: false, detail: 'error' }], via: 'test' })
    });
    assert.strictEqual(r6.status, 'paused', 'con el build roto no termina en done');
    assert.ok(/misma brecha/i.test(r6.pauseReason), 'se detiene con la brecha repetida y la reporta');
    assert.ok(r6.rounds <= 3);
    assert.ok(/Bloqueo/.test(r6.summary));

    // 12. Paso sensible agregado por la revisión queda esperando aprobación
    const m7 = createMission({ goal: 'Publicar cambios', plan: parsePlanJson('{"title":"Pub","steps":[{"title":"Preparar","owner":"ask","prompt":"p"},{"title":"Probar","owner":"ask","prompt":"t"}]}', 'x') });
    const r7 = await runMission(m7.id, {
      retryDelayMs: 0,
      runStepOverride: async (st) => ({ ok: true, text: `Actualicé ${st.title}.` }),
      review: async () => ({ cumplido: false, brechas: [{ titulo: 'Hacer git push a main', owner: 'corvy', prompt: 'git push origin main' }], checks: [], via: 'test' })
    });
    assert.strictEqual(r7.status, 'waiting_approval');
    assert.strictEqual(r7.steps[r7.steps.length - 1].needsApproval, true);

    // 13. Criterios verificables: el estado del paso sale de la verificación, no del texto
    const m8 = createMission({ goal: 'Generar archivo', plan: parsePlanJson(`{"title":"F","steps":[{"title":"Crear reporte","owner":"ask","prompt":"crea","verify":["${path.join(tmpDir, 'no-existe.txt').replace(/\\/g, '/')}"]},{"title":"Fin","owner":"ask","prompt":"f"}]}`, 'x') });
    assert.strictEqual(m8.steps[0].verify[0].type, 'file');
    const r8 = await runMission(m8.id, { retryDelayMs: 0, review: false, runStepOverride: async () => ({ ok: true, text: 'Implementé y creé el reporte.' }), diagnoseFn: async () => ({ action: 'pause_user', reason: 'no se generó' }) });
    assert.strictEqual(r8.status, 'paused', 'dice "creé" pero el archivo no existe: no se da por hecho');
    assert.ok(r8.steps[0].history.some((h) => /Verificación falló/.test(h.error || '')), 'el primer intento falló por la verificación');

    // 14. "Continúa" se reconoce sin modelo
    assert.deepStrictEqual(matchContinuation('continúa'), { kind: 'continue', extra: '' });
    assert.deepStrictEqual(matchContinuation('Sigue por favor'), { kind: 'continue', extra: '' });
    assert.deepStrictEqual(matchContinuation('dale'), { kind: 'continue', extra: '' });
    assert.strictEqual(matchContinuation('ya, y ahora agrega un modo oscuro').extra, 'agrega un modo oscuro');
    assert.strictEqual(matchContinuation('continúa la historia del dragón con más detalle'), null);
    const m9 = createMission({ goal: 'g', chatId: 'c-test', plan: parsePlanJson('{"title":"T","steps":[{"title":"A","owner":"ask","prompt":"a"},{"title":"B","owner":"ask","prompt":"b"}]}', 'g') });
    pauseMission(m9.id);
    assert.strictEqual(findResumableMission('c-test').id, m9.id);
    const added9 = appendSteps(getMission(m9.id), ['agrega un modo oscuro']);
    assert.strictEqual(added9.length, 1);

    // 15. Lecciones y plantillas: recuperación exitosa -> regla candidata; 👍 -> plantilla que evita generatePlan
    const lessonsFile = path.join(tmpDir, 'rule-candidates.jsonl');
    assert.ok(fs.existsSync(path.join(tmpDir, 'mission-lessons.jsonl')));
    assert.ok(fs.existsSync(lessonsFile) && fs.readFileSync(lessonsFile, 'utf8').includes('candidata'), 'recuperación de m1 genera regla candidata');
    const rated = rateMission(r4.id, 'up');
    assert.ok(rated.template && rated.template.steps.length === 4);
    const fromTpl = await generatePlan('Crear landing de prueba');
    assert.strictEqual(fromTpl.fromTemplate, rated.template.key, 'pedido similar usa la plantilla sin llamar al planificador');
    assert.strictEqual(fromTpl.steps.length, 4);

    // 16. Carpeta del proyecto: una carpeta que agrupa proyectos no sirve; se usa el proyecto nombrado
    const pd = path.join(tmpDir, 'Proyectos');
    const mk = (rel, pkg) => { fs.mkdirSync(path.join(pd, rel), { recursive: true }); writeFileAtomic(path.join(pd, rel, 'package.json'), JSON.stringify(pkg)); };
    mk('Grupo A/MiApp-Design', {});
    mk('Grupo A/Otra', { scripts: { build: 'x' } });
    mk('Grupo B/Tienda', { scripts: { 'api:test': 'x' } });
    fs.mkdirSync(path.join(pd, 'Grupo B/Tienda/.git'));
    fs.writeFileSync(path.join(pd, 'Grupo B/Tienda/.git/config'), '[remote "origin"]\n\turl = https://github.com/x/MiApp.git\n');
    const rd = (raw, ...texts) => resolveProjectDir(raw, { projectsDir: pd, texts });
    assert.strictEqual(rd('Grupo A', 'revisa Tienda'), 'Grupo B/Tienda');
    assert.strictEqual(rd('Grupo A', 'revisa las apps', 'subí MiApp a la tienda de apps... repo MiApp.git'), 'Grupo B/Tienda', 'alias del repo y contexto del chat');
    assert.strictEqual(rd('Grupo A', 'revisa MiApp-Design'), 'Grupo A/MiApp-Design');
    assert.strictEqual(rd('Grupo A', 'revisa todo'), '', 'sin proyecto claro no se inventa');
    assert.strictEqual(rd('Grupo A', 'compara Otra con Tienda'), '', 'dos candidatos: no se adivina');
    assert.strictEqual(rd('Grupo A/Otra', 'revisa Tienda'), 'Grupo A/Otra', 'una carpeta válida se respeta');
    assert.strictEqual(rd('Tienda'), 'Grupo B/Tienda');
    assert.strictEqual(rd('Proyecto Nuevo'), 'Proyecto Nuevo');
    assert.strictEqual(rd(''), '');

    // 17. Solo se corren scripts que existen; lo omitido no bloquea ni cuenta como prueba
    const sk = await runCheckCmd('npm run build', path.join(pd, 'Grupo A'));
    assert.ok(sk.ok && sk.skipped && /package\.json/.test(sk.detail));
    assert.ok((await runCheckCmd('npm test', path.join(pd, 'Grupo B/Tienda'))).skipped);
    assert.strictEqual(missingScript('npm run build', path.join(pd, 'Grupo A/Otra')), '');
    const m10 = createMission({ goal: 'Revisar Tienda', plan: parsePlanJson('{"title":"R","projectDir":"Grupo A","steps":[{"title":"Ver estado","owner":"ask","prompt":"mira","verify":["npm run build"]},{"title":"Anotar","owner":"ask","prompt":"anota"}]}', 'x') });
    let dir10 = '';
    const r10 = await runMission(m10.id, { projectsDir: pd, retryDelayMs: 0, runStepOverride: async (st, _p, d) => { dir10 = d; return { ok: true, text: `Actualicé ${st.title}.` }; } });
    assert.strictEqual(r10.status, 'done', 'un build inexistente ya no bloquea el plan');
    assert.strictEqual(path.resolve(dir10), path.resolve(pd, 'Grupo B/Tienda'));
    assert.ok(!/verificaciones automáticas pasaron/.test(r10.summary));

    // 18. La pausa muestra el error real, no el cierre genérico de npm
    assert.ok(/Could not read package\.json/.test(errorLine('npm error code ENOENT\nnpm error enoent Could not read package.json: x\nnpm error A complete log of this run can be found in: C:\\x\\_logs\\1.log')));
    const m11 = createMission({ goal: 'g', plan: parsePlanJson('{"title":"E","steps":[{"title":"Compilar","owner":"ask","prompt":"c","verify":["npm run build"]},{"title":"Fin","owner":"ask","prompt":"f"}]}', 'x') });
    const r11 = await runMission(m11.id, { retryDelayMs: 0, runStepOverride: async (st) => ({ ok: true, text: `Actualicé el código, intento ${st.attempts}.` }), verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: false, detail: 'src/a.ts(1,1): error TS2304: falta X\nnpm error A complete log of this run can be found in: C:\\x' }) }, diagnoseFn: async () => ({ action: 'pause_user', reason: 'No se encontró alternativa automática' }) });
    assert.ok(/TS2304/.test(r11.pauseReason) && /TS2304/.test(r11.summary));

    // 20. Conversar no dispara planes; una orden sí
    for (const t of ['No pero era un caso hipotético no tenías que hacerlo, revisa y luego corrige', 'Aún no no vamos a hacer nada esto solamente para conversar y además ver qué más te puede servir', 'Exacto a eso me refiero, que puedas entender por qué falla y buscar la solución y también arregla cosas', '¿Qué opinas de cambiar la base de datos y luego hacer deploy en Render?']) {
      assert.strictEqual(isTalk(t), true, t);
      assert.strictEqual(shouldPlan(t).plan, false, t);
    }
    for (const t of ['Revisa el código residual y luego haz push', 'Qué documentos faltan, y no hagas nada más', 'Agrega por ejemplo un botón y luego revisa la web']) assert.strictEqual(isTalk(t), false, t);
    assert.strictEqual(shouldPlan('/plan qué pasaría si migramos la base').plan, true);

    // 21. Navegador, git y publicación van a Corvy, no al modelo rápido; un "no se pudo" no cuenta como hecho
    const own = parsePlanJson('{"title":"T","steps":[{"title":"Revisar builds en App Store Connect","owner":"ask","prompt":"mira"},{"title":"Resumir hallazgos","owner":"ask","prompt":"resume el texto"}]}', 'x').steps;
    assert.deepStrictEqual(own.map((x) => x.owner), ['corvy', 'ask']);
    assert.strictEqual(pickFallbackOwner({ owner: 'corvy', title: 'Hacer deploy en Vercel', prompt: '' }), null);
    assert.strictEqual(isNoProgressOutput(`No se indicó ninguna URL en el pedido ${'x'.repeat(200)}`), true);
    assert.strictEqual(isNoProgressOutput('No encontré errores: revisé 12 pantallas.'), false);
    assert.strictEqual(isNoProgressOutput(`No pude abrir una pantalla, pero revisé las otras 20. ${'x'.repeat(150)}`), false);

    // 22. Mismo fallo dos veces: se detiene sin gastar el diagnóstico
    let diag12 = 0;
    const m12 = createMission({ goal: 'g', plan: parsePlanJson('{"title":"L","steps":[{"title":"Escribir módulo","owner":"ask","prompt":"c","verify":["npm run build"]},{"title":"Fin","owner":"ask","prompt":"f"}]}', 'x') });
    const r12 = await runMission(m12.id, { retryDelayMs: 0, runStepOverride: async (st) => ({ ok: true, text: `Actualicé el código, intento ${st.attempts}.` }), verifyOverride: { runCmd: async (cmd) => ({ type: 'cmd', cmd, ok: false, detail: 'error TS2304: falta X' }) }, diagnoseFn: async () => { diag12++; return { action: 'pause_user', reason: 'x' }; } });
    assert.strictEqual(diag12, 0);
    assert.ok(/dos veces/.test(r12.pauseReason) && /TS2304/.test(r12.pauseReason));

    // 19. "Continúa" con un plan corriendo no despierta uno viejo, y lo agregado en marcha no se pierde
    const two = '{"title":"T","steps":[{"title":"A","owner":"ask","prompt":"a"},{"title":"B","owner":"ask","prompt":"b"}]}';
    const old = createMission({ goal: 'viejo', chatId: 'c-dos', plan: parsePlanJson(two, 'g') });
    pauseMission(old.id);
    const cur = createMission({ goal: 'actual', chatId: 'c-dos', plan: parsePlanJson(two, 'g') });
    let found = '';
    const ran = [];
    const rCur = await runMission(cur.id, { retryDelayMs: 0, review: false, runStepOverride: async (st) => {
      ran.push(st.title);
      if (ran.length === 1) {
        found = findResumableMission('c-dos').id;
        const fresh = getMission(resumeMission(found).id);
        appendSteps(fresh, ['Agregar modo oscuro']);
        upsertMission(fresh);
      }
      return { ok: true, text: `Actualicé ${st.title}.` };
    } });
    assert.strictEqual(found, cur.id);
    assert.strictEqual(rCur.status, 'done');
    assert.deepStrictEqual(ran, ['A', 'B', 'Agregar modo oscuro']);
    assert.strictEqual(findResumableMission('c-dos').id, old.id);

    console.log('OK planner.js');
  } finally {
    MISSIONS_FILE = origFile;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = { titleFromGoal, generateTitle,
  get MISSIONS_FILE() { return MISSIONS_FILE; },
  shouldPlan,
  generatePlan,
  parsePlanJson,
  createMission,
  getMission,
  upsertMission,
  loadMissions,
  runMission,
  pauseMission,
  resumeMission,
  approveStep,
  skipStep,
  retryStep,
  cancelMission,
  ownerLabel,
  formatSummary,
  extractExplicitSteps,
  splitClausesToSteps,
  isIncompleteTail,
  isAskingPermissionOrDeferred,
  pickFallbackOwner,
  isTransientError,
  isNoProgressOutput,
  buildReport,
  templateReport,
  summarizeReport,
  reviewGoal,
  appendSteps,
  matchContinuation,
  findResumableMission,
  recordLesson,
  rateMission,
  saveTemplateFrom,
  findTemplate,
  normalizeVerify,
  isTalk,
  listProjects,
  resolveProjectDir,
  projectHints,
  runVerify,
  _setFile: (f) => { MISSIONS_FILE = f; }
};

if (require.main === module) {
  if (process.argv[2] === 'selftest') selftest().catch((e) => { console.error(e); process.exit(1); });
  else console.log(JSON.stringify(loadMissions(), null, 2));
}
