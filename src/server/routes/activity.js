/** Corvy — Rutas del panel. Eventos en vivo, barra de actividad y avisos. */
const fcm = require('../../notifications/fcm');
const downloadsWatcher = require('../../pc/downloads-watcher');
const opencode = require('../../ai/opencode');
const { getAppVersion } = require('../panel/system');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    config, saveConfig, agy, notify, queue, sendJson, readBody, getGamingState, meetingManager, voice,
    chatJobs, activityClients, activitySnapshot, startActivityStream, signal
  } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
      });
      res.write(`event: version\ndata: ${JSON.stringify({ v: getAppVersion() })}\n\n`);
      res.write(`event: activity\ndata: ${JSON.stringify(activitySnapshot())}\n\n`);
      activityClients.add(res);
      startActivityStream();
      const off = notify.onAdd((item) => {
        const gs = typeof getGamingState === 'function' ? getGamingState() : null;
        if (gs?.active && item.kind !== 'alert') return;
        try { res.write(`event: notify\ndata: ${JSON.stringify(item)}\n\n`); } catch {}
      });
      const sendVoice = (s) => { try { res.write(`event: voice\ndata: ${JSON.stringify(s)}\n\n`); } catch {} };
      const offVoice = voice ? voice.onState(sendVoice) : () => {};
      if (voice) sendVoice(voice.status());
      const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clearInterval(ping); off(); offVoice(); activityClients.delete(res); });
      return;
    }
    if (req.method === 'GET' && pathname === '/api/activity') {
      return sendJson(res, 200, { ok: true, ...activitySnapshot() });
    }
    if (req.method === 'POST' && pathname === '/api/activity/stop') {
      const body = JSON.parse(await readBody(req) || '{}');
      const id = String(body.id || '');
      if (id === 'meeting') {
        return meetingManager?.cancelProcessing?.()
          ? sendJson(res, 200, { ok: true, message: 'Transcripción detenida. El audio quedó guardado.' })
          : sendJson(res, 409, { ok: false, message: 'La transcripción ya no está corriendo.' });
      }
      const job = chatJobs.get(id);
      if (!job) return sendJson(res, 404, { ok: false, message: 'Esa tarea ya terminó.' });
      if (job.status === 'queued') {
        return queue?.cancel(job.taskId)
          ? sendJson(res, 200, { ok: true, message: 'Quitada de la cola.' })
          : sendJson(res, 409, { ok: false, message: 'Esa tarea ya empezó.' });
      }
      if (job.status !== 'running') return sendJson(res, 409, { ok: false, message: 'Esa tarea ya terminó.' });
      job.stopped = true;
      const stopped = job.engine === 'Modo Reunión' ? meetingManager?.cancelProcessing?.() : job.engine === 'Fast-Path' ? job.ctl?.stop?.() : agy.stopChat(job.chatId) || opencode.stop(job.chatId);
      if (!stopped) {
        job.stopped = false;
        return sendJson(res, 409, { ok: false, message: 'Todavía no se puede detener: intenta en unos segundos.' });
      }
      job.step = 'Deteniendo';
      job.stepDetail = '';
      signal(job);
      return sendJson(res, 200, { ok: true, message: 'Deteniendo la tarea.' });
    }
    if (req.method === 'GET' && pathname === '/api/notifications') {
      return sendJson(res, 200, { ok: true, unread: notify.unread(), items: notify.list(60), ntfyUrl: config.ntfyUrl || '', fcm: fcm.status() });
    }
    if (req.method === 'POST' && pathname === '/api/push/register') {
      const body = JSON.parse(await readBody(req) || '{}');
      const tok = typeof body.token === 'string' ? body.token.trim() : '';
      if (!tok || tok === '[object Object]' || tok.length < 20) {
        return sendJson(res, 400, { ok: false, message: 'Token FCM inválido.' });
      }
      const list = fcm.registerToken(tok, { platform: body.platform, name: body.name });
      return sendJson(res, 200, { ok: true, total: list.length, message: 'Dispositivo registrado para notificaciones push.' });
    }
    if (req.method === 'GET' && pathname === '/api/download-rules') {
      return sendJson(res, 200, { ok: true, rules: downloadsWatcher.normalizeRules(config.downloadRules) });
    }
    if (req.method === 'POST' && pathname === '/api/download-rules') {
      const body = JSON.parse(await readBody(req) || '{}');
      config.downloadRules = downloadsWatcher.normalizeRules(body);
      saveConfig(config);
      return sendJson(res, 200, { ok: true, rules: config.downloadRules, message: 'Reglas automáticas de Descargas guardadas.' });
    }
    if (req.method === 'POST' && pathname === '/api/notifications') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'clear') notify.clear();
      else if (body.action === 'delete') {
        if (!Array.isArray(body.ids) || !body.ids.length) return sendJson(res, 400, { ok: false, message: 'Falta el aviso a borrar.' });
        notify.remove(body.ids.slice(0, 100));
      }
      else if (body.action === 'test') notify.add('system', 'Alerta de prueba corvyOS', 'Las notificaciones push en tiempo real están activas.');
      else if (body.action === 'save_push') {
        const raw = String(body.ntfyUrl || '').trim();
        if (raw && !/^https?:\/\/[^\s]+$/i.test(raw)) return sendJson(res, 400, { ok: false, message: 'URL ntfy inválida (debe iniciar con https:// o http://).' });
        config.ntfyUrl = raw;
        saveConfig(config);
        return sendJson(res, 200, { ok: true, ntfyUrl: config.ntfyUrl, message: raw ? 'Canal ntfy guardado.' : 'Canal ntfy desactivado.' });
      }
      else notify.markRead(Array.isArray(body.ids) ? body.ids : null);
      return sendJson(res, 200, { ok: true, unread: notify.unread() });
    }

    return NEXT;
  };
};
