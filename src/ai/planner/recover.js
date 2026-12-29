/** Corvy — Planificador. Cuando un paso se traba: diagnóstico, división del paso y revisión final del objetivo. */
const { DEFAULT_MAX_RECOVERY_CALLS, DEFAULT_MAX_STEP_ATTEMPTS, MAX_TOTAL_STEPS } = require('./limits');
const { SENSITIVE_STEP_RE } = require('./detect');
const { quickLlm, cleanTitle } = require('./titles');
const { defaultChecksFor, runVerify } = require('./verify');
const { buildReport, addUsage } = require('./report');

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
  const ask = require('../ask');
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

module.exports = { reviewGoal, ensureBudget, diagnoseStuckStep, splitBlockedStep };
