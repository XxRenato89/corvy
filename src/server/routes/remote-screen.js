/** Corvy — Rutas del panel. Control táctil desde el teléfono: monitores, imagen en vivo, gestos y acciones rápidas. */
const remote = require('../../pc/remote-control');
const { NEXT } = require('./next');

const MAX_ACTIONS = 16;

/** Acciones rápidas propias: una etiqueta corta y la orden tal como se escribiría en el chat. */
function cleanActions(list) {
  return (Array.isArray(list) ? list : [])
    .map((a) => ({ label: String(a?.label || '').trim().slice(0, 24), text: String(a?.text || '').trim().slice(0, 300) }))
    .filter((a) => a.label && a.text).slice(0, MAX_ACTIONS);
}

module.exports = (ctx) => {
  const { config, saveConfig, sendJson, readBody } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (!pathname.startsWith('/api/remote/')) return NEXT;
    try {
      if (req.method === 'GET' && pathname === '/api/remote/screens') {
        const screens = await remote.screens({ fresh: true });
        return sendJson(res, 200, { ok: true, screens, actions: cleanActions(config.phoneActions) });
      }
      if (req.method === 'GET' && pathname === '/api/remote/frame') {
        const q = urlObj.searchParams;
        const f = await remote.frame({ monitor: q.get('monitor') ?? 0, width: q.get('w') ?? 1280, quality: q.get('q') ?? 55, since: q.get('since') || '', waitMs: q.get('wait') ?? 0 });
        if (f.same) { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': f.jpeg.length, 'Cache-Control': 'no-store', 'X-Frame': f.hash });
        return res.end(f.jpeg);
      }
      if (req.method === 'POST' && pathname === '/api/remote/input') {
        const body = JSON.parse(await readBody(req) || '{}');
        await remote.input(body.events || body);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && pathname === '/api/remote/actions') {
        const body = JSON.parse(await readBody(req) || '{}');
        config.phoneActions = cleanActions(body.actions);
        saveConfig(config);
        return sendJson(res, 200, { ok: true, actions: config.phoneActions });
      }
    } catch (e) {
      return sendJson(res, 400, { ok: false, message: e.message });
    }
    return NEXT;
  };
};
module.exports.cleanActions = cleanActions;
