/** Corvy — Servidor. Reinicio cuando cambia el código, actualización automática y skills nuevas. */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const agy = require('../../ai/agy');
const gpu = require('../../pc/gpu');

module.exports = (core) => {
  const { DATA_DIR, localVoiceServer, activeTasks, config, isLight, SKILLS_DIRS, syncAgent } = core;

  // Auto-reinicio limpio si cambia algún src/*.js o si se pide desde el panel (evita reiniciar con tareas activas).
  const TRAY_PID_PATH = path.join(DATA_DIR, 'tray.pid');
  let restartPending = false;
  function isTrayAlive() {
    try {
      const pid = Number(fs.readFileSync(TRAY_PID_PATH, 'utf8').trim());
      if (!pid) return false;
      process.kill(pid, 0);
      return true;
    } catch { return false; }
  }

  function doRestartNow(reason) {
    console.log(`Reiniciando Corvy (${reason})...`);
    try { localVoiceServer.close(); } catch {}
    try { core.tunnelState?.proc?.kill(); } catch {}
    agy.shutdown();
    gpu.stop();
    if (!isTrayAlive()) {
      try {
        spawn(process.execPath, [core.entry], { cwd: path.join(__dirname, '..', '..', '..'), detached: true, windowsHide: true, stdio: 'ignore' }).unref();
      } catch {}
    }
    setTimeout(() => process.exit(0), 250);
  }

  function scheduleRestart(reason = 'actualización') {
    if (restartPending) return;
    restartPending = true;
    const check = () => {
      if (activeTasks.size === 0) return doRestartNow(reason);
      setTimeout(check, 1000);
    };
    setTimeout(check, 400);
  }

  const SRC_ROOT = path.join(__dirname, '..', '..');
  const srcMtimes = new Map();
  try {
    const walkSrcJs = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walkSrcJs(full);
        else if (ent.name.endsWith('.js')) srcMtimes.set(path.relative(SRC_ROOT, full), fs.statSync(full).mtimeMs);
      }
    };
    walkSrcJs(SRC_ROOT);
    let watchTimer = null;
    fs.watch(SRC_ROOT, { recursive: true }, (_, name) => {
      if (!name || !name.endsWith('.js')) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        const full = path.join(SRC_ROOT, name);
        try {
          const m = fs.statSync(full).mtimeMs;
          if (srcMtimes.get(name) !== m) {
            srcMtimes.set(name, m);
            scheduleRestart(`cambio en ${name}`);
          }
        } catch {}
      }, 1500);
    });
  } catch {}

  // Actualización automática: un push a main en GitHub se baja solo y Corvy se reinicia al quedar libre.
  require('../auto-update').start({
    enabled: config.autoUpdate !== false,
    isBusy: () => isLight(),
    scheduleRestart
  });

  // Re-sincroniza el agente de agy automáticamente si agregas, editas o quitas cualquier skill.
  let skillWatchTimer = null;
  for (const dir of SKILLS_DIRS) {
    try {
      if (!fs.existsSync(dir)) continue;
      fs.watch(dir, { recursive: true }, () => {
        clearTimeout(skillWatchTimer);
        skillWatchTimer = setTimeout(() => syncAgent(), 1200);
      });
    } catch {}
  }

  Object.assign(core, { scheduleRestart });
};
