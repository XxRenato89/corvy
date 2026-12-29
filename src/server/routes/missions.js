/** Corvy — Rutas del panel. Misiones del planificador y estudio nocturno. */
const planner = require('../../ai/planner');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { brain, sendJson, readBody, runMissionBg } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    // Estudio nocturno (src/ai/study.js): cola de fuentes, reglas candidatas/validadas, aprobar, descartar y revertir lotes.
    if (req.method === 'GET' && pathname === '/api/study') {
      const study = require('../../ai/study');
      return sendJson(res, 200, { ok: true, status: study.status(), queue: study.loadQueue().slice(-50), rules: study.loadRules().filter((r) => r.estado !== 'descartada').slice(-100), report: study.morningReport() });
    }
    if (req.method === 'POST' && pathname === '/api/study') {
      const study = require('../../ai/study');
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add') return sendJson(res, 200, study.addSource(body.url, { tema: body.tema, prioridad: body.prioridad, nota: body.nota }));
      if (body.action === 'approve') return sendJson(res, 200, study.setState(String(body.id || 'all'), 'validada'));
      if (body.action === 'discard') return sendJson(res, 200, study.setState(String(body.id || 'all'), 'descartada', String(body.reason || '')));
      if (body.action === 'revert') return sendJson(res, 200, study.revertBatch(String(body.batch || '')));
      if (body.action === 'feedback') return sendJson(res, 200, { ok: true, summary: study.feedbackSummary() });
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }
    if (req.method === 'GET' && pathname === '/api/missions') {
      const id = urlObj.searchParams.get('id');
      if (id) {
        const m = planner.getMission(id);
        return sendJson(res, m ? 200 : 404, m ? { ok: true, mission: m } : { ok: false, message: 'Misión no encontrada.' });
      }
      return sendJson(res, 200, { ok: true, missions: planner.loadMissions().slice(0, 15) });
    }
    if (req.method === 'POST' && pathname === '/api/missions') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        let m = null;
        if (body.action === 'approve') { m = planner.approveStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'pause') { m = planner.pauseMission(body.id, body.reason); }
        else if (body.action === 'resume') { m = planner.resumeMission(body.id); runMissionBg(m.id); }
        else if (body.action === 'skip') { m = planner.skipStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'retry') { m = planner.retryStep(body.id); runMissionBg(m.id); }
        else if (body.action === 'cancel') { m = planner.cancelMission(body.id); }
        else if (body.action === 'rate') {
          const r = planner.rateMission(body.id, body.rating, body.note);
          m = r.mission;
          // El turno del chat ya lleva missionId: la calificación también queda en feedback.jsonl.
          const chat = m.chatId ? brain.getChat(m.chatId) : null;
          const turn = chat?.turns.slice().reverse().find((t) => t.missionId === m.id);
          if (turn) brain.rateTurn(m.chatId, turn.seq, body.rating === 'up' || body.rating === 'down' ? body.rating : null, body.note || '');
          return sendJson(res, 200, { ok: true, mission: m, template: Boolean(r.template) });
        }
        else return sendJson(res, 400, { ok: false, message: 'Acción de misión desconocida.' });
        return sendJson(res, 200, { ok: true, mission: m });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    return NEXT;
  };
};
