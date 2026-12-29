/** Corvy — Paso del chat. Navegador, respuestas instantáneas, órdenes rápidas del PC y búsqueda de archivos. */
const { matchWebIntent } = require('../../../browser/web-intents');
const fastPath = require('../../../ai/fast-path');
const devices = require('../../../pc/devices');
const actions = require('../../actions');
const planner = require('../../../ai/planner');
const { pushChatDone } = require('../../panel/chat-push');
const { isLocalDesktop } = require('../../panel/auth');
const { isAllowedPath } = require('../../panel/files');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const {
    config, agy, router, FILE_ROOTS, quickSnapshot, gpu, doPowerAction, enqueueTask, brain, sendJson,
    allowedRoots, BLOCKED_FILES, queuePhoneAction, runWebIntent, chatJobs, signal
  } = ctx;

  return async function step(turn) {
    const { req, res, attachments, text, targetNode, promptText, chat, chatId, jobId, here } = turn;

    // Navegador: abrir sitios, pantalla completa y elegir videos, sin IA y verificado en la página.
    const webIntent = here ? matchWebIntent(text) : null;
    if (webIntent) {
      const t0 = Date.now();
      let note;
      try { note = await runWebIntent(webIntent); } catch (e) { note = `No pude hacerlo en el navegador: ${e.message}`; }
      if (note) {
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Navegador', task: 'pc', actions: [`web:${webIntent.type}`] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Navegador', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [`web:${webIntent.type}`], partial: '', step: '', ms: Date.now() - t0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Navegador', task: 'pc' });
      }
    }
    let instant = null;
    let instantEngine = 'PC';
    if (here) {
      if (router.isGpuQuestion(text)) instant = gpu.describe(await gpu.once());
      else if (router.isQuotaQuestion(text)) {
        instantEngine = 'Cuota';
        const q = await agy.fetchQuota().catch(() => null);
        const lines = (q?.groups || []).map((g) => {
          const bs = (g.buckets || []).map((b) => `${b.label}: ${b.pct}%${b.resetIn ? ` (${b.resetIn})` : ''}`).join(' · ');
          return `• ${g.name}: ${bs}`;
        });
        instant = lines.length ? `Estado actual de cuota:\n${lines.join('\n')}` : 'No pude consultar la cuota en este momento.';
      } else if (router.isBatteryQuestion(text)) {
        instantEngine = 'Dispositivos';
        const snap = devices.snapshot();
        const parts = [];
        if (snap.phone) parts.push(`• Celular: ${snap.phone.pct}%${snap.phone.charging ? ' (cargando)' : ''}`);
        if (snap.headset) parts.push(`• Audífonos: ${snap.headset.pct}%`);
        instant = parts.length ? parts.join('\n') : 'No hay lecturas recientes de batería.';
      } else if (router.isMissionQuestion(text)) {
        instantEngine = 'Planificador';
        const ms = planner.loadMissions().slice(0, 3);
        instant = ms.length
          ? ms.map((m) => `• ${m.title}: ${m.status} (${(m.steps || []).filter((s) => s.status === 'done' || s.status === 'skipped').length}/${(m.steps || []).length})`).join('\n')
          : 'No hay planes registrados.';
      } else {
        instant = router.instantAnswer(text, await quickSnapshot());
      }
    }
    if (instant) {
      const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: instant, engine: instantEngine, task: 'pc' });
      chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: instantEngine, task: 'pc', reason: '0 tokens', text: promptText, message: instant, actions: [], partial: '', step: '', ms: 0, createdAt: Date.now() });
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: instantEngine, task: 'pc' });
    }
    if (here) {
      const fp = await fastPath.tryFastPath(text, { useLocalFallback: true, chatId }).catch(() => null);
      // Levantar un servidor o correr pruebas tarda: queda como tarea en curso, con su botón de detener.
      if (fp?.slow) {
        const job = { id: jobId, chatId, chatTitle: chat.title, status: 'queued', engine: 'Fast-Path', task: 'pc', reason: '0 tokens', text: promptText, message: '', actions: [fp.action], partial: '', step: fp.message, createdAt: Date.now() };
        chatJobs.set(jobId, job);
        job.taskId = enqueueTask({
          title: fp.message, engine: 'Fast-Path', chatId,
          onCancel: () => { job.status = 'cancelled'; job.step = ''; job.message = 'Cancelado de la cola.'; },
          runFn: async () => {
            job.status = 'running';
            job.startedAt = Date.now();
            job.ctl = {};
            signal(job);
            return fp.slow(job.ctl).catch((e) => ({ ok: false, message: `No pude hacerlo: ${e.message}` }));
          },
          onDone: (r) => {
            if (!brain.getChat(chatId)) { job.status = 'cancelled'; job.step = ''; return; }
            const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: r.message, engine: 'Fast-Path', task: 'pc', actions: [fp.action] });
            Object.assign(job, { chatTitle: updated.title, message: r.message, ms: Date.now() - job.startedAt, step: '', status: 'done' });
            if (!job.stopped) pushChatDone(chatId, updated.title, r.message, { fromPc: isLocalDesktop(req), ms: job.ms });
          }
        });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: chat.title, engine: 'Fast-Path', task: 'pc' });
      }
      if (fp) {
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: fp.message, engine: 'Fast-Path', task: 'pc', actions: [fp.action] });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Fast-Path', task: 'pc', reason: '0 tokens (<1s)', text: promptText, message: fp.message, actions: [fp.action], partial: '', step: '', ms: fp.ms, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Fast-Path', task: 'pc', ms: fp.ms });
      }
    }
    const quickAct = here ? actions.matchQuickAction(text) : null;
    if (quickAct) {
      const t0 = Date.now();
      let note;
      try {
        const r = await actions.runAction(quickAct.action, quickAct.params, { doPowerAction, queuePhoneAction, config });
        note = r.message || (r.ok ? 'Listo.' : r.error || 'No se pudo ejecutar.');
      } catch (e) { note = `No pude ejecutar ${quickAct.action}: ${e.message}`; }
      const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'Acción rápida', task: 'pc', actions: [quickAct.action] });
      chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Acción rápida', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [quickAct.action], partial: '', step: '', ms: Date.now() - t0, createdAt: Date.now() });
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Acción rápida', task: 'pc' });
    }
    // "Pásame el documento X": se resuelve buscando en disco, sin gastar tokens.
    if (here && router.isPlainFileRequest(text)) {
      const hits = router.findFiles(text, FILE_ROOTS()).filter((h) => isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
      if (hits.length) {
        const best = hits.length === 1 || hits[0].score > hits[1].score ? [hits[0]] : hits.slice(0, 6);
        const message = `${best.length === 1 ? 'Aquí está.' : `Encontré ${best.length}:`}\n${best.map((h) => `[ARCHIVO: ${h.path}]`).join('\n')}`;
        const files = best.map((h) => h.path);
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: message, engine: 'búsqueda local', task: 'files', actions: ['findFiles'], files });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'búsqueda local', task: 'files', reason: '0 tokens', text: promptText, message, actions: ['findFiles'], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'búsqueda local', task: 'files' });
      }
    }
    // "Resúmeme el documento X" sin adjuntar: se ubica en disco y se adjunta solo (1 turno en vez de 5-6 pasos de búsqueda).
    if (!attachments.length && !targetNode && router.classify(promptText) === 'summary') {
      const docHits = router.findFiles(promptText, FILE_ROOTS())
        .filter((h) => /[.](pdf|docx?|pptx?|xlsx?|csv|txt|md)$/i.test(h.path) && isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
      if (docHits.length === 1 || (docHits.length > 1 && docHits[0].score > docHits[1].score)) attachments.push(docHits[0].path);
    }

    return NEXT;
  };
};
