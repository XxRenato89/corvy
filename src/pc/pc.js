#!/usr/bin/env node
/**
 * Corvy — Estado del PC en texto compacto, para que la IA no gaste pasos armando PowerShell.
 *   node src/pc.js            todo (sistema + GPU + procesos)
 *   node src/pc.js sys|gpu|top
 */
const os = require('os');
const fs = require('fs');
const gpu = require('./gpu');
const pcDaemon = require('./pc-daemon');

function cpuPct(ms = 300) {
  const snap = () => os.cpus().reduce((a, c) => { for (const k in c.times) a.t += c.times[k]; a.i += c.times.idle; return a; }, { i: 0, t: 0 });
  const a = snap();
  return new Promise((r) => setTimeout(() => { const b = snap(); r(Math.round(100 * (1 - (b.i - a.i) / Math.max(1, b.t - a.t)))); }, ms));
}

async function sys() {
  const total = os.totalmem();
  const used = total - os.freemem();
  let disk = '';
  try { const s = fs.statfsSync('C:'); disk = ` · Disco C ${Math.round((s.bsize * s.bfree) / 1024 ** 3)}/${Math.round((s.bsize * s.blocks) / 1024 ** 3)} GB libres`; } catch {}
  return `CPU ${await cpuPct()}% (${os.cpus()[0]?.model.trim()}) · RAM ${(used / 1024 ** 3).toFixed(1)}/${(total / 1024 ** 3).toFixed(1)} GB${disk} · encendido ${(os.uptime() / 3600).toFixed(1)} h`;
}

async function top() {
  try {
    const procs = await pcDaemon.topProcesses(8);
    if (!procs.length) return 'Procesos con más RAM: (sin datos)';
    return `Procesos con más RAM: ${procs.map((p) => `${p.process} (pid ${p.pid}) ${p.ramMB} MB`).join(' · ')}`;
  } catch {
    return 'Procesos con más RAM: (error consultando daemon)';
  }
}

(async () => {
  const what = process.argv[2] || 'all';
  const parts = [];
  if (what === 'sys' || what === 'all') parts.push(await sys());
  if (what === 'gpu' || what === 'all') parts.push(`GPU: ${gpu.describe(await gpu.once())}`);
  if (what === 'top' || what === 'all') parts.push(await top());
  console.log(parts.join('\n') || 'Uso: node src/pc.js [sys|gpu|top]');
  pcDaemon.shutdown();
  process.exit(0);
})();
