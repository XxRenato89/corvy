/** Corvy — Rutas del panel. WhatsApp: respuestas automáticas y conexión directa. */
const path = require('path');
const waAuto = require('../../browser/wa-auto');
const waDirect = require('../../browser/wa-direct');
const { isAllowedPath } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, PROYECTOS_DIR, notify, sendJson, readBody, browserBridge, allowedRoots, BLOCKED_FILES } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'GET' && pathname === '/api/wa-auto') {
      return sendJson(res, 200, { ok: true, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
    }
    if (req.method === 'POST' && pathname === '/api/wa-auto') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'toggle_enabled') waAuto.toggleEnabled(body.enabled);
        else if (body.action === 'set_chat_mode') waAuto.setChatMode(body.chat, body.mode);
        else if (body.action === 'resolve_chat') waAuto.markResolved(body.chat);
        else if (body.action === 'pause_chat') waAuto.pauseChat(body.chat, body.minutes || 15);
        else if (body.action === 'update_budget') waAuto.updateBudget(body);
        else if (body.action === 'force_reply') {
          const r = await waAuto.forceReply(body.chat, { browserBridge, notify, projectsDir: PROYECTOS_DIR, ownerName: config.ownerName || 'Usuario' });
          return sendJson(res, r.ok ? 200 : 400, { ...r, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
        }
        return sendJson(res, 200, { ok: true, ...waAuto.getDashboard(config.ownerName || 'Usuario') });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    // ---- WhatsApp independiente del navegador (Baileys en segundo plano) ----
    if (req.method === 'GET' && pathname === '/api/wa-direct') {
      return sendJson(res, 200, { ok: true, ...waDirect.status(), recent: waDirect.getRecent(10) });
    }
    if (req.method === 'POST' && pathname === '/api/wa-direct') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'connect') return sendJson(res, 200, { ok: true, ...(await waDirect.connect()) });
        if (body.action === 'disconnect') return sendJson(res, 200, { ok: true, ...(await waDirect.disconnect({ logout: false })) });
        if (body.action === 'logout') return sendJson(res, 200, { ok: true, ...(await waDirect.disconnect({ logout: true })) });
        if (body.action === 'chats') return sendJson(res, 200, { ok: true, chats: waDirect.listChats() });
        if (body.action === 'send') {
          const r = await waDirect.sendText(body.chat, body.text);
          return sendJson(res, 200, { ok: true, ...r });
        }
        if (body.action === 'send_file') {
          const filePath = path.resolve(String(body.path || ''));
          if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath)) {
            return sendJson(res, 403, { ok: false, message: 'Archivo bloqueado o fuera de rutas permitidas.' });
          }
          const r = await waDirect.sendFile(body.chat, filePath, body.caption || '');
          return sendJson(res, 200, { ok: true, ...r });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción wa-direct desconocida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    return NEXT;
  };
};
