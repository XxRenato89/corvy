/** Corvy — Planificador. Lo que deja una misión: lecciones, plantillas reutilizables y calificación. */
const { buildReport } = require('./report');
const { appendJsonlFile, dataPath, readJson, writeJson, getMission, upsertMission } = require('./store');
const { ownerLabel } = require('./steps');
const { normGap } = require('./detect');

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
  try { similar = require('../brain').similarRequest; } catch { return null; }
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

module.exports = { findTemplate, recordLesson, rateMission, saveTemplateFrom };
