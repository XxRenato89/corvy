/** Corvy — Planificador. Botones de una misión: pausar, reanudar, aprobar, saltar, reintentar y cancelar. */
const { getMission, upsertMission, activeRuns } = require('./store');
const { ensureBudget } = require('./recover');
const { DEFAULT_MAX_TOKENS, HARD_MAX_ROUNDS } = require('./limits');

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

module.exports = { resumeMission, pauseMission, approveStep, skipStep, retryStep, cancelMission };
