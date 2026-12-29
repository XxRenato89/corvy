/** Corvy — Rutas del panel. Otros PC, Tailscale, teléfono y presencia. */
const os = require('os');
const devices = require('../../pc/devices');
const tailscale = require('../../pc/tailscale');
const pcs = require('../pcs');
const actions = require('../actions');
const { wolInfo } = require('../panel/system');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, notify, doPowerAction, brain, sendJson, readBody, events, pendingPhoneActions, queuePhoneAction } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'GET' && pathname === '/api/tailscale') {
      return sendJson(res, 200, { ok: true, ...(await tailscale.status()) });
    }
    if (req.method === 'POST' && pathname === '/api/tailscale') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'install') return sendJson(res, 200, await tailscale.install());
      if (body.action === 'login') return sendJson(res, 200, await tailscale.login());
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }
    /*
     * Otros PC con Corvy (src/server/pcs.js). El acceso es en un sentido: este PC guarda los que puede abrir;
     * un PC que no está en la lista no se puede abrir desde aquí. El "enlace de vinculación" de este PC
     * (Tailscale + token) es lo que se pega en otro PC para que este aparezca en su selector.
     */
    if (req.method === 'GET' && pathname === '/api/pcs') {
      const tailscaleIp = await tailscale.ip();
      return sendJson(res, 200, {
        ok: true,
        self: { name: config.pcName || os.hostname() },
        pairLink: tailscaleIp && config.panelToken ? `http://${tailscaleIp}:4322/?token=${config.panelToken}` : null,
        pcs: pcs.list()
      });
    }
    if (req.method === 'POST' && pathname === '/api/pcs') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'add') return sendJson(res, 200, { ok: true, pc: pcs.add({ name: body.name, link: body.link }), pcs: pcs.list() });
        if (body.action === 'remove') { pcs.remove(String(body.id || '')); return sendJson(res, 200, { ok: true, pcs: pcs.list() }); }
        return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    // ---- Manos para el Celular: acciones remotas ----
    if (req.method === 'POST' && pathname === '/api/phone/action') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = queuePhoneAction(body.action, body);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'GET' && pathname === '/api/phone/pending') {
      const actions = pendingPhoneActions.splice(0, pendingPhoneActions.length);
      return sendJson(res, 200, { ok: true, actions });
    }
    // ---- Baterías (audífono por USB, celular desde la APK) ----
    if (req.method === 'GET' && pathname === '/api/devices') {
      return sendJson(res, 200, { ok: true, ...devices.snapshot() });
    }
    if (req.method === 'POST' && pathname === '/api/phone') {
      const body = JSON.parse(await readBody(req) || '{}');
      const p = devices.setPhone(body);
      if (!p) return sendJson(res, 400, { ok: false, message: 'Nivel inválido.' });
      const low = devices.checkLow('phone', 'Celular');
      // Al panel del PC, no al celular: el propio teléfono ya avisa su batería baja.
      if (low) notify.add('system', low.title, low.body);
      return sendJson(res, 200, { ok: true });
    }
    // ---- Llegar / salir de casa (geocerca de la APK) ----
    if (req.method === 'POST' && pathname === '/api/presence') {
      const { state } = JSON.parse(await readBody(req) || '{}');
      if (state !== 'away' && state !== 'home') return sendJson(res, 400, { ok: false, message: 'Estado inválido.' });
      let note;
      try { note = await doPowerAction(state === 'away' ? 'away' : 'back'); } catch (e) { note = e.message; }
      if (state === 'away') await doPowerAction('lock').catch(() => {});
      brain.logEvent(`presence:${state}`);
      events?.emitEvent?.(`presence:${state}`, { notify: true });
      return sendJson(res, 200, { ok: true, message: note });
    }
    if (req.method === 'GET' && pathname === '/api/wol') {
      const info = wolInfo();
      return sendJson(res, info ? 200 : 404, info ? { ok: true, ...info } : { ok: false, message: 'No encontré la tarjeta de red.' });
    }

    return NEXT;
  };
};
