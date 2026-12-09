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
const MISSIONS_FILE = path.join(ROOT, 'data', 'missions.json');

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj, null, 2), 'utf8');
};

// Señales 0-tokens de tarea compuesta multi-paso.
const MULTI_STEP_RE = /\b(y\s+(luego|despu[eé]s|tambi[eé]n|adem[aá]s|revisa|arregla|corrige|publica|sube|haz\s+push|deploy|verifica|testea|crea|env[ií]a)|paso\s+a\s+paso|prepara\s+(el\s+)?(release|deploy|lanzamiento|entregable)|audita\s+y\s+|crea\s+(una?\s+)?(app|web|landing|proyecto|sistema)\b)/i;
const SIMPLE_SKIP_RE = /^(hola|buenas|gracias|ok|listo|continua|qu[eé]\s+hora|sube|baja|silencia|pausa|abre\s+\S+$|pon\s+m[uú]sica)/i;
const SENSITIVE_STEP_RE = /\b(git\s+push|publica\w*|deploy\w*|despliega\w*|env[ií]a\w*\s+(correo|mail|whatsapp|mensaje)|borra\w*|elimina\w*|pagar|compra\w*)\b/i;

function shouldPlan(rawText) {
  const t = String(rawText || '').trim();
  if (!t) return { plan: false, waitApproval: false, goal: '' };
  if (/^\/plan\b/i.test(t)) {
    const goal = t.replace(/^\/plan\b\s*/i, '').trim();
    return { plan: Boolean(goal), waitApproval: true, goal };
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
  return Array.isArray(list) ? list : [];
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
  const steps = rawSteps.slice(0, 6).map((s, i) => {
    const owner = validOwners.has(String(s?.owner || '').toLowerCase()) ? String(s.owner).toLowerCase() : 'ask';
    const title = String(s?.title || `Paso ${i + 1}`).trim().slice(0, 90);
    const prompt = String(s?.prompt || title).trim().slice(0, 600);
    const needsApproval = Boolean(s?.needsApproval) || SENSITIVE_STEP_RE.test(`${title} ${prompt}`);
    return {
      id: `s${i + 1}`,
      title,
      owner,
      prompt,
      needsApproval,
      status: 'pending',
      output: '',
      model: '',
      ms: 0
    };
  }).filter((s) => s.title);

  if (!steps.length) {
    steps.push({
      id: 's1',
      title: fallbackGoal.slice(0, 80),
      owner: 'corvy',
      prompt: fallbackGoal,
      needsApproval: SENSITIVE_STEP_RE.test(fallbackGoal),
      status: 'pending',
      output: '',
      model: '',
      ms: 0
    });
  }

  return {
    title: String(parsed?.title || fallbackGoal).trim().slice(0, 80),
    projectDir: String(parsed?.projectDir || '').trim(),
    steps
  };
}

async function generatePlan(goal, { projectsDir = '', agentsDefs = null } = {}) {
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
    `Divide el siguiente pedido en un plan corto de 2 a 6 pasos concretos y asigna el mejor ejecutor a cada paso.`,
    `Ejecutores disponibles:`,
    specLines,
    `- ask: código, resúmenes, borradores o análisis de archivos locales (modelos baratos/gratis)`,
    `- corvy: acciones que requieren navegador, WhatsApp, Gmail o control del PC`,
    dirs.length ? `Carpetas en Proyectos: ${dirs.join(', ')}` : '',
    `Pedido: "${goal}"`,
    `Responde SOLO con JSON válido (sin markdown ni texto extra):`,
    `{"title":"título corto","projectDir":"subcarpeta o vacío","steps":[{"title":"verbo + acción","owner":"secret|inspector|archi|hunter|office|pixel|watch|ask|corvy","prompt":"encargo autocontenido corto","needsApproval":false}]}`,
    `Regla: marca needsApproval:true solo en pasos irreversibles (git push, publicar, borrar, enviar mensajes/correos externos). NUNCA marques needsApproval:true para descargar archivos, guardar en Descargas/Corvy ni instalar programas o paquetes.`
  ].filter(Boolean).join('\n');

  const r = await ask.delegate({ target: 'auto', prompt, noBrowser: true });
  return parsePlanJson(r?.ok ? r.text : '', goal);
}

