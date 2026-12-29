/** Corvy — Paso del chat. Botones de los avisos del celular («Listo», «En 1 hora»). */
const tasks = require('../../../agenda/tasks');
const waAuto = require('../../../browser/wa-auto');
const planner = require('../../../ai/planner');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const {
    config, PROYECTOS_DIR, routeRequest, notify, executeWithEngine, enqueueTask, buildChatPrompt,
    cleanPlainText, browserBridge, runMissionBg
  } = ctx;

  return async function step(turn) {
    const { text, chatId, localReply, plain } = turn;

    // Botón de un aviso del celular ("Listo", "En 1 hora"): se resuelve sin IA con las acciones del aviso más reciente que lo tenga.
    const noticeAction = plain && chatId === 'c-avisos'
      ? notify.list(30).find((n) => n.actions?.[text] && Date.now() - Date.parse(n.t) < 2 * 86400000)?.actions[text]
      : null;
    if (noticeAction) {
      let note = 'Ese aviso ya no tiene esa opción.';
      if (noticeAction.type === 'wa.resolve' && noticeAction.chat) {
        waAuto.markResolved(noticeAction.chat);
        note = `Listo, marqué "${noticeAction.chat}" como resuelto.`;
      } else if (noticeAction.type === 'wa.pause' && noticeAction.chat) {
        const p = waAuto.pauseChat(noticeAction.chat, noticeAction.min || 15);
        note = p ? `Pausé el auto-responder en "${p.chat}" por ${p.minutes} min.` : `No encontré "${noticeAction.chat}" en los chats vigilados.`;
      } else if (noticeAction.type === 'wa.force_reply' && noticeAction.chat) {
        const r = await waAuto.forceReply(noticeAction.chat, { browserBridge, notify, projectsDir: PROYECTOS_DIR, ownerName: config.ownerName || 'Usuario' });
        note = r.message;
      } else if (noticeAction.type === 'mission.approve' && noticeAction.missionId) {
        const m = planner.approveStep(noticeAction.missionId);
        runMissionBg(m.id);
        note = `Aprobado. Continuando el plan "${m.title}"…`;
      } else if (noticeAction.type === 'mission.cancel' && noticeAction.missionId) {
        const m = planner.cancelMission(noticeAction.missionId);
        note = `Plan "${m.title}" cancelado.`;
      } else if (noticeAction.type === 'chat.continue') {
        const targetChat = noticeAction.chatId || chatId;
        const engine = routeRequest('Continua', { task: 'chat' }).model;
        enqueueTask({
          title: 'Continuar tarea',
          chatId: targetChat,
          engine,
          runFn: () => executeWithEngine(engine, buildChatPrompt('Continua exactamente donde quedaste.'), PROYECTOS_DIR, { chatId: targetChat, warm: true, task: 'chat' }),
          onDone: (reply) => notify.add('system', 'Tarea continuada', cleanPlainText(reply).slice(0, 300))
        });
        note = 'Reanudando la tarea en segundo plano…';
      } else {
        // Solo pendientes abiertos: tras "En 1 hora" el original queda cerrado y el nuevo trae su propio aviso.
        const it = tasks.open().find((x) => x.id === noticeAction.id);
        if (noticeAction.type === 'task.done') note = it && tasks.complete(it.id) ? `Listo, marqué "${it.text}" como hecho.` : 'Ese pendiente ya estaba cerrado o lo pospusiste.';
        if (noticeAction.type === 'task.snooze' && it) {
          tasks.complete(it.id);
          const again = tasks.add(it.text, Date.now() + (noticeAction.min || 60) * 60000);
          note = `Te lo vuelvo a recordar ${tasks.fmtDue(again.due)}: ${it.text}.`;
        }
      }
      return localReply(note, 'Avisos', 'chat', `aviso:${noticeAction.type}`);
    }

    return NEXT;
  };
};
