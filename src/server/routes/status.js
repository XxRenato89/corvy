/** Corvy — Rutas del panel. Estado general, uso, cuota, producción y nube. */
const fs = require('fs');
const os = require('os');
const uiPrefs = require('../../ui-prefs');
const tailscale = require('../../pc/tailscale');
const profile = require('../../ai/profile');
const prodHealth = require('../../tools/prod-health');
const { getAppVersion, lanAddress } = require('../panel/system');
const { signToken } = require('../panel/auth');
const { isAllowedPath } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const {
    config, PROYECTOS_DIR, ROOT_SHORTCUTS, ENGINE_LABELS, agy, engineLabel, getUsageSnapshot, getPlans,
    notify, scanAppsAndLinks, queue, taskQueue, activeTasks, toolbox, brain, sendJson, readBody,
    getTunnelUrl, getGamingState, getPerfState, meetingManager
  } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/tunnel') {
      const tUrl = typeof getTunnelUrl === 'function' ? getTunnelUrl() : null;
      const tailscaleIp = await tailscale.ip();
      const lanIp = lanAddress();
      return sendJson(res, 200, {
        ok: true,
        tunnelUrl: tUrl,
        tailscaleUrl: tailscaleIp ? `http://${tailscaleIp}:4322` : null,
        lanUrl: lanIp ? `http://${lanIp}:4322` : null,
        token: config.panelToken
      });
    }
    if (req.method === 'GET' && pathname === '/api/status') {
      const [usage, plans] = await Promise.all([getUsageSnapshot(), getPlans().catch(() => [])]);
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      let diskFreeGb = 0;
      let diskTotalGb = 0;
      try {
        const s = fs.statfsSync('C:');
        diskTotalGb = Math.round((s.bsize * s.blocks) / (1024 ** 3));
        diskFreeGb = Math.round((s.bsize * s.bfree) / (1024 ** 3));
      } catch {}
      return sendJson(res, 200, {
        ...usage,
        ownerName: config.ownerName || '',
        features: profile.features(config),
        ui: uiPrefs.load(),
        queued: taskQueue.length,
        maxParallel: queue?.maxParallel || 2,
        activeTasks: [...activeTasks].map((t) => ({ id: t.id, title: t.title, engine: t.engine, chatId: t.chatId || null })),
        queuedTasks: taskQueue.map((t, i) => ({ id: t.id, title: t.title, engine: t.engine, chatId: t.chatId || null, pos: queue?.positionOf?.(t.id) || i + 1 })),
        model: config.defaultModel,
        modelLabel: engineLabel(config.defaultModel),
        models: ENGINE_LABELS,
        plans,
        away: !!config.away,
        autoEcoMinutes: config.autoEcoMinutes || 0,
        host: os.hostname(),
        uptimeHours: Number((os.uptime() / 3600).toFixed(1)),
        cpuModel: (os.cpus()[0]?.model || 'CPU').replace(/\(R\)|\(TM\)|Processor/g, '').trim(),
        ramUsedGb: Number(((totalMem - freeMem) / (1024 ** 3)).toFixed(1)),
        ramTotalGb: Number((totalMem / (1024 ** 3)).toFixed(1)),
        diskFreeGb,
        diskTotalGb,
        historyCount: brain.historyCount(),
        unread: notify.unread(),
        gaming: typeof getGamingState === 'function' ? getGamingState() : { active: false },
        perf: typeof getPerfState === 'function' ? getPerfState() : { mode: 'normal' },
        meeting: meetingManager ? meetingManager.status() : { recording: false },
        dlToken: config.panelToken ? signToken(config.panelToken) : '',
        appVersion: getAppVersion()
      });
    }
    if (req.method === 'GET' && pathname === '/api/prod-health') {
      return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
    }
    if (req.method === 'POST' && pathname === '/api/prod-health') {
      const body = JSON.parse(await readBody(req) || '{}');
      if (body.action === 'toggle_keep_warm') {
        prodHealth.toggleKeepWarm(body.keepWarm);
        return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
      }
      if (body.action === 'check') {
        await prodHealth.checkAll({ forceAll: true });
        return sendJson(res, 200, { ok: true, ...prodHealth.getDashboard() });
      }
      return sendJson(res, 400, { ok: false, message: 'Acción desconocida.' });
    }
    if (req.method === 'GET' && pathname === '/api/usage') {
      return sendJson(res, 200, { ok: true, ...agy.usageStats() });
    }
    if (req.method === 'GET' && pathname === '/api/usage/week') {
      return sendJson(res, 200, { ok: true, ...agy.usageByWeek() });
    }
    if (req.method === 'GET' && pathname === '/api/quota') {
      const force = urlObj.searchParams.get('refresh') === '1';
      return sendJson(res, 200, { ok: true, ...(await agy.fetchQuota(force)) });
    }
    if (req.method === 'GET' && pathname === '/api/overview') {
      // Al abrir la app solo hace falta la carpeta: no escanear proyectos ni procesos por eso.
      if (urlObj.searchParams.get('lite') === '1') return sendJson(res, 200, { ok: true, projectsDir: PROYECTOS_DIR });
      const [links, runningApps] = await Promise.all([
        Promise.resolve(scanAppsAndLinks()),
        toolbox.getRunningApps().catch(() => [])
      ]);
      let memory = '';
      try { memory = fs.readFileSync(brain.MEMORY_PATH, 'utf8').trim(); } catch {}
      return sendJson(res, 200, {
        ok: true,
        history: brain.recentTurns(20),
        memory,
        routines: brain.loadRoutines(),
        runningApps: Array.isArray(runningApps) ? runningApps : [],
        links,
        roots: ROOT_SHORTCUTS,
        projectsDir: PROYECTOS_DIR
      });
    }
    if (req.method === 'GET' && pathname === '/api/cloud') {
      const links = scanAppsAndLinks();
      const withRender = urlObj.searchParams.get('render') === '1';
      const render = withRender ? await toolbox.getRenderServices() : null;
      return sendJson(res, 200, { ok: true, ...links, render });
    }
    if (req.method === 'POST' && pathname === '/api/deploy') {
      const { dir } = JSON.parse(await readBody(req) || '{}');
      if (!dir || !isAllowedPath(dir, [PROYECTOS_DIR])) {
        return sendJson(res, 400, { ok: false, message: 'Carpeta fuera de Proyectos.' });
      }
      const r = await toolbox.deployVercel(dir);
      return sendJson(res, r.ok ? 200 : 500, r);
    }

    return NEXT;
  };
};
