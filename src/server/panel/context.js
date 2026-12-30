/**
 * Corvy — Estado y utilidades que comparten las rutas del panel (src/server/routes/): trabajos de chat en curso,
 * barra de actividad, órdenes al teléfono, navegador y misiones. Cada ruta toma de aquí solo lo que usa.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const fcm = require('../../notifications/fcm');
const launcher = require('../../pc/launcher');
const gui = require('../../pc/gui');
const planner = require('../../ai/planner');
const activity = require('../activity');
const progress = require('../../lib/progress');
const { cleanChatText } = require('../reply-text');
const { getForegroundContext } = require('./system');
const { signToken } = require('./auth');

function createContext(deps) {
  const {
    config, PROYECTOS_DIR, routeRequest, notify, executeWithEngine, buildChatPrompt, queue, taskQueue,
    activeTasks, brain, restartBot, browserBridge, getGamingState, meetingManager
  } = deps;
  let chatJobSeq = 1;
  const nextJobSeq = () => chatJobSeq++;

  const AUDIO_DIRS = () => [config.downloadDir, path.join(os.homedir(), 'Downloads')];
  const allowedRoots = [PROYECTOS_DIR, config.downloadDir, path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents'), require('../../paths').videosDir()];
  const BLOCKED_FILES = /(\\|\/)(config\.json|\.env(\..*)?|.*\.pem|.*\.key|.*service-account.*\.json|fcm-tokens\.json|google-services\.json|local-config\.js|tunnel\.json|pcs\.json|remote-kits\.json|mini-auth\.json|.*\.keystore)$/i;
  const pendingPhoneActions = [];
  function queuePhoneAction(act, params = {}) {
    if (act === 'ring') {
      pendingPhoneActions.push({ id: Date.now(), action: 'ring' });
      fcm.sendPushToAll({ title: '🔔 Buscando teléfono', body: 'Corvy está haciendo sonar tu teléfono', data: { action: 'ring', time: String(Date.now()) } }).catch(() => {});
      return { ok: true, message: 'Señal de sonido enviada al teléfono.' };
    }
    if (act === 'open_url') {
      if (!params.url) return { ok: false, message: 'Falta url' };
      pendingPhoneActions.push({ id: Date.now(), action: 'open_url', url: params.url });
      fcm.sendPushToAll({ title: '🔗 Enlace de Corvy', body: params.url, data: { action: 'open_url', url: params.url } }).catch(() => {});
      return { ok: true, message: 'Enlace enviado al teléfono.' };
    }
    if (act === 'clipboard') {
      if (params.text) gui.setClipboard(params.text, 'phone');
      pendingPhoneActions.push({ id: Date.now(), action: 'clipboard', text: params.text });
      fcm.sendPushToAll({ title: '📋 Portapapeles sincronizado', body: String(params.text || '').slice(0, 80), data: { action: 'clipboard', text: params.text } }).catch(() => {});
      return { ok: true, message: 'Texto enviado al portapapeles del teléfono.' };
    }
    return { ok: false, message: 'Acción remota desconocida' };
  }
  // Abrir o enfocar mientras juegas o ves algo a pantalla completa: se hace de fondo, sin robar el foco.
  async function quietIfBusy(action, params) {
    if ((action !== 'open' && action !== 'focus' && action !== 'play_video') || params.forceFocus) return params;
    const gs = typeof getGamingState === 'function' ? getGamingState() : null;
    const fg = gs?.active ? null : await getForegroundContext();
    if (gs?.active || fg?.fullscreen || /league of legends|valorant|cs2|overwatch|elden ring|fortnite/i.test(`${fg?.process || ''} ${fg?.title || ''}`)) {
      params.silent = true;
      if (action === 'open') params.active = false;
    }
    return params;
  }
  // Los sitios se abren en el navegador conectado, sin robar el foco si estás jugando; sin extensión, en el predeterminado.
  const launchUrl = launcher.openWithWindows;
  launcher.configure({
    projectsDir: () => PROYECTOS_DIR,
    restartCorvy: restartBot,
    openUrl: async (url) => {
      if (!browserBridge?.status().connected) return launchUrl(url);
      try { await browserBridge.exec('open', await quietIfBusy('open', { url })); return { ok: true }; } catch { return launchUrl(url); }
    }
  });
  const optionLine = (v, chosen = false) =>
    `[OPCION${chosen ? '*' : ''}] ${v.title.replace(/\|/g, '/')} | ${v.url} | ${v.thumb} | ${[v.channel, v.duration].filter(Boolean).join(' · ').replace(/\|/g, '/')}`;
  // Órdenes de navegador sin IA (src/web-intents.js). Devuelve el texto de respuesta, ya verificado contra la extensión.
  async function runWebIntent(intent) {
    if (!browserBridge?.status().connected) return 'La extensión de Corvy no está conectada al navegador. Revisa que el ícono diga ON.';
    if (intent.type === 'open') {
      const d = await browserBridge.exec('open', await quietIfBusy('open', { url: intent.url }));
      const name = intent.site.charAt(0).toUpperCase() + intent.site.slice(1);
      return d?.reused ? `Listo, usé la pestaña de ${name} que ya tenías abierta.` : `Listo, abrí ${name}.`;
    }
    if (intent.type === 'fullscreen') {
      const d = await browserBridge.exec('fullscreen', { exit: intent.exit }, 15000);
      if (intent.exit) return d?.exited ? 'Listo, salí de pantalla completa.' : 'No pude salir de pantalla completa; prueba con Esc.';
      if (d?.fullscreen) return `Listo, ${d.title ? `«${d.title.replace(/ - YouTube$/, '')}» quedó` : 'quedó'} en pantalla completa.`;
      if (d?.windowFullscreen) return 'No pude poner el video en pantalla completa. Dejé la ventana del navegador en pantalla completa (F11 para salir).';
      return 'No pude ponerlo en pantalla completa.';
    }
    if (intent.type === 'yt_videos') {
      const d = await browserBridge.exec('yt_videos', await quietIfBusy('open', { limit: 8, query: intent.query }), 25000);
      const items = d?.items || [];
      if (!items.length) return 'No encontré videos en YouTube ahora mismo. ¿Lo intento de nuevo?';
      if (intent.random) {
        const i = Math.floor(Math.random() * items.length);
        const rest = items.filter((_, j) => j !== i);
        return ['Elegí este al azar. Tócalo para reproducirlo, o elige otro:', optionLine(items[i], true), ...rest.map((v) => optionLine(v))].join('\n');
      }
      return [intent.query ? `Videos de «${intent.query}». Toca uno para reproducirlo:` : 'Esto hay en tu portada de YouTube. Toca uno para reproducirlo:', ...items.map((v) => optionLine(v))].join('\n');
    }
    return null;
  }
  const chatJobs = new Map();
  function pruneJobs() {
    const cutoff = Date.now() - 3600000;
    for (const [k, v] of chatJobs.entries()) {
      if (v.status !== 'queued' && v.status !== 'running' && v.createdAt < cutoff) chatJobs.delete(k);
    }
  }
  function serializeJob(j) {
    const queuePos = j.status === 'queued' && queue ? queue.positionOf(j.taskId) : 0;
    return {
      ...j,
      ctl: undefined,
      queuePos,
      progress: j.status === 'running' ? progress.read(j.id) : null,
      partial: j.status === 'done' || j.status === 'cancelled' ? '' : cleanChatText(j.partial || '').replace(/^Listo\.$/, '')
    };
  }
  // Barra de actividad: una foto por segundo a los paneles conectados, solo mientras haya algo en curso.
  const activityClients = new Set();
  let activityTimer = null;
  let activityWasBusy = false;
  const activitySnapshot = () => activity.build({
    jobs: [...chatJobs.values()].map((j) => (j.status === 'running' ? { ...j, progress: progress.read(j.id) } : j)),
    active: [...activeTasks],
    pending: taskQueue,
    positionOf: queue?.positionOf,
    meeting: meetingManager?.status?.() || null,
    maxParallel: queue?.maxParallel || 2
  });
  function startActivityStream() {
    if (activityTimer) return;
    activityTimer = setInterval(() => {
      if (!activityClients.size) { clearInterval(activityTimer); activityTimer = null; return; }
      const snap = activitySnapshot();
      const busy = snap.items.length > 0;
      if (!busy && !activityWasBusy) return;
      activityWasBusy = busy;
      const msg = `event: activity\ndata: ${JSON.stringify(snap)}\n\n`;
      for (const client of activityClients) { try { client.write(msg); } catch {} }
    }, 1000);
    activityTimer.unref?.();
  }
  const signal = (job) => { job.lastSignalAt = Date.now(); };
  function cancelChatQueuedJobs(chatId) {
    queue?.cancelByChat?.(chatId);
    for (const [k, v] of chatJobs.entries()) {
      if (v.chatId === chatId && v.status !== 'running') chatJobs.delete(k);
    }
  }
  const gzipCache = new Map();
  function serveStatic(res, filePath, contentType, req = null) {
    let stat;
    try { stat = fs.statSync(filePath); } catch { res.writeHead(404); return res.end(); }
    const isHtml = contentType.includes('text/html');
    const isCompressible = isHtml || contentType.includes('javascript') || contentType.includes('text/css');
    // Los archivos de dist/app llevan un hash en el nombre: si cambian, cambia la URL.
    const isHashed = filePath.includes(`${path.sep}dist${path.sep}app${path.sep}`);
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': isHtml ? 'no-cache' : isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'
    };
    let body;
    if (isCompressible && /\bgzip\b/.test(String(req?.headers['accept-encoding'] || ''))) {
      let hit = gzipCache.get(filePath);
      if (!hit || hit.mtime !== stat.mtimeMs) {
        if (gzipCache.size >= 20) gzipCache.clear();
        hit = { mtime: stat.mtimeMs, body: zlib.gzipSync(fs.readFileSync(filePath)) };
        gzipCache.set(filePath, hit);
      }
      body = hit.body;
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    } else {
      body = fs.readFileSync(filePath);
    }
    res.writeHead(200, headers);
    return res.end(body);
  }
  function authCookieHeader(req, token) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];
    return `corvy_auth=${signToken(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${isHttps ? '; Secure' : ''}`;
  }
  function sessionCookieHeader(req, sessToken) {
    const isHttps = req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];
    return `corvy_sess=${sessToken}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
  }
  const tooMany = (res, secs) => {
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(secs), 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: false, message: `Demasiados intentos fallidos. Espera ${Math.ceil(secs / 60)} min.` }));
  };

  const detectActiveAgent = (cmdText = '') => {
    const s = String(cmdText || '');
    const ag = s.match(/agents\.js["']?\s+([a-z0-9_-]+)/i);
    if (ag) {
      const slug = ag[1].toLowerCase();
      return { slug, title: planner.ownerLabel(slug) };
    }
    if (/ask\.js["']?\s/i.test(s)) return { slug: 'ask', title: 'Modelo rápido' };
    if (/browser-ctl\.js/i.test(s)) return { slug: 'browser', title: 'Corvy Navegador' };
    if (/pc-ctl\.js/i.test(s)) return { slug: 'pc', title: 'Corvy Escritorio' };
    return null;
  };
  // Reanuda una misión en segundo plano; al terminar o pausarse deja el informe en su chat (sin botones ni chat nuevo).
  const runMissionBg = (missionId, { q = '' } = {}) => {
    const corvyRunner = async (stepPrompt, stepDir) => {
      const r = routeRequest(stepPrompt);
      return executeWithEngine(r.model, buildChatPrompt(stepPrompt, [], ''), stepDir || PROYECTOS_DIR, { warm: false, task: r.task });
    };
    return planner.runMission(missionId, { projectsDir: PROYECTOS_DIR, runCorvyStep: corvyRunner, notify })
      .then((m) => {
        if (m?.chatId && brain.getChat(m.chatId) && ['done', 'paused', 'waiting_approval'].includes(m.status)) {
          brain.appendChatTurn(m.chatId, { q: q || `(continuación del plan "${m.title}")`, a: m.summary || planner.formatSummary(m), engine: 'Planificador', task: 'plan', actions: ['planner'], missionId: m.id });
        }
        return m;
      })
      .catch((e) => console.error('planner:', e.message));
  };

  return {
    ...deps, nextJobSeq, AUDIO_DIRS, allowedRoots, BLOCKED_FILES, pendingPhoneActions, queuePhoneAction,
    quietIfBusy, optionLine, runWebIntent, chatJobs, pruneJobs, serializeJob, activityClients,
    activitySnapshot, startActivityStream, signal, cancelChatQueuedJobs, serveStatic, authCookieHeader,
    sessionCookieHeader, tooMany, detectActiveAgent, runMissionBg
  };
}

module.exports = { createContext };
