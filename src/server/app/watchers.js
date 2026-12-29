/** Corvy — Servidor. Vigilantes en segundo plano: cuota, carga, juego, WhatsApp, navegador, descargas y producción. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { writeFileAtomic } = require('../../lib/atomic-write');
const mediaTools = require('../../media/media');
const brain = require('../../ai/brain');
const profile = require('../../ai/profile');
const agy = require('../../ai/agy');
const ladder = require('../../ai/ladder');
const gpu = require('../../pc/gpu');
const notify = require('../../notifications/notify');
const fcm = require('../../notifications/fcm');
const gaming = require('../../pc/gaming');
const gameToast = require('../../pc/game-toast');
const lolQueue = require('../../pc/lol-queue');
const downloadsWatcher = require('../../pc/downloads-watcher');
const docIndex = require('../../documents/doc-index');
const { getForegroundContext } = require('../panel-api');
const perf = require('../../pc/perf');
const events = require('../events');
const agents = require('../../ai/agents');
const waAuto = require('../../browser/wa-auto');
const waDirect = require('../../browser/wa-direct');
const prodHealth = require('../../tools/prod-health');

module.exports = (core) => {
  const { config, isLight, prewarmDefault, gamingTracker, browserBridge, PROYECTOS_DIR } = core;

  // Alerta de temperatura de GPU al buzón del panel (config.gpuAlertC, 0 = apagada; requiere LibreHardwareMonitor).
  gpu.watch(() => config.gpuAlertC || 0, (msg) => notify.add('alert', 'GPU caliente', msg));
  lolQueue.setNotifier((title, body, meta = {}) => {
    notify.add('alert', title, body, { meta });
    if (meta && meta.vibrate) {
      fcm.sendPushToAll({ title, body, data: { action: 'ring', reason: 'lol', time: String(Date.now()) }, dataOnly: true }).catch(() => {});
    }
  });

  // Aviso de cuota baja de Antigravity (config.quotaAlertPct, 15 por defecto, 0 = apagado). /usage no gasta tokens.
  // Lo ya avisado se guarda en disco: Corvy se reinicia seguido y no debe repetir el aviso. Solo familias encendidas en la escalera.
  const QUOTA_SEEN_FILE = path.join(__dirname, '..', '..', '..', 'data', 'quota-alerts-seen.json');
  const quotaSeen = new Set((() => { try { return JSON.parse(fs.readFileSync(QUOTA_SEEN_FILE, 'utf8')); } catch { return []; } })());
  setInterval(async () => {
    const pct = config.quotaAlertPct ?? 15;
    if (!pct || isLight()) return;
    const q = await agy.fetchQuota().catch(() => null);
    const off = new Set(ladder.load().tiers.filter((t) => t.enabled === false && t.quotaGroup).map((t) => t.quotaGroup));
    const alerts = agy.lowQuotaAlerts(q && { ...q, groups: (q.groups || []).filter((g) => !off.has(g.name)) }, pct, quotaSeen);
    try { writeFileAtomic(QUOTA_SEEN_FILE, JSON.stringify([...quotaSeen])); } catch {}
    // Al buzón del panel, no al celular: la escalera ya cambia de modelo sola, no hay nada que hacer.
    for (const a of alerts) notify.add('system', a.title, a.body);
  }, 15 * 60 * 1000);

  // Modo de carga: con un juego en primer plano o CPU alta sostenida, Corvy cede el procesador.
  const perfMon = perf.createPerfMonitor();
  function applyPerfMode(mode) {
    if (mode === core.perfMode) return;
    core.perfMode = mode;
    const P = os.constants.priority;
    // Los procesos agy que se lancen después heredan la prioridad del servidor.
    try { os.setPriority(mode === 'liviano' ? P.PRIORITY_BELOW_NORMAL : P.PRIORITY_NORMAL); } catch {}
    if (mode === 'liviano') agy.dropIdle();
    else prewarmDefault();
    console.log(`Modo de carga: ${mode}`);
  }

  // Detector automático de modo Gaming y de carga (cada 10 s usando el worker persistente <10 ms).
  let waGameTimer = null;
  let waBaseline = null;
  async function pollWaDuringGame() {
    if (!gamingTracker.snapshot().active) return;
    const gCfg = gaming.loadConfig();
    if (gCfg.waToast === false || !browserBridge?.status?.().connected) return;
    try {
      const d = await browserBridge.exec('wa_unread', { limit: 12 }, 6000);
      if (!d || d.error) return;
      let count = Number(d.unreadCount || 0);
      if (gCfg.waFilter === 'vip' && Array.isArray(gCfg.waVipChats) && gCfg.waVipChats.length) {
        const vips = gCfg.waVipChats.map((v) => v.toLowerCase());
        count = (d.chats || []).reduce((acc, c) => {
          const name = String(c.name || '').toLowerCase();
          return vips.some((v) => name.includes(v)) ? acc + Number(c.unread || 0) : acc;
        }, 0);
      }
      if (waBaseline === null) {
        waBaseline = count;
        return;
      }
      if (count > waBaseline) {
        const delta = count - waBaseline;
        waBaseline = count;
        gameToast.show({
          title: delta === 1 ? '1 mensaje nuevo' : `${delta} mensajes nuevos`,
          subtitle: 'WhatsApp',
          corner: gCfg.toastCorner
        });
      } else if (count < waBaseline) {
        waBaseline = count;
      }
    } catch {}
  }

  function startWaGameWatcher() {
    stopWaGameWatcher();
    waBaseline = null;
    pollWaDuringGame();
    waGameTimer = setInterval(pollWaDuringGame, 12000);
  }

  function stopWaGameWatcher() {
    if (waGameTimer) clearInterval(waGameTimer);
    waGameTimer = null;
    waBaseline = null;
  }

  // WhatsApp independiente del navegador (Baileys): reconecta solo si ya existe sesión vinculada por QR.
  waDirect.onMessage((entry) => {
    if (!profile.features(config).whatsapp) return;
    events.emitEvent('wa:direct_message', entry);
    if (gamingTracker.snapshot().active) {
      // En Modo Gaming evita tocar ventanas y avisa directo al teléfono si el mensaje parece urgente.
      if (/urgente|renato|llamame|llámame|ayuda|ca[ií]do/i.test(entry.text || '')) {
        notify.add('alert', `WhatsApp · ${entry.chatName}`, `${entry.from}: ${entry.text || '(archivo/audio)'}`);
      }
    }
  });

  if (waDirect.hasSavedSession()) {
    waDirect.connect().catch((e) => console.error('waDirect:', e.message));
  }

  // Eventos en tiempo real desde los observers de la extensión (0 tokens mientras vigila).
  browserBridge.onEvent((eventName, data) => {
    if (eventName === 'tab:match') {
      events.emitEvent('browser:tab_match', data);
      const title = data.label || data.title || 'Cambio en pestaña';
      const body = [data.snippet, data.url].filter(Boolean).join('\n').slice(0, 300);
      notify.add('alert', `Listo: ${title}`, body || 'Se detectó el cambio esperado en la pestaña.');
    } else if (eventName === 'tab:deploy_done') {
      events.emitEvent('browser:deploy_done', data);
      const ok = data.status === 'ok';
      const title = `${data.platform || 'Deploy'}: ${ok ? 'Publicado' : 'Falló'}`;
      const body = [data.serviceUrl, data.snippet, data.url].filter(Boolean).join('\n').slice(0, 300);
      notify.add('alert', title, body || 'El despliegue finalizó.');
      // Auto-QA en frío con Inspector Corvy si el deploy fue exitoso y tiene URL pública.
      if (ok && data.serviceUrl && waAuto.loadConfig(config.ownerName).autoQaOnDeploy === true && !gamingTracker.snapshot().active) {
        agents.runAgent('inspector', `Verifica rápidamente la URL recién publicada ${data.serviceUrl} (links y capturas) y da tu veredicto PASA o NO PASA.`).then((r) => {
          if (r?.text) notify.add('system', `QA post-deploy (${data.platform})`, r.text.trim().slice(0, 350));
        }).catch(() => {});
      }
    } else if (eventName === 'wa:human_active') {
      if (data?.chatName) waAuto.pauseChat(data.chatName, undefined, { isHumanHook: true });
    } else if (eventName === 'wa:unread') {
      if (!profile.features(config).whatsapp) return;
      waAuto.handleUnreadEvent(data, {
        browserBridge,
        notify,
        projectsDir: PROYECTOS_DIR,
        ownerName: config.ownerName || 'Usuario',
        inGame: gamingTracker.snapshot().active
      }).catch((e) => console.error('waAuto:', e.message));
    }
  });

  // Monitor de salud de producción + keep-warm (cada 10 min, 0 tokens). Se pausa en Modo Gaming.
  setInterval(async () => {
    if (gamingTracker.snapshot().active) return;
    try {
      const res = await prodHealth.checkAll();
      for (const a of res.alerts || []) {
        notify.add(a.kind === 'down' ? 'alert' : 'system', a.title, a.body);
      }
    } catch {}
  }, 10 * 60 * 1000);

  // Avisos de WhatsApp que esperaban para salir juntos.
  setInterval(() => {
    if (gamingTracker.snapshot().active || !profile.features(config).whatsapp) return;
    try { waAuto.flushNotices(notify); } catch (e) { console.error('waAuto:', e.message); }
  }, 60000);

  // Respaldo cada 60 s por si WhatsApp Web se abrió sin disparar mutación aún (0 tokens si no hay no leídos nuevos).
  setInterval(async () => {
    if (isLight() || gamingTracker.snapshot().active || !profile.features(config).whatsapp) return;
    if (!browserBridge?.status?.().connected) return;
    try {
      const d = await browserBridge.exec('wa_unread', { limit: 12 }, 6000);
      if (d && !d.error && (d.unreadCount || 0) > 0) {
        await waAuto.handleUnreadEvent(d, {
          browserBridge,
          notify,
          projectsDir: PROYECTOS_DIR,
          ownerName: config.ownerName || 'Usuario',
          inGame: false
        });
      }
    } catch {}
  }, 60000);

  const gamingTimer = setInterval(() => {
    const wasActive = gamingTracker.snapshot().active;
    getForegroundContext().then((fg) => {
      gamingTracker.update(fg);
      const snap = gamingTracker.snapshot();
      if (snap.active && !wasActive) {
        events.emitEvent('gaming:enter', { app: snap.app });
        startWaGameWatcher();
      } else if (!snap.active && wasActive) {
        stopWaGameWatcher();
        events.emitEvent('gaming:exit', { app: fg?.title || '' });
      }
    }).catch(() => {})
      .finally(() => applyPerfMode(perfMon.update(gamingTracker.snapshot().active)));
  }, 10000);

  // Vigilante automático de Descargas (0 tokens): convierte .ogg -> .mp3, indexa documentos y avisa archivos grandes.
  // En Modo Gaming pospone indexación/conversión para no consumir CPU ni disco.
  const pendingDocsWhileGaming = new Set();
  const dlWatcher = downloadsWatcher.startDownloadsWatcher({
    dirs: [config.downloadDir, path.join(os.homedir(), 'Downloads')],
    mediaTools,
    getRules: () => (gamingTracker.snapshot().active ? { ...config.downloadRules, autoConvertOgg: false } : config.downloadRules),
    onConverted: ({ outPath, name }) => {
      brain.recordRecentFile?.(outPath, 'auto-mp3');
      notify.add('file', 'Nota de voz lista en MP3', `${name} → ${path.basename(outPath)}`);
    },
    onLargeFile: ({ filePath, name, sizeMb }) => {
      brain.recordRecentFile?.(filePath, 'descarga-grande');
      notify.add('file', `Descarga pesada (${sizeMb} MB)`, name);
    },
    onDocument: async ({ filePath }) => {
      if (gamingTracker.snapshot().active) {
        pendingDocsWhileGaming.add(filePath);
        return;
      }
      await docIndex.indexFile(filePath).catch(() => {});
    }
  });

  // Indexación inicial en segundo plano (15 s después de arrancar, sin estorbar si estás jugando).
  setTimeout(() => {
    if (gamingTracker.snapshot().active) return;
    docIndex.indexDir(config.downloadDir, { maxFiles: 40 }).catch(() => {});
    docIndex.indexDir(path.join(os.homedir(), 'Downloads'), { maxFiles: 40 }).catch(() => {});
  }, 15000).unref();

  Object.assign(core, { pendingDocsWhileGaming, perfMon, gamingTimer, dlWatcher });
};
