/** Corvy — Rutas del panel. Dispositivos vinculados: códigos, sesiones y rotación del token. */
const crypto = require('crypto');
const authGuard = require('../auth-guard');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, saveConfig, sendJson, readBody, getTunnelUrl, syncClients, browserBridge } = ctx;

  return async function handle(req, res, { pathname, localDesk }) {
    // Vinculación y dispositivos: código de un solo uso para el QR, lista de sesiones, revocar y rotar el token.
    if (req.method === 'POST' && pathname === '/api/pair/code') {
      const body = JSON.parse(await readBody(req) || '{}');
      const pc = authGuard.createPairCode({ label: body.label || 'Dispositivo' });
      const base = typeof getTunnelUrl === 'function' && body.via === 'tunnel' ? getTunnelUrl() : '';
      return sendJson(res, 200, { ok: true, ...pc, link: base ? `${base}/?pair=${pc.code}` : `/?pair=${pc.code}` });
    }
    if (req.method === 'GET' && pathname === '/api/sessions') {
      return sendJson(res, 200, { ok: true, sessions: authGuard.listSessions(), strictAuth: config.strictAuth === true });
    }
    if (req.method === 'POST' && pathname === '/api/sessions') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'revoke' && body.id) return sendJson(res, 200, { ok: authGuard.revokeSession(String(body.id)) });
      if (body.action === 'revoke_all') return sendJson(res, 200, { ok: true, revoked: authGuard.revokeAll(), message: 'Cerré todas las sesiones de dispositivos vinculados.' });
      if (body.action === 'rotate') {
        if (!localDesk) return sendJson(res, 403, { ok: false, message: 'Rota el token desde el PC, no de forma remota.' });
        config.panelToken = crypto.randomBytes(24).toString('hex');
        saveConfig(config);
        authGuard.revokeAll();
        // La extensión de este PC lee el token de un archivo local: se reescribe y se recarga sola.
        syncClients?.();
        const extension = !!browserBridge?.status().connected;
        if (extension) browserBridge.exec('reload_ext', {}, 5000).catch(() => {});
        return sendJson(res, 200, { ok: true, message: `Token del panel rotado y sesiones cerradas. Vuelve a vincular el teléfono y los otros PC.${extension ? '' : ' Recarga también la extensión del navegador.'}` });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }

    return NEXT;
  };
};
