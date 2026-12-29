/** Corvy — Paso del chat. Confirmaciones pendientes, atajos con receta, enseñanzas y «continúa». */
const recipes = require('../../../ai/recipes');
const fastPath = require('../../../ai/fast-path');
const planner = require('../../../ai/planner');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const { brain, runMissionBg } = ctx;

  return async function step(turn) {
    const { shortcut, text, promptText, chat, chatId, localReply, plain, here } = turn;

    // "Sí" / "no" a una confirmación pendiente de este chat ("cierra todo"): va antes que "dale = continúa".
    if (here) {
      const conf = await fastPath.resolvePendingConfirm(chatId, text).catch(() => null);
      if (conf) return localReply(conf.message, 'Fast-Path', 'pc', conf.action);
    }
    // Atajo con receta: repite los comandos de la última vez, sin IA. Si algo falla, sigue al modelo como siempre.
    if (here && shortcut?.run?.length) {
      const out = await recipes.run(shortcut.run).catch(() => null);
      if (out !== null) return localReply(out || 'Listo.', 'Atajo', 'chat', `atajo:${shortcut.trigger}`);
    }
    // Enseñanzas ("recuerda que…", "cuando diga X haz Y", "qué sabes de mí"): memoria y atajos sin IA.
    const teach = plain ? brain.matchTeach(text) : null;
    if (teach) return localReply(brain.applyTeach(teach), 'Memoria', 'chat', `brain:${teach.type}`);
    // "Continúa", "sigue", "dale", "ya, y ahora X": retoma la misión pendiente de este chat sin botones ni modelo.
    const cont = plain ? planner.matchContinuation(text) : null;
    if (cont) {
      const pendingMission = planner.findResumableMission(chatId);
      if (pendingMission) {
        let m = pendingMission.status === 'waiting_approval' ? planner.approveStep(pendingMission.id) : planner.resumeMission(pendingMission.id);
        if (cont.extra) {
          const fresh = planner.getMission(m.id);
          planner.appendSteps(fresh, [cont.extra]);
          fresh.status = 'pending';
          m = planner.upsertMission(fresh);
        }
        runMissionBg(m.id, { q: promptText });
        return localReply(`Retomo el plan "${m.title}"${cont.extra ? ` y agrego: ${cont.extra}` : ''}. Te dejo el informe aquí al terminar.`, 'Planificador', 'plan', 'mission:resume');
      }
      const lastTurn = chat.turns[chat.turns.length - 1];
      const lastA = String(lastTurn?.a || '');
      const capped = /Lo detuve a los 10 minutos|escribe "contin[uú]a"/i.test(lastA) || planner.isIncompleteTail(lastA);
      const askedQuestion = /\[PREGUNTA\]|\?\s*$/.test(lastA.trim());
      if (!cont.extra && !capped && !askedQuestion && (!lastTurn || Date.now() - Date.parse(lastTurn.t || 0) > 6 * 3600 * 1000 || /^(?:Fast-Path|Acción rápida|Memoria|Avisos|búsqueda local)$/.test(lastTurn.engine || ''))) {
        return localReply('No hay nada pendiente en este chat.', 'Planificador', 'chat', 'continue:none');
      }
      // Turno cortado por el tope o a medias: sigue por el flujo normal con el contexto de lo que quedó.
    }

    turn.cont = cont; // lo usa el paso del plan
    return NEXT;
  };
};
