/** Corvy — Rutas del panel. Pendientes, agenda, calendario y correo. */
const tasks = require('../../agenda/tasks');
const agenda = require('../../agenda/agenda');
const calendar = require('../../agenda/calendar');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, toolbox, sendJson, readBody } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/gmail') {
      // ?limit=0 solo cuenta los no leídos (la tarjeta "Hoy" no necesita los detalles de cada correo).
      const lim = urlObj.searchParams.has('limit') ? Math.max(0, Math.min(8, Number(urlObj.searchParams.get('limit')) || 0)) : 8;
      const g = await toolbox.getGmailSummary(lim);
      return sendJson(res, 200, { ok: true, count: g.count || 0, items: g.items || [], error: g.error || null });
    }
    // ---- Pendientes y recordatorios ----
    if (req.method === 'GET' && pathname === '/api/tasks') {
      return sendJson(res, 200, { ok: true, tasks: tasks.open().map((t) => ({ ...t, when: t.due ? tasks.fmtDue(t.due) : '' })) });
    }
    if (req.method === 'POST' && pathname === '/api/tasks') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'add') {
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, message: 'Escribe el pendiente.' });
        // "recuérdame…" escrito en la caja de pendientes también vale.
        const intent = tasks.matchIntent(text);
        const message = intent ? tasks.apply(intent) : tasks.apply({ type: 'add', text: text.charAt(0).toUpperCase() + text.slice(1) });
        return sendJson(res, 200, { ok: true, message });
      }
      if (body.action === 'done') { tasks.complete(String(body.id)); return sendJson(res, 200, { ok: true, message: 'Hecho.' }); }
      if (body.action === 'delete') { tasks.remove(String(body.id)); return sendJson(res, 200, { ok: true, message: 'Borrado.' }); }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }
    // ---- Agenda unificada (Google Calendar + Tareas) ----
    if (req.method === 'GET' && pathname === '/api/agenda') {
      const days = Number(urlObj.searchParams.get('days')) || 14;
      const resAgenda = await agenda.getUnifiedAgenda({ days, config });
      return sendJson(res, 200, resAgenda);
    }
    if (req.method === 'POST' && pathname === '/api/calendar/add') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await calendar.createEvent(body);
      if (!r.ok) return sendJson(res, 400, { ok: false, message: r.error });
      return sendJson(res, 200, { ok: true, event: r.event });
    }

    return NEXT;
  };
};
