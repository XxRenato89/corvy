/** Corvy — Rutas del panel. Botones del panel (/api/action). */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { captureScreen } = require('../panel/system');
const { isAllowedPath } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    config, PROYECTOS_DIR, ROOT_SHORTCUTS, ENGINE_LABELS, setDefaultModel, doPowerAction, POWER_ACTIONS,
    detectRequestedEngine, executeWithEngine, enqueueTask, buildChatPrompt, cleanPlainText, queue, taskQueue,
    brain, mediaTools, sendJson, readBody, restartBot, meetingManager, allowedRoots
  } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'POST' && pathname === '/api/action') {
      const body = JSON.parse(await readBody(req) || '{}');
      const { type, value } = body;
      if (type !== 'ask' && type !== 'model') brain.logEvent(type, value);

      if (type === 'model') {
        if (!setDefaultModel(value)) return sendJson(res, 400, { ok: false, message: 'Ese modelo no está disponible ahora.' });
        return sendJson(res, 200, { ok: true, message: `Motor activo: ${ENGINE_LABELS[value]}` });
      }
      if (type === 'ask') {
        const text = String(value || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, message: 'Escribe un mensaje.' });
        const engine = body.engine && ENGINE_LABELS[body.engine] ? body.engine : detectRequestedEngine(text);
        const reply = await new Promise((resolve) => enqueueTask({
          title: `corvyOS: ${text.slice(0, 30)}`,
          engine,
          runFn: () => executeWithEngine(engine, buildChatPrompt(text), PROYECTOS_DIR).catch((e) => `Error: ${e.message}`),
          onDone: resolve
        }));
        const clean = cleanPlainText(reply);
        brain.logTurn(text, clean);
        return sendJson(res, 200, { ok: true, engine, message: clean });
      }
      if (type === 'clear_queue') {
        const cleared = queue ? queue.clear() : taskQueue.splice(0, taskQueue.length).length;
        return sendJson(res, 200, { ok: true, message: `Cola limpiada (${cleared} tareas removidas).` });
      }
      if (type === 'screenshot') {
        const shot = await captureScreen(path.join(config.downloadDir, 'Capturas'));
        brain.recordRecentFile?.(shot.path, 'captura-pc');
        return sendJson(res, 200, { ok: true, message: `Captura guardada: ${shot.filename}`, ...shot });
      }
      if (type === 'open_folder') {
        const target = ROOT_SHORTCUTS[value] || value;
        if (!target || !isAllowedPath(target, allowedRoots) || !fs.existsSync(target)) {
          return sendJson(res, 400, { ok: false, message: 'Carpeta inválida.' });
        }
        execFile('explorer.exe', [target], { windowsHide: false }, () => {});
        return sendJson(res, 200, { ok: true, message: `Abierto en Explorador: ${path.basename(target)}` });
      }
      if (type === 'media_convert') {
        const filePath = String(body.path || '');
        const fmt = String(body.format || '');
        if (!isAllowedPath(filePath, allowedRoots) || !fs.existsSync(filePath)) {
          return sendJson(res, 400, { ok: false, message: 'Archivo inválido o fuera de rutas permitidas.' });
        }
        const outPath = await mediaTools.convert(filePath, fmt);
        brain.recordRecentFile?.(outPath, `convertido-${fmt}`);
        return sendJson(res, 200, { ok: true, message: `Convertido: ${path.basename(outPath)}`, path: outPath });
      }
      if (type === 'kill_app') {
        const pid = Number(value);
        if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) {
          return sendJson(res, 400, { ok: false, message: 'PID protegido o inválido.' });
        }
        await new Promise((resolve, reject) => {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
        });
        return sendJson(res, 200, { ok: true, message: `Proceso #${pid} detenido.` });
      }
      if (POWER_ACTIONS.has(type)) {
        return sendJson(res, 200, { ok: true, message: await doPowerAction(type, value) });
      }
      if (type === 'meeting_start' && meetingManager) {
        const r = await meetingManager.startRecording(value);
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (type === 'meeting_stop' && meetingManager) {
        const r = await meetingManager.stopRecording();
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (type === 'restart_bot') {
        if (typeof restartBot === 'function') restartBot();
        return sendJson(res, 200, { ok: true, message: 'Reiniciando servidor Corvy… vuelve a cargar en 5 s.' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }

    return NEXT;
  };
};
