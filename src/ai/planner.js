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
 *
 *   planner/store.js     misiones guardadas en data/missions.json: leer, guardar, reanudar y cuáles están corriendo.
 *   planner/limits.js    límites de una misión. Se cambian en data/config.json -> "planner": { maxSteps, stepTimeoutMs, coldTimeoutMs, maxRounds, maxTokens, review }.
 *   planner/detect.js    señales sin IA: cuándo conviene un plan y cómo leer lo que respondió un paso (a medias, con error, en bucle).
 *   planner/steps.js     pasos de una misión: a quién le toca cada uno, cómo se arman y cómo se dividen o agregan.
 *   planner/titles.js    títulos cortos: al instante sin IA, o con el modelo rápido.
 *   planner/projects.js  proyectos del PC: cuáles hay, cuál nombró el usuario y en qué carpeta trabajar.
 *   planner/create.js    armar el plan con el modelo rápido y crear la misión.
 *   planner/report.js    informe de una misión: consumo, archivos, tiempos y resumen para el usuario.
 *   planner/verify.js    comprobar un paso sin IA: comandos de build o pruebas, direcciones y archivos.
 *   planner/recover.js   cuando un paso se traba: diagnóstico, división del paso y revisión final del objetivo.
 *   planner/lessons.js   lo que deja una misión: lecciones, plantillas reutilizables y calificación.
 *   planner/run.js       correr una misión: turnos por paso, reintentos, comprobación, puntos de guardado en git e informe.
 *   planner/control.js   botones de una misión: pausar, reanudar, aprobar, saltar, reintentar y cancelar.
 */
const store = require('./planner/store');
const titles = require('./planner/titles');
const steps = require('./planner/steps');
const create = require('./planner/create');
const run = require('./planner/run');
const control = require('./planner/control');
const report = require('./planner/report');
const detect = require('./planner/detect');
const recover = require('./planner/recover');
const lessons = require('./planner/lessons');
const projects = require('./planner/projects');
const verify = require('./planner/verify');

module.exports = {
  get MISSIONS_FILE() { return store.getFile(); },
  titleFromGoal: titles.titleFromGoal, generateTitle: titles.generateTitle,
  shouldPlan: steps.shouldPlan, parsePlanJson: steps.parsePlanJson, ownerLabel: steps.ownerLabel,
  extractExplicitSteps: steps.extractExplicitSteps, splitClausesToSteps: steps.splitClausesToSteps, pickFallbackOwner: steps.pickFallbackOwner,
  appendSteps: steps.appendSteps, normalizeVerify: steps.normalizeVerify,
  generatePlan: create.generatePlan, createMission: create.createMission,
  getMission: store.getMission, upsertMission: store.upsertMission, loadMissions: store.loadMissions,
  matchContinuation: store.matchContinuation, findResumableMission: store.findResumableMission,
  runMission: run.runMission,
  pauseMission: control.pauseMission, resumeMission: control.resumeMission, approveStep: control.approveStep,
  skipStep: control.skipStep, retryStep: control.retryStep, cancelMission: control.cancelMission,
  formatSummary: report.formatSummary, buildReport: report.buildReport, templateReport: report.templateReport,
  summarizeReport: report.summarizeReport,
  isIncompleteTail: detect.isIncompleteTail, isAskingPermissionOrDeferred: detect.isAskingPermissionOrDeferred, isTransientError: detect.isTransientError,
  isNoProgressOutput: detect.isNoProgressOutput, isTalk: detect.isTalk,
  reviewGoal: recover.reviewGoal,
  recordLesson: lessons.recordLesson, rateMission: lessons.rateMission, saveTemplateFrom: lessons.saveTemplateFrom,
  findTemplate: lessons.findTemplate,
  listProjects: projects.listProjects, projectsMentioned: projects.projectsMentioned, resolveProjectDir: projects.resolveProjectDir,
  projectHints: projects.projectHints,
  runVerify: verify.runVerify,
  _setFile: store.setFile
};

if (require.main === module) {
  if (process.argv[2] === 'selftest') require('./planner/selftest').selftest().catch((e) => { console.error(e); process.exit(1); });
  else console.log(JSON.stringify(store.loadMissions(), null, 2));
}
