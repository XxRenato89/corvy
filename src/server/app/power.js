/** Corvy — Servidor. Energía: planes, modo ausente, pantallas y ahorro automático. */
const power = require('../../pc/power');
const monitors = require('../../pc/monitors');
const gpu = require('../../pc/gpu');
const notify = require('../../notifications/notify');
const hardware = require('../../pc/hardware');

module.exports = (core) => {
  const { getPlans, config, saveConfig, sampleCpuPercent } = core;

  async function doPowerAction(type, value) {
    if (type === 'plan' || type === 'kind') {
      const plans = await getPlans(true);
      const plan = type === 'plan' ? plans.find(p => p.guid === value) : power.findPlan(plans, value);
      if (!plan) return 'No encontré ese plan de energía en este PC.';
      await power.setPlan(plan.guid);
      core.plansCache.at = 0;
      if (config.away) { config.away = null; saveConfig(config); }
      return `Plan de energía activo: ${plan.name}.`;
    }
    if (type === 'away') {
      if (config.away) return 'Ya estás en modo ausente.';
      const auto = value === 'auto';
      const gBefore = await hardware.gpuStatus().catch(() => null);
      const gpuWasCustom = !!(gBefore?.ok && !gBefore.isDefault);
      const [gpuRes, rgbRes, r] = await Promise.all([
        hardware.gpuSetDefault().catch(() => ({ ok: false })),
        hardware.rgbOff().catch(() => ({ ok: false })),
        power.enterAway(true)
      ]);
      core.plansCache.at = 0;
      config.away = { prevGuid: r.prevGuid, auto, gpuWasCustom, rgbTurnedOff: !!rgbRes.ok };
      saveConfig(config);
      const extras = [];
      if (gpuRes.ok) extras.push('GPU en default (Zero RPM)');
      if (rgbRes.ok) extras.push('luces iCUE apagadas');
      return `Modo apagado simulado activo: plan ${r.saver.name}, pantallas apagadas${extras.length ? `, ${extras.join(' y ')}` : ''}.`;
    }
    if (type === 'back') {
      if (!config.away) return 'No estabas en modo ausente.';
      const prevAway = config.away;
      config.away = null;
      saveConfig(config);
      const tasksBack = [];
      if (prevAway.prevGuid) tasksBack.push(power.setPlan(prevAway.prevGuid).catch(() => {}));
      tasksBack.push(hardware.rgbOn().catch(() => ({ ok: false })));
      if (prevAway.gpuWasCustom) tasksBack.push(hardware.gpuApplyXml().catch(() => ({ ok: false })));
      await Promise.all(tasksBack);
      core.plansCache.at = 0;
      const active = (await getPlans(true)).find(p => p.active);
      return `Bienvenido de vuelta. Restaurado: plan ${active ? active.name : 'anterior'}${prevAway.gpuWasCustom ? ', perfil GPU XML' : ''} y luces iCUE.`;
    }
    if (type === 'screenoff') { await power.screenOff(); return 'Pantalla apagada.'; }
    if (type === 'monitor') {
      const r = await monitors.set(value?.id, value?.on === true);
      if (!r.ok) throw new Error(r.message);
      return r.message;
    }
    if (type === 'lock') { await power.lock(); return 'PC bloqueado.'; }
    if (type === 'autoeco') {
      config.autoEcoMinutes = value !== undefined ? Math.max(0, Number(value) || 0) : (config.autoEcoMinutes ? 0 : 60);
      saveConfig(config);
      return config.autoEcoMinutes
        ? `Ahorro automático activado: tras ${config.autoEcoMinutes} min sin actividad ni carga paso a modo apagado simulado (GPU default, ahorro, pantallas e iCUE off) y al volver restauro todo.`
        : 'Ahorro automático desactivado.';
    }
    return 'Acción de energía desconocida.';
  }

  const POWER_ACTIONS = new Set(['plan', 'kind', 'away', 'back', 'screenoff', 'monitor', 'lock', 'autoeco']);

  // Ahorro automático: si el PC lleva autoEcoMinutes sin input NI carga real (CPU/GPU ociosas, sin juego ni reunión),
  // entra en modo apagado simulado; al volver restaura plan, GPU XML y luces iCUE.
  setInterval(async () => {
    try {
      const autoAway = config.away && config.away.auto;
      if (!autoAway && (!config.autoEcoMinutes || config.away)) return;
      const idle = await power.idleSeconds();
      let note = null;
      if (autoAway && idle < 90) {
        note = await doPowerAction('back');
      } else if (!config.away && idle >= config.autoEcoMinutes * 60) {
        const busyGaming = core.gamingTracker.snapshot().active;
        const busyMeet = !!core.meetingManager?.status?.()?.recording;
        if (!busyGaming && !busyMeet) {
          const [cpuPct, gpuSnap] = await Promise.all([
            sampleCpuPercent(200).catch(() => 0),
            gpu.once().catch(() => null)
          ]);
          const gpuLoad = gpuSnap?.load ?? 0;
          if (cpuPct < 20 && gpuLoad < 15) note = await doPowerAction('away', 'auto');
        }
      }
      if (note) notify.add('system', 'Energía', note);
    } catch (e) {
      console.error('Auto-ahorro:', e.message);
    }
  }, 60000);

  Object.assign(core, { doPowerAction, POWER_ACTIONS });
};
