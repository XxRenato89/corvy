/** Corvy — Planificador. Pasos de una misión: a quién le toca cada uno, cómo se arman y cómo se dividen o agregan. */
const { BROWSER_PC_RE, SENSITIVE_STEP_RE, needsCorvyFor, NO_PLAN_RE, SIMPLE_SKIP_RE, isTalk, STEP_HEADING_RE, PLAN_REQUEST_RE } = require('./detect');
const { cleanTitle, titleFromGoal } = require('./titles');
const { DEFAULT_MAX_STEP_ATTEMPTS, MAX_TOTAL_STEPS } = require('./limits');
const { activeRuns } = require('./store');

// Comandos que el planner puede correr solo para verificar un paso (build/tests): nada que borre, publique o instale global.
const VERIFY_CMD_RE = /^(?:npm\s+(?:run\s+[\w:-]+|test|ci)|pnpm\s+(?:run\s+)?[\w:-]+|yarn\s+(?:run\s+)?[\w:-]+|npx\s+(?:tsc|vue-tsc|eslint|vitest\s+run)\b[^&|;]*|node\s+[\w./\\-]+\.m?js(?:\s+[\w:-]+)*|python\s+-m\s+(?:pytest|compileall)\b[^&|;]*|pytest\b[^&|;]*|cargo\s+(?:build|test|check)\b[^&|;]*|go\s+(?:build|test|vet)\b[^&|;]*)$/i;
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

module.exports = {
  extractExplicitSteps, makeStep, parsePlanJson, ownerLabel, VERIFY_CMD_RE, pickFallbackOwner, appendSteps,
  shouldPlan, splitClausesToSteps, normalizeVerify
};
