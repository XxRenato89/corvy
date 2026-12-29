/** Corvy — Planificador. Límites de una misión. Se cambian en data/config.json -> "planner": { maxSteps, stepTimeoutMs, coldTimeoutMs, maxRounds, maxTokens, review }. */
const path = require('path');
const { readJson, ROOT } = require('./store');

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

module.exports = {
  DEFAULT_MAX_STEP_ATTEMPTS, MAX_TOTAL_STEPS, DEFAULT_MAX_RECOVERY_CALLS, DEFAULT_MAX_TOKENS,
  DEFAULT_STEP_TIMEOUT_MS, DEFAULT_RETRY_DELAY_MS, COLD_AGENT_TIMEOUT_MS, HARD_MAX_ROUNDS, clampInt,
  DEFAULT_MAX_ROUNDS, plannerConfig
};
