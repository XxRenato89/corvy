/** Corvy — Servidor. Servidor web en el puerto 4322 y túnel opcional. */
const http = require('http');
const fs = require('fs');
const { writeFileAtomic } = require('../../lib/atomic-write');
const brain = require('../../ai/brain');
const notify = require('../../notifications/notify');
const fcm = require('../../notifications/fcm');
const { isAuthorizedPanelRequest, startCloudflareTunnel } = require('../panel-api');
const fastPath = require('../../ai/fast-path');
const { cleanPlainText } = require('../reply-text');

module.exports = (core) => {
  const {
    handlePanelRequest, sendJson, config, detectRequestedEngine, enqueueTask, PROYECTOS_DIR, executeWithEngine,
    browserBridge, TUNNEL_PATH, PORT
  } = core;

  const localVoiceServer = http.createServer((req, res) => {
    if (req.url !== '/api/voice-turn') {
      handlePanelRequest(req, res).catch((e) => sendJson(res, 500, { ok: false, message: e.message }));
      return;
    }
    if (!isAuthorizedPanelRequest(req, config.panelToken)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'No autorizado' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/voice-turn') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const { text } = JSON.parse(body);
          // Voz: "sí" / "no" a un "cierra todo" pendiente, y las nuevas confirmaciones quedan en el canal 'voz'.
          const fp = await fastPath.resolvePendingConfirm('voz', text).catch(() => null)
            || await fastPath.tryFastPath(text, { useLocalFallback: true, chatId: 'voz' }).catch(() => null);
          if (fp) {
            brain.logTurn(text, fp.message);
            // Por voz se responde al tiro y el resultado de algo lento llega como aviso.
            if (fp.slow) fp.slow({}).then((r) => notify.add(r.ok ? 'done' : 'alert', fp.message.replace(/…$/, ''), r.message)).catch((e) => notify.add('alert', 'No pude hacerlo', e.message));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, engine: 'Fast-Path', ms: fp.ms, reply: fp.message }));
            return;
          }
          const engine = detectRequestedEngine(text);
          await enqueueTask({
            title: `Voz en vivo: "${String(text).slice(0, 30)}"`,
            engine,
            runFn: async () => {
              const p = `Eres Corvy. El usuario te está hablando en vivo por micrófono y dijo: "${text}". Directorio: "${PROYECTOS_DIR}". Responde breve, conversacional y directo en español.`;
              return await executeWithEngine(engine, p, PROYECTOS_DIR);
            },
            onDone: async (reply) => {
              const clean = cleanPlainText(reply);
              brain.logTurn(text, clean);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, engine, reply: clean }));
            }
          });
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  localVoiceServer.on('upgrade', (req, socket) => {
    if (!browserBridge.handleUpgrade(req, socket, config.panelToken)) socket.destroy();
  });
  localVoiceServer.on('error', () => {});
  // Interfaz de red: "bindHost" en la config (p. ej. la IP de Tailscale) o CORVY_BIND_HOST; por defecto todas (0.0.0.0).
  const BIND_HOST = String(config.bindHost || process.env.CORVY_BIND_HOST || '0.0.0.0');
  localVoiceServer.listen(PORT, BIND_HOST);

  // Si se eligió una IP concreta, el PC sigue entrando por 127.0.0.1 (panel local, extensión y túnel).
  if (BIND_HOST !== '0.0.0.0' && BIND_HOST !== '127.0.0.1') {
    const loopbackServer = http.createServer((req, res) => localVoiceServer.emit('request', req, res));
    loopbackServer.on('upgrade', (req, socket, head) => localVoiceServer.emit('upgrade', req, socket, head));
    loopbackServer.on('error', () => {});
    loopbackServer.listen(PORT, '127.0.0.1');
  }

  // Ruta rápida: carga el modelo local de Ollama en memoria (si existe) para que el respaldo responda en < 800 ms.
  setTimeout(() => { fastPath.warmLocalModel().catch(() => {}); }, 20000).unref?.();
  // Túnel de Cloudflare (acceso desde internet): opcional. Se activa con "tunnel": true en la config o CORVY_TUNNEL=1.
  // Instalaciones que ya lo usaban (existe data/tunnel.json) lo mantienen hasta que se apague, con aviso visible.
  const tunnelLegacy = config.tunnel === undefined && fs.existsSync(TUNNEL_PATH);
  const tunnelEnabled = !process.env.CORVY_NO_TUNNEL && (config.tunnel === true || process.env.CORVY_TUNNEL === '1' || tunnelLegacy);
  if (tunnelEnabled) {
    core.tunnelState = startCloudflareTunnel(PORT, (url) => {
      // El enlace mágico lleva un código de un solo uso (5 min), nunca el token fijo del panel.
      const pair = require('../auth-guard').createPairCode({ label: 'Enlace del túnel' });
      const magicUrl = `${url}/?pair=${pair.code}`;
      try { writeFileAtomic(TUNNEL_PATH, JSON.stringify({ url, updatedAt: new Date().toISOString() }, null, 2), 'utf8'); } catch {}
      fcm.sendPushToAll({ title: 'corvyOS', body: '', data: { action: 'endpoints', tunnelUrl: url }, dataOnly: true }).catch(() => {});
      console.log(`CORVY_MOBILE_URL=${magicUrl} (código válido 5 min)`);
      try {
        notify.add('alert', 'Acceso desde internet activo (túnel)', `Tu panel es accesible en ${url} para quien tenga una sesión o el token. ${tunnelLegacy ? 'Quedó encendido porque ya lo usabas; para apagarlo pon "tunnel": false en la configuración o usa Tailscale.' : 'Para apagarlo pon "tunnel": false en la configuración.'}`);
      } catch {}
    });
    const stopTunnel = () => { try { core.tunnelState?.proc?.kill(); } catch {} };
    process.on('exit', stopTunnel);
    process.on('SIGINT', () => { stopTunnel(); process.exit(0); });
    process.on('SIGTERM', () => { stopTunnel(); process.exit(0); });
  }

  Object.assign(core, { localVoiceServer });
};
