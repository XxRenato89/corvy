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

const ROOT = path.join(__dirname, '..', '..');
let MISSIONS_FILE = path.join(ROOT, 'data', 'missions.json');

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj, null, 2), 'utf8');
};

// Señales 0-tokens de tarea compuesta multi-paso.
const MULTI_STEP_RE = /\b(y\s+(luego|despu[eé]s|tambi[eé]n|adem[aá]s|revisa|arregla|corrige|publica|sube|haz\s+push|deploy|verifica|testea|crea|env[ií]a|contin[uú]a|mu[eé]stra\w*)|paso\s+a\s+paso|paso\s+por\s+paso|misi[oó]n\s*1\b|prepara\s+(el\s+)?(release|deploy|lanzamiento|entregable)|audita\s+y\s+|crea\s+(una?\s+)?(app|web|landing|proyecto|sistema)\b)/i;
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
const DEFERRED_ONLY_RE = /(?:^|\n)\s*(?:con\s+esto\s+verificado[^.\n]*,\s*)?(?:paso\s+a\b|voy\s+a\b|el\s+siguiente\s+paso\s+es\b|listo\s+para\s+(?:pasar|iniciar)\b|quedo\s+atento\s+a\s+tu\s+respuesta|¿seguimos\s+ahora|¿con\s+qu[eé]\s+misi[oó]n\s+partimos)/i;
// Detecta cuando el cierre del mensaje dejó trabajo en curso ("apenas termine te muestro", "ahora estoy tomando la captura...") o solo anunció que va a empezar ("First, let me load...", "Voy a revisar...").
const INCOMPLETE_TAIL_RE = /(apenas\s+termine\w*\s+te\s+(muestro|aviso|confirmo|paso)|en\s+cuanto\s+termine\w*\s+(te\s+|verifico|contin[uú]o|muestro)|sigo\s+esperando\s+que\s+termine|ahora\s+estoy\s+(tomando|verificando|revisando|probando|corriendo|levantando|compilando)|estoy\s+(verificando|tomando|probando|revisando|compilando)[^.\n]{0,90}(apenas|en\s+cuanto|te\s+muestro)|quedo\s+atento\s+a\s+tu\s+respuesta|listo\s+para\s+(pasar\s+a|iniciar)\s+la\s+misi[oó]n|¿seguimos\s+ahora\s+con|(?:first,\s*)?(?:let\s+me|i['’]?ll)\s+(?:load|inspect|check|read|start|review|look\s+at)\b|^(?:voy\s+a|primero\s+(?:voy\s+a|revisar[eé]|cargar[eé])|d[eé]jame\s+(?:revisar|ver|inspeccionar))\b)/i;
const NO_PLAN_RE = /\b(no\s+(necesitas|hace\s+falta|hagas|armes|quiero)\s+(un\s+|el\s+)?plan|sin\s+plan)\b/i;
const STALE_RUNNING_MS = 30 * 60 * 1000;
const QUESTION_TAG_RE = /\n*\[PREGUNTA\][^\n]*/gi;

const DEFAULT_STEP_TIMEOUT_MS = 120000;
const COLD_AGENT_TIMEOUT_MS = 240000;
const DEFAULT_RETRY_DELAY_MS = 3500;
const DEFAULT_MAX_STEP_ATTEMPTS = 2;
const DEFAULT_MAX_RECOVERY_CALLS = 2;
const MAX_TOTAL_STEPS = 8;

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

function makeStep({ idx, title, owner, prompt, dependsOn = null, needsApproval = false }) {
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
    history: []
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
  const norm = clean.toLowerCase().replace(/\s+/g, ' ');
  return prevOutputs.some((p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ') === norm);
}

function pickFallbackOwner(step, triedOwners = []) {
  const tried = new Set([step.owner, ...triedOwners]);
  const needsCorvy = BROWSER_PC_RE.test(`${step.title || ''} ${step.prompt || ''}`);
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
  if (t.length < 28 || SIMPLE_SKIP_RE.test(t)) {
    return { plan: false, waitApproval: false, goal: t };
  }
  if (MULTI_STEP_RE.test(t)) {
    return { plan: true, waitApproval: false, goal: t };
  }
  // También detecta si mezcla >= 2 dominios de especialistas en una sola petición.
  const domains = [
    /\b(seguridad|audita|rls|secretos|vulnerab)/i,
    /\b(qa|links\s+rotos|capturas|inspector|revisa\s+la\s+web)/i,
    /\b(base\s+de\s+datos|sql|supabase|postgres|migraci[oó]n)/i,
    /\b(optimiza\w*\s+im[aá]genes|webp|pixel)/i,
    /\b(informe|excel|pdf|entregable)/i,
    /\b(deploy|publica|push|render|vercel)/i
  ];
  const hits = domains.filter((re) => re.test(t)).length;
  if (hits >= 2) return { plan: true, waitApproval: false, goal: t };
  return { plan: false, waitApproval: false, goal: t };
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
  const validOwners = new Set(['secret', 'inspector', 'archi', 'hunter', 'office', 'pixel', 'watch', 'ask', 'corvy']);
  let steps = rawSteps.slice(0, MAX_TOTAL_STEPS).map((s, i) => {
    const owner = validOwners.has(String(s?.owner || '').toLowerCase()) ? String(s.owner).toLowerCase() : 'corvy';
    const title = cleanTitle(s?.title || `Paso ${i + 1}`, 84);
    const prompt = String(s?.prompt || title).trim().slice(0, 700);
    const needsApproval = Boolean(s?.needsApproval) && SENSITIVE_STEP_RE.test(`${title} ${prompt}`);
    const idx = i + 1;
    const dependsOn = Array.isArray(s?.dependsOn)
      ? s.dependsOn
          .map((d) => (typeof d === 'number' ? `s${d}` : String(d || '').trim()))
          .filter((d) => /^s\d+$/.test(d) && Number(d.slice(1)) < idx)
      : (idx > 1 ? [`s${idx - 1}`] : []);
    return makeStep({ idx, title, owner, prompt, dependsOn, needsApproval });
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

async function generatePlan(goal, { projectsDir = '', agentsDefs = null } = {}) {
  // 1) Si el usuario ya enumeró misiones/pasos explícitos (Misión 1, Misión 2...), extráelos a 0 tokens y 0 ms.
  const explicit = extractExplicitSteps(goal);
  if (explicit && explicit.steps.length >= 2) {
    // Los pasos ya vienen del usuario; solo falta un título que resuma la tarea (~2 s, o 0 tokens si no hay modelo).
    return { ...explicit, title: await generateTitle(goal) };
  }

  const ask = require('./ask');
  const agents = require('./agents');
  const defs = agentsDefs || agents.loadDefs();
  let dirs = [];
  try {
    if (projectsDir && fs.existsSync(projectsDir)) {
      dirs = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).slice(0, 14);
    }
  } catch {}

  const specLines = defs.map((d) => `- ${d.name}: ${d.description.split('.')[0]}`).join('\n');
  const prompt = [
    `Divide el siguiente pedido en un plan concreto de 2 a 5 pasos secuenciales y asigna el mejor ejecutor a cada paso.`,
    `Ejecutores disponibles:`,
    specLines,
    `- ask: resúmenes, borradores o análisis cortos (modelos baratos/gratis)`,
    `- corvy: código, diseño UI, navegador, Brave, capturas, WhatsApp, Gmail o control del PC`,
    dirs.length ? `Carpetas en Proyectos: ${dirs.join(', ')}` : '',
    `Pedido: "${goal}"`,
    `Responde SOLO con JSON válido (sin markdown ni texto extra):`,
    `{"title":"título de la tarea","projectDir":"subcarpeta o vacío","steps":[{"title":"verbo + acción concreta","owner":"secret|inspector|archi|hunter|office|pixel|watch|ask|corvy","prompt":"encargo autocontenido y ejecutable","needsApproval":false,"dependsOn":[]}]}`,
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
      usedRecoveryCalls: 0
    },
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
  const validOwners = new Set(['secret', 'inspector', 'archi', 'hunter', 'office', 'pixel', 'watch', 'ask', 'corvy']);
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
  onUpdate
} = {}) {
  if (activeRuns.has(missionId)) return getMission(missionId);
  let mission = getMission(missionId);
  if (!mission) throw new Error(`Misión no encontrada: ${missionId}`);
  if (mission.status === 'done' || mission.status === 'cancelled') return mission;

  activeRuns.add(missionId);
  const ask = require('./ask');
  const agents = require('./agents');
  const emit = (m) => {
    mission = upsertMission(m);
    try { onUpdate?.(mission); } catch {}
    return mission;
  };

  try {
    const budget = ensureBudget(mission, maxRecoveryCalls);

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

    const stepDir = mission.projectDir && projectsDir
      ? (fs.existsSync(path.join(projectsDir, mission.projectDir)) ? path.join(projectsDir, mission.projectDir) : projectsDir)
      : projectsDir;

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
      const runStep = async () => {
        if (typeof runStepOverride === 'function') {
          return runStepOverride(step, stepPrompt, stepDir);
        }
        if (step.owner === 'ask') {
          return ask.delegate({ target: 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        if (step.owner === 'corvy') {
          if (typeof runCorvyStep === 'function') {
            const out = await runCorvyStep(stepPrompt, stepDir);
            return { ok: true, text: String(out || 'Listo.'), model: 'Corvy' };
          }
          return ask.delegate({ target: 'auto', dir: stepDir || null, prompt: stepPrompt });
        }
        return agents.runAgent(step.owner, stepPrompt, stepDir || null);
      };
      // ask y los especialistas arrancan un agente en frío (opencode, mediana ~57 s): con 120 s morían 1 de cada 4.
      const limitMs = stepTimeoutMs === DEFAULT_STEP_TIMEOUT_MS && step.owner !== 'corvy' ? COLD_AGENT_TIMEOUT_MS : stepTimeoutMs;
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

      if (!noProgress) {
        step.status = 'done';
        step.output = rawText.slice(0, 1200);
        step.model = res.model || ownerLabel(step.owner);
        step.lastError = '';
        step.history.push({ attempt: step.attempts, owner: step.owner, ok: true, ms: step.ms, output: step.output.slice(0, 140) });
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

        return { recovered: false, reason: diag.reason || step.lastError || 'El paso necesita tu intervención.' };
      }

      return { recovered: false, reason: step.lastError || 'El paso no avanzó tras los intentos permitidos.' };
    };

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
          mission.pauseReason = pauseMsg.slice(0, 220);
          mission.currentStepId = failedSteps.find((s) => s.status === 'paused')?.id || mission.currentStepId;
          emit(mission);
          notify?.add?.('alert', `Plan pausado por bloqueo: ${mission.title}`, mission.pauseReason, {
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
      mission.summary = formatSummary(mission);
      emit(mission);
      notify?.add?.('alert', `Plan pausado: ${mission.title}`, mission.pauseReason);
      return mission;
    }

    mission.status = 'done';
    mission.pauseReason = '';
    mission.currentStepId = null;
    mission.summary = formatSummary(mission);
    emit(mission);
    notify?.add?.('system', `Plan terminado: ${mission.title}`, mission.summary.slice(0, 300));
    return mission;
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
    assert.strictEqual(shouldPlan('revisa seguridad de MiProyecto y luego haz QA de la web').plan, true);
    assert.strictEqual(shouldPlan('revisa seguridad de MiProyecto y luego haz QA de la web').waitApproval, false);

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
  _setFile: (f) => { MISSIONS_FILE = f; }
};

if (require.main === module) {
  if (process.argv[2] === 'selftest') selftest().catch((e) => { console.error(e); process.exit(1); });
  else console.log(JSON.stringify(loadMissions(), null, 2));
}
