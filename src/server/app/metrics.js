/** Corvy — Servidor. Estado del PC: CPU, memoria, disco y planes de energía. */
const fs = require('fs');
const os = require('os');
const power = require('../../pc/power');

module.exports = (core) => {
  const { activeTasks } = core;

  function readCpu() {
    let i = 0, t = 0;
    for (const x of os.cpus()) {
      for (const k in x.times) t += x.times[k];
      i += x.times.idle;
    }
    return { at: Date.now(), i, t };
  }

  let cpuMark = null;

  // Con una lectura reciente no hace falta esperar: mide desde ella. Si es vieja, muestrea de nuevo.
  async function sampleCpuPercent(ms = 200) {
    const age = cpuMark ? Date.now() - cpuMark.at : Infinity;
    if (age < ms && cpuMark.pct != null) return cpuMark.pct;
    let from = cpuMark;
    if (age > 30000) {
      from = readCpu();
      await new Promise((r) => setTimeout(r, ms));
    }
    const now = readCpu();
    const total = now.t - from.t;
    now.pct = total > 0 ? Math.min(100, Math.max(0, Math.round(100 * (1 - (now.i - from.i) / total)))) : 0;
    cpuMark = now;
    return now.pct;
  }

  // Datos del PC para respuestas instantáneas (sin IA).
  async function quickSnapshot() {
    const total = os.totalmem();
    const used = total - os.freemem();
    let diskFreeGb = 0;
    let diskTotalGb = 0;
    try { const s = fs.statfsSync('C:'); diskTotalGb = Math.round((s.bsize * s.blocks) / 1024 ** 3); diskFreeGb = Math.round((s.bsize * s.bfree) / 1024 ** 3); } catch {}
    const ip = Object.values(os.networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && n.address.startsWith('100.'))?.address || null;
    return {
      cpuPct: await sampleCpuPercent(200),
      ramUsedGb: Number((used / 1024 ** 3).toFixed(1)),
      ramTotalGb: Number((total / 1024 ** 3).toFixed(1)),
      diskFreeGb, diskTotalGb,
      uptimeHours: Number((os.uptime() / 3600).toFixed(1)),
      ip
    };
  }

  async function getUsageSnapshot() {
    const cpuPct = await sampleCpuPercent(200);
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const ramPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

    let diskPct = 0;
    try {
      const s = fs.statfsSync('C:');
      const total = s.bsize * s.blocks;
      const free = s.bsize * s.bfree;
      diskPct = Math.round(((total - free) / total) * 100);
    } catch {}

    const activeDesc = [...activeTasks].map(t => `#${t.id} ${t.title} (${t.engine})`).join(', ') || 'Libre';
    return { cpuPct, ramPct, diskPct, activeDesc };
  }

  core.plansCache = { at: 0, plans: [] };
  async function getPlans(force = false) {
    if (force || Date.now() - core.plansCache.at > 5 * 60 * 1000) {
      core.plansCache = { at: Date.now(), plans: await power.listPlans() };
    }
    return core.plansCache.plans;
  }

  Object.assign(core, { getPlans, sampleCpuPercent, quickSnapshot, getUsageSnapshot });
};
