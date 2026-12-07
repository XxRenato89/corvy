/**
 * Corvy — Bus de Eventos reactivo (cuando pasa X -> ejecuta Y).
 * Conecta presencia, modo gaming, reuniones y acciones atómicas sin acoplar módulos.
 * Autotest: node src/server/events.js
 */
const { EventEmitter } = require('events');

const bus = new EventEmitter();
const recentEvents = [];

function emitEvent(name, payload = {}) {
  const entry = { name, payload, at: new Date().toISOString() };
  recentEvents.unshift(entry);
  if (recentEvents.length > 30) recentEvents.pop();
  bus.emit(name, payload);
  bus.emit('*', entry);
  return entry;
}

function getRecentEvents(limit = 15) {
  return recentEvents.slice(0, limit);
}

/**
 * Registra las reacciones automáticas por defecto sobre el bus de Corvy.
 */
function registerDefaultHandlers({ brain, notify, gui, doPowerAction, tasks, hardware, getGamingConfig, config = {} } = {}) {
  bus.on('presence:away', async (p = {}) => {
    brain?.logEvent?.('event:presence:away');
    try {
      // Si hay reproducción activa al salir, pausa multimedia sin tocar el volumen.
      if (gui?.sendMediaKey && config.pauseOnAway !== false) {
        await gui.sendMediaKey('play_pause').catch(() => {});
      }
      const openCount = tasks?.open ? tasks.open().length : 0;
      if (openCount > 0 && p.notify !== false) {
        notify?.add?.('system', 'Saliste de casa', `PC protegido. Tienes ${openCount} pendiente(s) abiertos.`);
      }
    } catch {}
  });

  bus.on('presence:home', (p = {}) => {
    brain?.logEvent?.('event:presence:home');
    if (p.notify) notify?.add?.('system', 'Bienvenido de vuelta', 'Se restauró el estado del PC.');
  });

  bus.on('gaming:enter', async (p = {}) => {
    brain?.logEvent?.(`event:gaming:enter:${p.app || 'app'}`);
    const gCfg = typeof getGamingConfig === 'function' ? getGamingConfig() : {};
    // Activa plan de alto rendimiento y perfil GPU si están habilitados.
    if (doPowerAction && gCfg.powerOnGaming !== false && config.highPerfOnGaming !== false) {
      await doPowerAction('kind', 'high').catch(() => {});
    }
    if (hardware?.gpuApplyXml && gCfg.gpuProfile) {
      await hardware.gpuApplyXml(gCfg.gpuProfile).catch(() => {});
    }
  });

  bus.on('gaming:exit', async (p = {}) => {
    brain?.logEvent?.(`event:gaming:exit:${p.app || 'app'}`);
    const gCfg = typeof getGamingConfig === 'function' ? getGamingConfig() : {};
    if (doPowerAction && gCfg.powerOnGaming !== false && config.highPerfOnGaming !== false) {
      await doPowerAction('kind', 'balanced').catch(() => {});
    }
    if (hardware?.gpuSetDefault && gCfg.gpuRestore !== 'none') {
      await hardware.gpuSetDefault().catch(() => {});
    }
  });

  bus.on('meeting:finished', ({ title = 'Reunión', summary = '', tasks: extracted = [] } = {}) => {
    brain?.logEvent?.('event:meeting:finished');
    if (Array.isArray(extracted) && extracted.length && tasks?.add) {
      for (const item of extracted.slice(0, 5)) {
        if (item && String(item).trim()) tasks.add(String(item).trim());
      }
    }
    if (summary) {
      notify?.add?.('system', `Resumen listo: ${title}`, summary.slice(0, 300));
    }
  });
}

module.exports = { bus, emitEvent, getRecentEvents, registerDefaultHandlers };

if (require.main === module) {
  const assert = require('assert');
  let fired = 0;
  bus.once('presence:away', (p) => { if (p.test) fired++; });
  const ev = emitEvent('presence:away', { test: true });
  assert.strictEqual(ev.name, 'presence:away');
  assert.strictEqual(fired, 1);
  assert.ok(getRecentEvents(5).length >= 1);
  console.log('OK events.js');
}
