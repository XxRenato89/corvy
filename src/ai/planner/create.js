/** Corvy — Planificador. Armar el plan con el modelo rápido y crear la misión. */
const fs = require('fs');
const { extractExplicitSteps, makeStep, parsePlanJson } = require('./steps');
const { generateTitle, titleFromGoal, TITLE_RULES, quickLlm } = require('./titles');
const { findTemplate } = require('./lessons');
const { listProjects } = require('./projects');
const { MAX_TOTAL_STEPS, DEFAULT_MAX_STEP_ATTEMPTS, DEFAULT_MAX_RECOVERY_CALLS, DEFAULT_MAX_TOKENS } = require('./limits');
const { upsertMission } = require('./store');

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

  const ask = require('../ask');
  const agents = require('../agents');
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

module.exports = { createMission, generatePlan };
