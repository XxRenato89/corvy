/** Corvy — Servidor. Servicios con estado: juego, reuniones, voz y el manejador del panel. */
const toolbox = require('../../pc/toolbox');
const mediaTools = require('../../media/media');
const tasks = require('../../agenda/tasks');
const brain = require('../../ai/brain');
const agy = require('../../ai/agy');
const router = require('../../ai/router');
const gpu = require('../../pc/gpu');
const notify = require('../../notifications/notify');
const gaming = require('../../pc/gaming');
const gameToast = require('../../pc/game-toast');
const docIndex = require('../../documents/doc-index');
const meeting = require('../../meetings/meeting');
const { createPanelHandler } = require('../panel-api');
const events = require('../events');
const gui = require('../../pc/gui');
const pcDaemon = require('../../pc/pc-daemon');
const hardware = require('../../pc/hardware');
const { cleanPlainText } = require('../reply-text');

module.exports = (core) => {
  const {
    config, DATA_DIR, WORK_DIR, isLight, routeRequest, executeWithEngine, PROYECTOS_DIR, doPowerAction, saveConfig,
    FFMPEG_BIN, ROOT_SHORTCUTS, ENGINE_LABELS, EXTRA_ENGINES, setDefaultModel, refreshEngines, INSTRUCTIONS_PATH,
    FILE_ROOTS, engineLabel, quickSnapshot, getUsageSnapshot, getPlans, POWER_ACTIONS, detectRequestedEngine,
    ollamaModels, enqueueTask, buildChatPrompt, scanAppsAndLinks, queue, taskQueue, activeTasks, sendJson, readBody,
    browserBridge, corvyPreamble, PORT, writeLocalClientConfigs
  } = core;

  const gamingTracker = gaming.createGamingTracker({
    getConfig: () => gaming.loadConfig(),
    onExitSummary: (app, held) => {
      // Al salir del juego, procesa documentos descargados en pausa.
      if (core.pendingDocsWhileGaming.size) {
        for (const f of [...core.pendingDocsWhileGaming]) {
          core.pendingDocsWhileGaming.delete(f);
          docIndex.indexFile(f).catch(() => {});
        }
      }
      const lines = held.slice(0, 8).map((h) => `• ${h.title}`);
      if (held.length > 8) lines.push(`…y ${held.length - 8} más`);
      notify.add('system', `Saliste de ${app}: ${held.length} aviso(s) en pausa`, lines.join('\n'));
    }
  });

  const meetingManager = meeting.createMeetingManager({
    downloadDir: config.downloadDir,
    dataDir: DATA_DIR,
    workDir: WORK_DIR,
    isLightFn: isLight,
    summarizeFn: async (transcriptText, meta) => {
      const engine = routeRequest('', { task: 'summary' }).model;
      const prompt = [
        `Eres Corvy. Acabas de transcribir una reunión de ${meeting.formatDuration(meta.durationSec)} (${meta.title || 'Reunión'}).`,
        `Genera un resumen ejecutivo estructurado en español (texto plano, usando "•" para viñetas, sin asteriscos ni almohadillas) con:`,
        `1. Contexto y participantes identificados`,
        `2. Puntos clave tratados`,
        `3. Acuerdos, compromisos o tareas pendientes`,
        ``,
        `Transcripción:`,
        transcriptText.slice(0, 120000)
      ].join('\n');
      const raw = await executeWithEngine(engine, prompt, PROYECTOS_DIR, { warm: false, task: 'summary' });
      if (/^No pude completar eso:/.test(raw)) throw new Error(raw);
      return cleanPlainText(raw);
    },
    onProcessed: ({ title, durationFormatted, transcriptPath, summaryPath, summary }) => {
      brain.recordRecentFile?.(transcriptPath, 'transcripcion-reunion');
      brain.recordRecentFile?.(summaryPath, 'resumen-reunion');
      notify.add('file', `Reunión transcrita y resumida (${durationFormatted})`, `${title} → guardado en Transcripciones y Resumenes`);
      events.emitEvent('meeting:finished', { title, summary: summary || '' });
    }
  });

  events.registerDefaultHandlers({ brain, notify, gui, doPowerAction, tasks, hardware, getGamingConfig: () => gaming.loadConfig(), config });

  // Voz local: "Oye Corvy", transcripción sin internet y respuestas habladas (apagada hasta que la enciendas en Perfil).
  const voice = require('../../voice/voice').createVoice({
    config, saveConfig, ffmpeg: FFMPEG_BIN, port: PORT, pcDaemon,
    meetingActive: () => Boolean(meetingManager.status?.()?.recording),
    gameActive: () => gamingTracker.snapshot().active
  });

  require('../../meetings/voice-note').setLocal(voice);
  const handlePanelRequest = createPanelHandler({
    config, saveConfig, syncClients: writeLocalClientConfigs, PROYECTOS_DIR, ROOT_SHORTCUTS,
    ENGINE_LABELS, EXTRA_ENGINES, setDefaultModel, refreshEngines, agy, INSTRUCTIONS_PATH, router, routeRequest, FILE_ROOTS, engineLabel, syncAgent: () => syncAgent(), quickSnapshot, gpu,
    getUsageSnapshot, getPlans, notify,
    doPowerAction, POWER_ACTIONS, detectRequestedEngine, executeWithEngine, ollamaModels,
    enqueueTask, buildChatPrompt, cleanPlainText, scanAppsAndLinks,
    queue, taskQueue, activeTasks, toolbox, brain, mediaTools, sendJson, readBody,
    getTunnelUrl: () => core.tunnelState?.url || null,
    restartBot: () => core.scheduleRestart('pedido desde el panel'),
    browserBridge,
    getGamingState: () => gamingTracker.snapshot(),
    getPerfState: () => core.perfMon.snapshot(gamingTracker.snapshot().active),
    meetingManager,
    events,
    hardware,
    gaming,
    gameToast,
    voice
  });

  // Local + Cloudflare Tunnel HTTP bridge on 0.0.0.0:4322 (PC local sin fricción; remoto protegido por token).
  // Instrucciones de Corvy -> agente de agy. Si cambiaron, las sesiones tibias se reinician para tomarlas.
  function syncAgent() {
    try { if (agy.writeAgent(corvyPreamble())) agy.shutdown(); } catch (e) { console.error('Agente corvy:', e.message); }
  }
  syncAgent();
  require('../panel/request-tracker').recover().catch((e) => console.error('pedidos:', e.message));

  Object.assign(core, { gamingTracker, meetingManager, voice, handlePanelRequest, syncAgent });
};
