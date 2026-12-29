/** Corvy — Servidor. Lo que se enciende al arrancar y se apaga al salir. */
const agy = require('../../ai/agy');
const opencode = require('../../ai/opencode');
const gpu = require('../../pc/gpu');
const pcDaemon = require('../../pc/pc-daemon');
const pcCache = require('../../pc/pc-cache');

module.exports = (core) => {
  const { meetingManager, gamingTracker, refreshEngines, browserBridge, isLight, gamingTimer, dlWatcher, voice } = core;

  // Vigilante automático de Videos: detecta grabaciones nuevas de reuniones (OBS / Game Bar) y las transcribe y resume.
  const videosWatcher = meetingManager.startVideosWatcher({ isBusy: () => gamingTracker.snapshot().active });
  refreshEngines().catch(() => {});
  pcDaemon.startResident().catch(() => {});
  pcCache.startLivePolling({ intervalMs: 1500 });
  pcCache.indexApps().catch(() => {});
  // Solo con la extensión ya conectada: exec() abriría el navegador si no lo está.
  pcCache.setBrowserTabsProvider(() => (browserBridge.status().connected ? browserBridge.exec('tabs', {}, 3000).catch(() => []) : []));
  pcCache.setBrowserTabCloser((tabId) => {
    if (!browserBridge.status().connected) throw new Error('Sin navegador conectado.');
    return browserBridge.exec('close', { tabId }, 5000);
  });

  setInterval(() => { if (!isLight()) refreshEngines().catch(() => {}); }, 30 * 60 * 1000);
  // Modelos de respaldo que estaban fallando: se vuelven a probar cada 3 h (ver opencode.recheck).
  setInterval(() => { if (!isLight()) opencode.recheck().catch(() => {}); }, 3 * 60 * 60 * 1000);
  process.on('exit', () => { clearInterval(gamingTimer); dlWatcher?.stop(); videosWatcher?.stop(); agy.shutdown(); gpu.stop(); pcCache.stopLivePolling(); voice.shutdown(); pcDaemon.shutdown(); });
};
