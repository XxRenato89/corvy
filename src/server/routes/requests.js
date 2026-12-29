/** Corvy — Rutas del panel. Línea de tiempo de cada pedido y deshacer o rehacer sus cambios. */
const path = require('path');
const requests = require('../../ai/request-log');
const checkpoint = require('../../ai/checkpoint');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { sendJson, readBody, chatJobs, serializeJob } = ctx;

  /** Pasos, consumo y archivos de un pedido; mientras corre, también lo que hace en este momento. */
  function detail(id) {
    const log = requests.read(id);
    if (!log) return null;
    const job = chatJobs.get(id);
    const live = job && (job.status === 'running' || job.status === 'queued') ? serializeJob(job) : null;
    const change = checkpoint.view(id);
    return {
      ...log,
      now: live ? { step: live.step, detail: live.stepDetail || '', status: live.status } : null,
      changes: change.files.map((f) => ({ ...f, name: path.basename(f.path) })),
      undone: change.undone,
      partial: change.partial
    };
  }

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/requests') {
      return sendJson(res, 200, { ok: true, items: requests.list({ limit: Math.min(50, Number(urlObj.searchParams.get('limit')) || 20) }) });
    }
    if (req.method === 'GET' && pathname === '/api/requests/item') {
      const id = urlObj.searchParams.get('id') || '';
      const item = requests.validId(id) ? detail(id) : null;
      return item ? sendJson(res, 200, { ok: true, item }) : sendJson(res, 404, { ok: false, message: 'Ese pedido ya no tiene registro (se guardan 14 días).' });
    }
    if (req.method === 'POST' && pathname === '/api/requests') {
      const body = JSON.parse(await readBody(req) || '{}');
      const id = String(body.id || '');
      if (!requests.validId(id) || !['undo', 'redo'].includes(body.action)) return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
      if (['running', 'queued'].includes(chatJobs.get(id)?.status)) return sendJson(res, 409, { ok: false, message: 'Ese pedido sigue en curso: deténlo primero.' });
      const r = await checkpoint.applyAsync(id, body.action, { force: body.force === true });
      if (!r) return sendJson(res, 500, { ok: false, message: 'No pude restaurar los archivos.' });
      if (r.done.length) requests.add(id, { type: body.action, text: `${body.action === 'undo' ? 'Deshecho' : 'Rehecho'}: ${r.done.length} archivo(s)` });
      return sendJson(res, r.ok || r.conflicts.length ? 200 : 409, { ...r, ok: r.ok || r.conflicts.length > 0, item: detail(id) });
    }

    return NEXT;
  };
};
