/** Corvy — Rutas del panel. Conversaciones y trabajos de chat en curso. */
const learn = require('../../ai/learn');
const planner = require('../../ai/planner');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    agy, queue, taskQueue, activeTasks, brain, sendJson, readBody, chatJobs, pruneJobs, serializeJob,
    cancelChatQueuedJobs
  } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/chats') {
      const counts = new Map();
      for (const j of chatJobs.values()) {
        if (j.status !== 'running' && j.status !== 'queued') continue;
        const c = counts.get(j.chatId) || { running: 0, queued: 0 };
        c[j.status]++;
        counts.set(j.chatId, c);
      }
      const chats = brain.listChats().map((c) => ({ ...c, ...(counts.get(c.id) || { running: 0, queued: 0 }) }));
      return sendJson(res, 200, { ok: true, chats, running: activeTasks.size, queued: taskQueue.length });
    }
    if (req.method === 'GET' && pathname === '/api/chat/thread') {
      const id = urlObj.searchParams.get('id') || '';
      const chat = brain.getChat(id);
      if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
      // Respaldo para turnos antiguos del Planificador guardados antes de persistir missionId.
      const needsMission = (chat.turns || []).some((t) => !t.missionId && (t.task === 'plan' || (t.actions || []).includes('planner')));
      if (needsMission) {
        const chatMissions = planner.loadMissions().filter((m) => m.chatId === id);
        for (const t of chat.turns || []) {
          if (t.missionId || !(t.task === 'plan' || (t.actions || []).includes('planner'))) continue;
          const hit = chatMissions.find((m) => (m.title && (t.a || '').includes(m.title)) || (m.goal && t.q === m.goal));
          if (hit) t.missionId = hit.id;
        }
      }
      const jobs = [...chatJobs.values()]
        .filter((j) => j.chatId === id && (j.status === 'queued' || j.status === 'running'))
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(serializeJob);
      return sendJson(res, 200, { ok: true, chat, jobs });
    }
    if (req.method === 'POST' && pathname === '/api/chat/thread') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'create') {
        const chat = brain.createChat(body.title);
        return sendJson(res, 200, { ok: true, chat });
      }
      if (body.action === 'rename') {
        const chat = brain.renameChat(body.id, body.title);
        if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
        return sendJson(res, 200, { ok: true, chat });
      }
      if (body.action === 'delete') {
        cancelChatQueuedJobs(body.id);
        agy.dropChatSessions(body.id);
        brain.deleteChat(body.id);
        return sendJson(res, 200, { ok: true, chats: brain.listChats() });
      }
      if (body.action === 'rate') {
        const r = brain.rateTurn(body.id, Number(body.seq), body.rating, body.note);
        if (!r) return sendJson(res, 404, { ok: false, message: 'Respuesta no encontrada.' });
        // Solo una nota escrita por el usuario se vuelve corrección; el pulgar solo queda registrado.
        const saved = r.rating === 'down' && r.note ? learn.saveFeedback({ mistake: `Respuesta a "${r.q.slice(0, 160)}"`, correction: r.note }) : null;
        return sendJson(res, 200, { ok: true, rating: r.rating, message: saved ? saved.message : 'Gracias, quedó registrado.' });
      }
      if (body.action === 'clear') {
        cancelChatQueuedJobs(body.id);
        agy.dropChatSessions(body.id);
        const chat = brain.clearChat(body.id);
        if (!chat) return sendJson(res, 404, { ok: false, message: 'Conversación no encontrada.' });
        return sendJson(res, 200, { ok: true, chat });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción de hilo desconocida.' });
    }
    if (req.method === 'GET' && pathname === '/api/chat/job') {
      const id = urlObj.searchParams.get('id') || '';
      const job = chatJobs.get(id);
      if (!job) return sendJson(res, 404, { ok: false, message: 'Tarea no encontrada.' });
      // Mientras corre, el parcial ya limpio: el panel lo pinta en streaming.
      return sendJson(res, 200, { ok: true, ...serializeJob(job) });
    }
    if (req.method === 'POST' && pathname === '/api/chat/warm') {
      agy.touch();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && pathname === '/api/chat/jobs') {
      pruneJobs();
      const ids = new Set((urlObj.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean));
      const list = [...chatJobs.values()]
        .filter((j) => j.status === 'queued' || j.status === 'running' || ids.has(j.id))
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(serializeJob);
      return sendJson(res, 200, { ok: true, jobs: list, running: activeTasks.size, queued: taskQueue.length });
    }
    if (req.method === 'POST' && pathname === '/api/chat/job/cancel') {
      const body = JSON.parse(await readBody(req) || '{}');
      const job = chatJobs.get(String(body.id || ''));
      if (!job || job.status !== 'queued' || !queue?.cancel(job.taskId)) {
        return sendJson(res, 409, { ok: false, message: 'Solo se pueden cancelar tareas que siguen en cola.' });
      }
      return sendJson(res, 200, { ok: true, job: serializeJob(job) });
    }

    return NEXT;
  };
};
