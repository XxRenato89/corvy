/**
 * Corvy — Telemetría de GPU. Un PowerShell persistente (gpu-sampler.ps1) muestrea cada 2 s mientras
 * el panel lee; tras 90 s sin lecturas se apaga, o baja a una muestra cada 30 s si hay alertas activas.
 * Uso: const gpu = require('./gpu'); gpu.latest(); gpu.history(); gpu.once()
 * Autotest: node src/gpu.js
 */
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');

const SAMPLER = path.join(__dirname, 'gpu-sampler.ps1');
const LHM_DLL = path.join(__dirname, '..', '..', 'tools', 'LibreHardwareMonitor', 'LibreHardwareMonitorLib.dll');
const HISTORY_MAX = 150; // ~5 min a 2 s
const IDLE_STOP_MS = 90000;
const FAST_S = 2;
const ALERT_ONLY_S = 30; // leer los contadores de GPU cada 2 s cuesta un tercio de núcleo

let proc = null;
let procInterval = 0;
let last = null;
let lastRead = 0;
let keepAlive = false;
let gpuAvailable = null; // null = aún no comprobado, true/false tras la primera muestra
const hist = [];
const listeners = new Set();

function trim(sample) {
  // Solo motores con actividad y los principales: el resto es ruido para la UI.
  const engines = Object.fromEntries(Object.entries(sample.engines || {}).filter(([k, v]) => v > 0 || ['3d', 'videodecode', 'videoencode', 'copy'].includes(k)));
  return { ...sample, engines };
}

function start(interval = FAST_S) {
  if (gpuAvailable === false) return;
  if (proc && procInterval === interval) return;
  stop();
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SAMPLER, '-Interval', String(interval)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  proc = child;
  procInterval = interval;
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.available === false || !parsed.name) {
          gpuAvailable = false;
          last = null;
          stop();
          return;
        }
        gpuAvailable = true;
        last = trim(parsed);
        hist.push({ t: last.t, load: last.load, tempC: last.tempC ?? null, vram: last.vramUsedMb });
        if (hist.length > HISTORY_MAX) hist.shift();
        for (const fn of listeners) { try { fn(last); } catch {} }
      } catch {}
    }
  });
  child.on('exit', () => { if (proc === child) proc = null; });
}

function stop() { try { proc?.kill(); } catch {} proc = null; }

setInterval(() => {
  if (!proc || procInterval !== FAST_S || Date.now() - lastRead <= IDLE_STOP_MS) return;
  if (keepAlive) start(ALERT_ONLY_S);
  else stop();
}, 15000).unref();

function touch() { lastRead = Date.now(); start(); }

// Última muestra (arranca el muestreador si estaba apagado; la primera tarda ~5 s).
function latest() { touch(); return last; }
function history() { touch(); return hist.slice(); }

// Una lectura puntual para CLI / respuestas instantáneas cuando no hay muestreador vivo.
function once() {
  if (last && Date.now() - last.t < 10000) return Promise.resolve(last);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SAMPLER, '-Once'], { windowsHide: true, timeout: 30000 }, (err, out) => {
      try { resolve(trim(JSON.parse(String(out).trim().split('\n').pop()))); } catch { resolve(null); }
    });
  });
}

// Alertas: cb(texto) cuando la temperatura pasa el umbral (máx. una cada 30 min).
function watch(getThreshold, cb) {
  let lastAlert = 0;
  listeners.add((s) => {
    const limit = Number(getThreshold()) || 0;
    if (!limit || s.tempC == null) return;
    if (s.tempC >= limit && Date.now() - lastAlert > 30 * 60000) {
      lastAlert = Date.now();
      const who = s.top?.[0] ? ` (lo que más la usa: ${s.top[0].name})` : '';
      cb(`🌡 GPU a ${s.tempC} °C, sobre tu límite de ${limit} °C. Uso ${s.load}%${who}.`);
    }
  });
  const sync = () => { keepAlive = Number(getThreshold()) > 0 && hasSensors(); if (keepAlive && !proc) start(ALERT_ONLY_S); };
  sync();
  setInterval(sync, 60000).unref();
}

const hasSensors = () => fs.existsSync(LHM_DLL);
const isAvailable = () => gpuAvailable !== false;

function describe(s) {
  if (!s) return 'No pude leer la GPU.';
  const parts = [`${s.name}: uso ${s.load}%`, `VRAM ${(s.vramUsedMb / 1024).toFixed(1)}/${(s.vramTotalMb / 1024).toFixed(0)} GB`];
  if (s.tempC != null) parts.push(`${s.tempC} °C${s.hotspotC != null ? ` (hotspot ${s.hotspotC} °C)` : ''}`);
  if (s.fanRpm != null) parts.push(`ventilador ${Math.round(s.fanRpm)} RPM${s.fanPct != null ? ` (${Math.round(s.fanPct)}%)` : ''}`);
  if (s.coreMhz != null) parts.push(`núcleo ${Math.round(s.coreMhz)} MHz`);
  if (s.powerW != null) parts.push(`${s.powerW} W`);
  if (s.top?.length) parts.push(`la usa: ${s.top.slice(0, 3).map((p) => `${p.name} ${p.pct}%`).join(', ')}`);
  if (!s.sensors) parts.push('(temperatura y ventilador: falta LibreHardwareMonitor)');
  return parts.join(' · ');
}

module.exports = { latest, history, once, watch, describe, hasSensors, isAvailable, stop, LHM_DLL };

if (require.main === module) {
  const assert = require('assert');
  const s = trim({ name: 'RX', load: 50, engines: { '3d': 50, 'security 0': 0, copy: 0 }, vramUsedMb: 2048, vramTotalMb: 8192, top: [{ name: 'game', pct: 50 }], sensors: true, tempC: 70, fanRpm: 1500.4 });
  assert.deepStrictEqual(Object.keys(s.engines), ['3d', 'copy']);
  assert.ok(/70 °C/.test(describe(s)) && /1500 RPM/.test(describe(s)) && /game 50%/.test(describe(s)));
  assert.ok(/falta LibreHardwareMonitor/.test(describe({ ...s, sensors: false, tempC: undefined })));
  once().then((r) => { console.log(describe(r)); console.log('OK gpu.js'); process.exit(0); });
}
