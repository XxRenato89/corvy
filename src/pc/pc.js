#!/usr/bin/env node
/**
 * Corvy — Estado del PC en texto compacto, para que la IA no gaste pasos armando PowerShell.
 *   node src/pc.js            todo (sistema + GPU + procesos)
 *   node src/pc.js sys|gpu|top
 */
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const gpu = require('./gpu');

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

function top() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command',
      "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 | ForEach-Object { '{0} (pid {1}) {2} MB' -f $_.ProcessName, $_.Id, [math]::Round($_.WorkingSet64/1MB) }"],
    { windowsHide: true, timeout: 15000 }, (err, out) => resolve(`Procesos con más RAM: ${String(out || '').trim().split(/\r?\n/).join(' · ')}`));
  });
}

(async () => {
  const what = process.argv[2] || 'all';
  const parts = [];
  if (what === 'sys' || what === 'all') parts.push(await sys());
  if (what === 'gpu' || what === 'all') parts.push(`GPU: ${gpu.describe(await gpu.once())}`);
  if (what === 'top' || what === 'all') parts.push(await top());
  console.log(parts.join('\n') || 'Uso: node src/pc.js [sys|gpu|top]');
  process.exit(0);
})();
