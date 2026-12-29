/** Corvy — Rutas del panel. Control del PC: ventanas, audio, portapapeles, GPU, juegos, emuladores y consola. */
const fastPath = require('../../ai/fast-path');
const gui = require('../../pc/gui');
const actions = require('../actions');
const emulators = require('../../pc/emulators');
const pcCtl = require('../../pc/pc-ctl');
const monitors = require('../../pc/monitors');
const authGuard = require('../auth-guard');
const { getAudioState, runPsEncoded, setAudioAction } = require('../panel/audio');
const { runShell } = require('../panel/system');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    config, saveConfig, gpu, doPowerAction, brain, sendJson, readBody, getGamingState, events, hardware,
    gaming, gameToast, queuePhoneAction
  } = ctx;

  return async function handle(req, res, { pathname, clientIp, localDesk }) {
    // Ruta rápida: latencias (A8), fallos que podrían ser atajos (A7) y atajos aprendidos.
    if (req.method === 'GET' && pathname === '/api/fast-path') {
      return sendJson(res, 200, { ok: true, stats: fastPath.getStats(), misses: fastPath.listMisses(20), aliases: fastPath.loadAliases() });
    }
    if (req.method === 'POST' && pathname === '/api/fast-path') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'alias') return sendJson(res, 200, fastPath.saveAlias(String(body.phrase || ''), String(body.order || '')));
      if (body.action === 'unalias') return sendJson(res, 200, fastPath.removeAlias(String(body.phrase || '')));
      // Órdenes desde la terminal (launcher.js "abre X"). Lo que pide confirmación solo lo acepta el usuario en su chat.
      if (body.action === 'run') {
        const m = fastPath.matchFastPath(String(body.text || ''));
        if (!m) return sendJson(res, 200, { ok: false, message: 'No es una orden rápida. Pide "qué órdenes rápidas tienes" para ver la lista.' });
        if (m.intent === 'close_all' || ['power', 'restart_corvy'].includes(m.kind)) return sendJson(res, 200, { ok: false, message: `Eso lo tiene que pedir el usuario en el chat: «${String(body.text).trim()}».` });
        let r = await fastPath.executeFastPath(m).catch((e) => ({ ok: false, message: e.message }));
        if (r?.slow) r = await r.slow({}).catch((e) => ({ ok: false, message: e.message }));
        return sendJson(res, 200, r ? { ok: !!r.ok, message: r.message } : { ok: false, message: 'No encontré esa app, carpeta o proyecto en este PC.' });
      }
      if (body.action === 'warm') return sendJson(res, 200, { ok: await fastPath.warmLocalModel() });
      return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
    }
    if (req.method === 'POST' && pathname === '/api/pc/ctl') {
      const body = JSON.parse(await readBody(req) || '{}');
      const p = body.params || {};
      try {
        let data = null;
        if (body.action === 'windows') data = await pcCtl.listWindows();
        else if (body.action === 'focus') data = await pcCtl.focusWindow(p.target);
        else if (body.action === 'move') data = await pcCtl.moveWindow(p.target, p.mode);
        else if (body.action === 'snapshot') data = await pcCtl.snapshotUi(p.target);
        else if (body.action === 'click') data = await pcCtl.clickAt(p.target, { right: p.right, doubleClick: p.doubleClick });
        else if (body.action === 'drag') data = await pcCtl.dragFromTo(p.from, p.to);
        else if (body.action === 'type') data = await pcCtl.typeText(p.text, { pressEnter: p.pressEnter });
        else if (body.action === 'hotkey') data = await pcCtl.sendHotkey(p.combo);
        else if (body.action === 'scroll') data = await pcCtl.scrollWheel(p.dir, p.steps);
        else return sendJson(res, 400, { ok: false, message: 'Acción pc/ctl desconocida.' });
        return sendJson(res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/emulators') {
      return sendJson(res, 200, { ok: true, ...emulators.status() });
    }
    if (req.method === 'POST' && pathname === '/api/emulators') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'launch') {
          const r = emulators.launch(body.avd, { freeRam: Boolean(body.freeRam) });
          return sendJson(res, 200, { ...r, ...emulators.status(), message: r.already ? `El emulador ${r.avd} ya estaba abierto.` : `Emulador ${r.avd} iniciado${r.closed.length ? ` (cerrado: ${r.closed.join(', ')})` : ''}. Tarda ~1 min en arrancar.` });
        }
        if (body.action === 'kill') {
          const r = emulators.killAll();
          return sendJson(res, 200, { ...r, ...emulators.status(), message: 'Emuladores detenidos con adb emu kill.' });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'GET' && pathname === '/api/gpu') {
      return sendJson(res, 200, { ok: true, available: gpu.isAvailable(), latest: gpu.latest(), history: gpu.history(), sensors: gpu.hasSensors(), alertC: config.gpuAlertC || 0 });
    }
    if (req.method === 'POST' && pathname === '/api/gpu') {
      const { alertC } = JSON.parse(await readBody(req) || '{}');
      config.gpuAlertC = Math.max(0, Math.min(110, Math.round(Number(alertC) || 0)));
      saveConfig(config);
      return sendJson(res, 200, { ok: true, message: config.gpuAlertC ? `Aviso en el buzón si la GPU pasa de ${config.gpuAlertC} °C.` : 'Alerta de temperatura apagada.' });
    }
    if (req.method === 'GET' && pathname === '/api/audio') {
      return sendJson(res, 200, { ok: true, ...(await getAudioState()) });
    }
    if (req.method === 'POST' && pathname === '/api/audio') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, { ok: true, ...(await setAudioAction(body)) });
    }
    if (req.method === 'GET' && pathname === '/api/procs') {
      const json = await runPsEncoded(`
Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 16 Id, ProcessName, MainWindowTitle, @{N='memMb';E={[math]::Round($_.WorkingSet64/1MB)}} | ConvertTo-Json -Compress
      `, 8000).catch(() => '[]');
      let list = [];
      try { list = JSON.parse(json || '[]'); } catch {}
      if (!Array.isArray(list)) list = list ? [list] : [];
      return sendJson(res, 200, { ok: true, procs: list });
    }
    // ---- Manos para el PC: Ventanas, Multimedia y Portapapeles ----
    if (req.method === 'GET' && pathname === '/api/monitors') {
      const r = await monitors.status();
      return sendJson(res, r.ok ? 200 : 500, r);
    }
    if (req.method === 'GET' && pathname === '/api/pc/windows') {
      const windows = await gui.listWindows();
      return sendJson(res, 200, { ok: true, windows });
    }
    if (req.method === 'POST' && pathname === '/api/pc/windows') {
      const body = JSON.parse(await readBody(req) || '{}');
      const pid = await gui.findWindowPid({ id: body.pid ?? body.id, title: body.title });
      if (body.action === 'focus') {
        const r = await gui.focusWindow(pid);
        return sendJson(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: r.error || (r.notFound ? 'Ventana no encontrada' : 'No se pudo enfocar la ventana') });
      }
      if (body.action === 'close') {
        const r = await gui.closeWindow(pid);
        return sendJson(res, r.ok ? 200 : 400, r.ok ? r : { ...r, message: r.error || 'No se pudo cerrar la ventana' });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción de ventana desconocida' });
    }
    if (req.method === 'POST' && pathname === '/api/pc/media') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await gui.sendMediaKey(body.action || body.key);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'GET' && pathname === '/api/clipboard') {
      brain.logEvent('clipboard');
      const clip = await gui.getClipboard();
      const history = gui.getClipboardHistory(15);
      return sendJson(res, 200, { ok: true, text: clip.text, history });
    }
    if (req.method === 'POST' && pathname === '/api/clipboard') {
      const body = JSON.parse(await readBody(req) || '{}');
      const r = await gui.setClipboard(body.text, body.source || 'pc');
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    // ---- Tool Gateway (acciones atómicas) & Bus de eventos ----
    if (req.method === 'GET' && pathname === '/api/actions') {
      return sendJson(res, 200, { ok: true, catalog: actions.CATALOG, recentEvents: events?.getRecentEvents?.(20) || [] });
    }
    if (req.method === 'POST' && pathname === '/api/actions') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (!body.action) return sendJson(res, 400, { ok: false, message: 'Falta action' });
      const r = await actions.runAction(body.action, body.params || {}, { doPowerAction, queuePhoneAction, config });
      return sendJson(res, r.ok === false ? 400 : 200, r);
    }
    // ---- Hardware directo: GPU RX 570 (Default / XML) + Corsair iCUE SDK RGB + Modo Apagado Simulado ----
    if (req.method === 'GET' && pathname === '/api/hardware') {
      const [gpuCtl, rgb] = await Promise.all([
        hardware.gpuStatus().catch((e) => ({ ok: false, error: e.message })),
        hardware.rgbStatus().catch((e) => ({ ok: false, error: e.message }))
      ]);
      return sendJson(res, 200, { ok: true, gpu: gpuCtl, rgb, away: !!config.away });
    }
    if (req.method === 'POST' && pathname === '/api/hardware') {
      const body = JSON.parse(await readBody(req) || '{}');
      const act = String(body.action || '');
      let r;
      if (act === 'gpu_default') r = await hardware.gpuSetDefault();
      else if (act === 'gpu_apply') r = await hardware.gpuApplyXml(body.file || hardware.DEFAULT_XML);
      else if (act === 'rgb_off') r = await hardware.rgbOff();
      else if (act === 'rgb_on') r = await hardware.rgbOn();
      else if (act === 'stealth_on') r = { ok: true, message: await doPowerAction('away') };
      else if (act === 'stealth_off') r = { ok: true, message: await doPowerAction('back') };
      else return sendJson(res, 400, { ok: false, message: `Acción de hardware desconocida: ${act}` });
      return sendJson(res, r.ok === false ? 400 : 200, r);
    }
    // ---- Modo Juego: juegos añadidos, Steam, perfil GPU/energía y toast estilo Steam ----
    if (req.method === 'GET' && pathname === '/api/gaming') {
      if (!gaming) return sendJson(res, 501, { ok: false, message: 'Módulo gaming no disponible.' });
      return sendJson(res, 200, {
        ok: true,
        state: typeof getGamingState === 'function' ? getGamingState() : { active: false },
        config: gaming.loadConfig(),
        gpuProfiles: hardware?.listGpuProfiles ? hardware.listGpuProfiles() : [],
        steamInstalled: typeof gaming.findSteamPath === 'function' ? Boolean(gaming.findSteamPath()) : false
      });
    }
    if (req.method === 'POST' && pathname === '/api/gaming') {
      if (!gaming) return sendJson(res, 501, { ok: false, message: 'Módulo gaming no disponible.' });
      const body = JSON.parse(await readBody(req) || '{}');
      const act = String(body.action || '');
      try {
        if (act === 'config') {
          const cfg = gaming.saveConfig(body.config || {});
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'toggle') {
          const cfg = gaming.toggleGame(String(body.id || ''), body.enabled !== false);
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'add') {
          const cfg = gaming.addGame({ name: body.name, process: body.process });
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'remove') {
          const cfg = gaming.removeGame(String(body.id || ''));
          return sendJson(res, 200, { ok: true, config: cfg });
        }
        if (act === 'scan_steam') {
          const r = gaming.scanSteamGames();
          return sendJson(res, r.ok ? 200 : 404, r);
        }
        if (act === 'test_toast') {
          const cfg = gaming.loadConfig();
          const r = gameToast?.show
            ? gameToast.show({ title: '1 mensaje nuevo', subtitle: 'WhatsApp', corner: cfg.toastCorner })
            : { ok: false, message: 'Toast no disponible.' };
          return sendJson(res, r.ok ? 200 : 500, r);
        }
        return sendJson(res, 400, { ok: false, message: `Acción gaming desconocida: ${act}` });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/shell') {
      const body = JSON.parse(await readBody(req, 50000) || '{}');
      const remote = !localDesk;
      // Desde fuera del PC, los comandos peligrosos (borrar recursivo, git push, formatear…) piden confirmación explícita.
      if (remote && authGuard.isDangerousShell(body.command) && body.confirm !== true) {
        authGuard.auditShell({ ip: clientIp, remote, shell: body.shell, command: body.command, cwd: body.cwd, outcome: 'needs_confirm' });
        return sendJson(res, 409, { ok: false, needsConfirm: true, message: 'Ese comando es peligroso y viene de fuera del PC. Reenvíalo con confirmación explícita si de verdad quieres ejecutarlo.' });
      }
      const out = await runShell(body);
      authGuard.auditShell({ ip: clientIp, remote, shell: body.shell, command: body.command, cwd: out.cwd, outcome: out.ok ? 'ok' : `code ${out.code}` });
      return sendJson(res, 200, out);
    }

    return NEXT;
  };
};