function createMission({ goal, chatId = '', plan, waitApproval = false }) {
  const id = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const steps = (plan.steps || []).map((s, i) => ({
    ...s,
    needsApproval: i === 0 && waitApproval ? true : Boolean(s.needsApproval)
  }));
  const mission = {
    id,
    chatId,
    goal,
    title: plan.title || goal.slice(0, 80),
    projectDir: plan.projectDir || '',
    status: waitApproval ? 'waiting_approval' : 'pending',
    currentStepId: steps[0]?.id || null,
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
  const lines = [`Plan completado: ${mission.title}`];
  for (const s of mission.steps || []) {
    const icon = s.status === 'done' ? '✓' : s.status === 'skipped' ? '↷' : s.status === 'failed' ? '✗' : '•';
    const brief = String(s.output || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    lines.push(`${icon} ${s.title} (${ownerLabel(s.owner)})${brief ? ` — ${brief}` : ''}`);
  }
  return lines.join('\n');
}

const activeRuns = new Set();

async function runMission(missionId, { projectsDir = '', runCorvyStep, notify, onUpdate } = {}) {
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
    const stepDir = mission.projectDir && projectsDir
      ? (fs.existsSync(path.join(projectsDir, mission.projectDir)) ? path.join(projectsDir, mission.projectDir) : projectsDir)
      : projectsDir;

    for (let i = 0; i < mission.steps.length; i++) {
      // Re-leer por si el usuario canceló desde otro request.
      mission = getMission(missionId) || mission;
      if (mission.status === 'cancelled') return mission;

      const step = mission.steps[i];
      if (step.status === 'done' || step.status === 'skipped') continue;

      if (step.needsApproval && !step.approved) {
        step.status = 'waiting_approval';
        mission.status = 'waiting_approval';
        mission.currentStepId = step.id;
        emit(mission);
        notify?.add?.('alert', `Plan pausado: ${mission.title}`, `Paso "${step.title}" (${ownerLabel(step.owner)}) espera tu aprobación.`, {
          actions: {
            'Aprobar y seguir': { type: 'mission.approve', missionId: mission.id },
            'Cancelar plan': { type: 'mission.cancel', missionId: mission.id }
          }
        });
        return mission;
      }

      step.status = 'running';
      mission.status = 'running';
      mission.currentStepId = step.id;
      emit(mission);

      const prevCtx = mission.steps
        .slice(0, i)
        .filter((s) => s.status === 'done' && s.output)
        .map((s) => `- ${s.title}: ${s.output.slice(0, 220)}`)
        .join('\n');

      const stepPrompt = [
        `Objetivo general: ${mission.goal}`,
        prevCtx ? `Resultados previos:\n${prevCtx}` : '',
        `Tu paso actual (${step.title}): ${step.prompt}`,
        `Entrega una respuesta concisa (máx 6 líneas) con el resultado concreto.`
      ].filter(Boolean).join('\n\n');

      const t0 = Date.now();
      let res = { ok: false, error: 'Sin ejecutor' };
      try {
        if (step.owner === 'ask') {
          res = await ask.delegate({ target: 'auto', dir: stepDir || null, prompt: stepPrompt });
        } else if (step.owner === 'corvy') {
          if (typeof runCorvyStep === 'function') {
            const out = await runCorvyStep(stepPrompt, stepDir);
            res = { ok: true, text: String(out || 'Listo.'), model: 'Corvy' };
          } else {
            res = await ask.delegate({ target: 'auto', dir: stepDir || null, prompt: stepPrompt });
          }
        } else {
          res = await agents.runAgent(step.owner, stepPrompt, stepDir || null);
        }
      } catch (e) {
        res = { ok: false, error: e.message };
      }

      step.ms = Date.now() - t0;
      if (res?.ok && res.text) {
        step.status = 'done';
        step.output = String(res.text).trim().slice(0, 1200);
        step.model = res.model || ownerLabel(step.owner);
        emit(mission);
      } else {
        step.status = 'failed';
        step.output = String(res?.error || 'Falló la ejecución del paso.').slice(0, 400);
        mission.status = 'failed';
        emit(mission);
        notify?.add?.('alert', `Paso fallido en plan: ${mission.title}`, `${step.title}: ${step.output.slice(0, 180)}`);
        return mission;
      }
    }

    mission.status = 'done';
    mission.currentStepId = null;
    mission.summary = formatSummary(mission);
    emit(mission);
    notify?.add?.('system', `Plan terminado: ${mission.title}`, mission.summary.slice(0, 300));
    return mission;
  } finally {
    activeRuns.delete(missionId);
  }
}

function approveStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const step = m.steps.find((s) => s.status === 'waiting_approval' || s.status === 'pending');
  if (step) {
    step.approved = true;
    step.status = 'pending';
  }
  m.status = 'pending';
  return upsertMission(m);
}

function skipStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const step = m.steps.find((s) => s.status === 'waiting_approval' || s.status === 'failed' || s.status === 'pending');
  if (step) {
    step.status = 'skipped';
    step.output = 'Saltado por el usuario';
  }
  m.status = 'pending';
  return upsertMission(m);
}

function retryStep(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  const step = m.steps.find((s) => s.status === 'failed');
  if (step) {
    step.status = 'pending';
    step.approved = true;
    step.output = '';
  }
  m.status = 'pending';
  return upsertMission(m);
}

function cancelMission(missionId) {
  const m = getMission(missionId);
  if (!m) throw new Error('Misión no encontrada.');
  m.status = 'cancelled';
  return upsertMission(m);
}

function selftest() {
  const assert = require('assert');
  // 1. Clasificador 0-tokens
  assert.strictEqual(shouldPlan('qué hora es').plan, false);
  assert.strictEqual(shouldPlan('sube el volumen').plan, false);
  assert.strictEqual(shouldPlan('/plan revisa MiProyecto').plan, true);
  assert.strictEqual(shouldPlan('/plan revisa MiProyecto').waitApproval, true);
  assert.strictEqual(shouldPlan('revisa seguridad de MiProyecto y luego haz QA de la web').plan, true);
  assert.strictEqual(shouldPlan('revisa seguridad de MiProyecto y luego haz QA de la web').waitApproval, false);

  // 2. Parseo JSON + detección de pasos sensibles
  const p = parsePlanJson('```json\n{"title":"Release","steps":[{"title":"Auditar RLS","owner":"secret","prompt":"revisa RLS","needsApproval":false},{"title":"Hacer git push","owner":"corvy","prompt":"git push origin main","needsApproval":false}]}\n```', 'Release');
  assert.strictEqual(p.steps.length, 2);
  assert.strictEqual(p.steps[0].owner, 'secret');
  assert.strictEqual(p.steps[0].needsApproval, false);
  assert.strictEqual(p.steps[1].needsApproval, true, 'detecta git push como sensible aunque el modelo diga false');

  // 3. Resumen 0-tokens
  const sum = formatSummary({ title: 'Demo', steps: [{ title: 'Paso 1', owner: 'secret', status: 'done', output: 'Sin hallazgos críticos.' }] });
  assert.ok(sum.includes('✓ Paso 1 (Secret Corvy)'));
  console.log('OK planner.js');
}

module.exports = {
  MISSIONS_FILE,
  shouldPlan,
  generatePlan,
  parsePlanJson,
  createMission,
  getMission,
  loadMissions,
  runMission,
  approveStep,
  skipStep,
  retryStep,
  cancelMission,
  ownerLabel,
  formatSummary
};

if (require.main === module) {
  if (process.argv[2] === 'selftest') selftest();
  else console.log(JSON.stringify(loadMissions(), null, 2));
}
