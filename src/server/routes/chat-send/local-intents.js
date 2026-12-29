/** Corvy — Paso del chat. Pedidos que se resuelven en este PC sin IA: deshacer, pendientes, documentos, respaldo, GitHub, energía… */
const LOCALE = require('../../../locale');
const path = require('path');
const os = require('os');
const power = require('../../../pc/power');
const watcher = require('../../../pc/watch');
const forja = require('../../../projects/forge');
const tasks = require('../../../agenda/tasks');
const docIndex = require('../../../documents/doc-index');
const radar = require('../../../projects/radar');
const audioIndex = require('../../../meetings/audio-index');
const practica = require('../../../academic/practice');
const backup = require('../../../projects/backup');
const github = require('../../../projects/github');
const undo = require('../../../ai/undo');
const teach = require('../../../teach/recorder');
const { isAllowedPath } = require('../../panel/files');
const { NEXT } = require('../next');

module.exports = (ctx) => {
  const {
    config, PROYECTOS_DIR, gpu, notify, doPowerAction, brain, sendJson, AUDIO_DIRS, allowedRoots,
    BLOCKED_FILES, chatJobs
  } = ctx;

  return async function step(turn) {
    const { res, text, promptText, chatId, jobId, localReply, plain, here } = turn;

    // «Deshaz lo último»: devuelve todo lo que cambió el último pedido (src/ai/undo.js).
    if (here && undo.matchIntent(text)) return localReply(await undo.undoLast(), 'Deshacer', 'files', 'undo:last');
    // «Mira cómo lo hago» … «listo»: aprender una tarea mirando (src/teach). Se revisa y nombra en Herramientas.
    if (here && teach.matchStart(text)) {
      const reply = await teach.start().then(() => 'Te estoy mirando. Haz la tarea en el PC y al terminar escríbeme «listo». No grabo contraseñas.', (e) => e.message);
      return localReply(reply, 'Aprender', 'pc', 'teach:start');
    }
    if (here && teach.matchStop(text)) {
      const { steps } = await teach.stop();
      const reply = steps.length ? `Vi ${steps.length} pasos:\n${teach.view(steps).slice(0, 20).map((s, i) => `${i + 1}. ${s.text}`).join('\n')}\n\nEn Herramientas, «Enséñame una tarea», quita lo que sobre y ponle nombre para guardarla.` : 'No vi ningún paso, así que no guardé nada.';
      return localReply(reply, 'Aprender', 'pc', 'teach:stop');
    }
    // Pendientes y recordatorios ("recuérdame en 20 min…", "anota pendiente…", "mis pendientes", "listo 2").
    const taskIntent = plain ? tasks.matchIntent(text) : null;
    if (taskIntent) return localReply(tasks.apply(taskIntent), 'Pendientes', 'chat', `tasks:${taskIntent.type}`);
    // "busca el documento que habla de X": índice automático de descargas/documentos (0 tokens).
    const docIntent = here ? docIndex.matchIntent(text) : null;
    if (docIntent) {
      const hits = docIndex.search(docIntent.query, { limit: 6 }).filter((h) => isAllowedPath(h.path, allowedRoots) && !BLOCKED_FILES.test(h.path));
      if (hits.length) {
        const lines = hits.map((h) => `• ${h.name}${h.tags?.length ? ` [${h.tags.slice(0, 3).join(', ')}]` : ''}\n[ARCHIVO: ${h.path}]`);
        const reply = `Encontré ${hits.length} documento(s) para "${docIntent.query}":\n${lines.join('\n')}`;
        const files = hits.map((h) => h.path);
        const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: reply, engine: 'Índice docs', task: 'files', actions: ['doc:search'], files });
        chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Índice docs', task: 'files', reason: '0 tokens', text: promptText, message: reply, actions: ['doc:search'], partial: '', step: '', ms: 0, createdAt: Date.now() });
        return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Índice docs', task: 'files' });
      }
    }
    // "radar de proyectos" / "qué servidores están corriendo" (0 tokens).
    if (here && radar.matchIntent(text)) {
      const snap = await radar.snapshot({ projectsDirs: [PROYECTOS_DIR, path.join(os.homedir(), 'Desktop')] });
      return localReply(radar.formatSummary(snap), 'Radar', 'pc', 'radar:snapshot');
    }
    // "busca el audio que habla del cesfam": índice de transcripciones locales.
    const audioIntent = here ? audioIndex.matchIntent(text) : null;
    if (audioIntent) {
      const reply = audioIndex.answer(audioIntent, undefined, AUDIO_DIRS());
      const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: reply, engine: 'Audios', task: 'files', actions: ['audio:search'] });
      chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'Audios', task: 'files', reason: '0 tokens', text: promptText, message: reply, actions: ['audio:search'], partial: '', step: '', ms: 0, createdAt: Date.now() });
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'Audios', task: 'files' });
    }
    // Bitácora de práctica ("bitácora: …", "informe de práctica").
    const pracIntent = plain ? practica.matchIntent(text) : null;
    if (pracIntent) {
      if (pracIntent.type === 'log') { practica.add(pracIntent.text); return localReply(`Anotado en la bitácora: ${pracIntent.text}`, 'Bitácora', 'chat', 'practica:log'); }
      const out = await practica.weeklyReport({ outDir: path.join(config.downloadDir, 'Práctica'), place: config.practicaLugar || '' }).catch((e) => ({ error: e.message }));
      const note = !out ? 'Esta semana no hay registros en la bitácora. Escribe "bitácora: …" o dicta una nota de voz que empiece con "bitácora".' : out.error ? `No pude crear el Word: ${out.error}` : `Informe de la semana listo.\n[ARCHIVO: ${out}]`;
      return localReply(note, 'Bitácora', 'files', 'practica:report');
    }
    // Respaldo y GitHub (solo lectura; "ordena mi github" sí va a la IA).
    const backupIntent = here ? backup.matchIntent(text) : null;
    if (backupIntent) {
      if (backupIntent.type === 'status') {
        const s = backup.loadState();
        return localReply(s.lastOk ? `Último respaldo bien: ${new Date(s.lastOk).toLocaleString(LOCALE)} en ${s.dest}.` : 'Todavía no hay un respaldo completo.', 'Respaldo', 'pc', 'backup:status');
      }
      backup.backup({ dest: config.backupDir || backup.DEFAULT_DEST }).then((r) => notify.add(r.ok ? 'system' : 'alert', 'Respaldo de proyectos', r.message));
      return localReply('Respaldando tus proyectos en segundo plano; te aviso al terminar.', 'Respaldo', 'pc', 'backup:run');
    }
    const ghIntent = plain ? github.matchIntent(text) : null;
    if (ghIntent?.type === 'publish') return localReply(github.publishCheck(ghIntent.name), 'GitHub', 'code', 'github:publish');
    if (ghIntent) return localReply(github.format(await github.report()), 'GitHub', 'code', 'github:report');
    // Forja Studio ("abre forja", "cierra forja").
    const forjaIntent = here ? forja.matchIntent(text) : null;
    if (forjaIntent) {
      let note;
      try { note = forjaIntent.type === 'start' ? forja.describe(await forja.start()) : (forja.stop() ? 'Forge Studio cerrado.' : 'Forge Studio no estaba abierto.'); } catch (e) { note = `No pude abrir Forge Studio: ${e.message}`; }
      return localReply(note, 'Forja', 'code', `forja:${forjaIntent.type}`);
    }
    // "Avísame cuando termine la descarga / se cierre X": vigila y manda push al terminar.
    const watchIntent = here ? watcher.matchIntent(text) : null;
    if (watchIntent) {
      let note;
      try {
        note = await watcher.start(watchIntent, {
          downloadDirs: [path.join(os.homedir(), 'Downloads'), config.downloadDir],
          gpuTemp: async () => (await gpu.once().catch(() => null))?.tempC ?? null,
          onDone: (title, bodyText) => notify.add(watchIntent.then === 'shutdown' ? 'alert' : 'done', title, bodyText)
        });
      } catch (e) { note = `No pude vigilarlo: ${e.message}`; }
      return localReply(note, 'PC', 'pc', `watch:${watchIntent.kind}`);
    }
    // Órdenes de energía ("modo ahorro", "me voy", "apaga la pantalla"): directo, sin IA.
    const intent = here ? power.matchIntent(text) : null;
    if (intent) {
      let note;
      try { note = await doPowerAction(intent.type, intent.value); } catch (e) { note = `No pude hacerlo: ${e.message}`; }
      const { chat: updated } = brain.appendChatTurn(chatId, { q: promptText, a: note, engine: 'PC', task: 'pc', actions: [`power:${intent.type}`] });
      chatJobs.set(jobId, { id: jobId, chatId, chatTitle: updated.title, status: 'done', engine: 'PC', task: 'pc', reason: '0 tokens', text: promptText, message: note, actions: [`power:${intent.type}`], partial: '', step: '', ms: 0, createdAt: Date.now() });
      return sendJson(res, 200, { ok: true, jobId, chatId, chatTitle: updated.title, engine: 'PC', task: 'pc' });
    }

    return NEXT;
  };
};
