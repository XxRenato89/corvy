#!/usr/bin/env node
/**
 * Corvy — Radar de estado por proyecto en tiempo real (0 tokens).
 * Consolida repositorios git locales (rama, último commit, archivos sin commit),
 * servidores locales activos (serve.js), puertos de desarrollo escuchando (port-ctl.js)
 * y estado de producción (prod-health.js).
 *
 * Uso:
 *   node src/projects/radar.js [ver|json|selftest]
 */
const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { promisify } = require('util');

const execFileP = promisify(execFile);

const serve = require('../tools/serve');
const portCtl = require('../tools/port-ctl');
const prodHealth = require('../tools/prod-health');

const DEV_PORT_RE = /^(300\d|301\d|400\d|4173|432\d|500\d|517\d|5432|6379|800\d|808\d|8888|900\d|1900\d)$/;

const git = async (dir, args) => (await execFileP('git', args, { cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true })).stdout;

async function gitInfo(dir) {
  try {
    const [log, status] = await Promise.all([
      git(dir, ['log', '-1', '--format=%h|%cr|%s']),
      git(dir, ['status', '--porcelain=v2', '--branch'])
    ]);
    const lines = status.split(/\r?\n/).filter(Boolean);
    const branch = (status.match(/^# branch\.head (.+)$/m) || [])[1] || '';
    // Commits sin subir; null si la rama no tiene remoto (no se puede saber).
    const ab = status.match(/^# branch\.ab \+(\d+)/m);
    const [hash = '', when = '', ...rest] = log.trim().split('|');
    return { branch, hash, when, subject: rest.join('|').slice(0, 90), dirty: lines.filter((l) => !l.startsWith('# ')).length, ahead: ab ? Number(ab[1]) : null };
  } catch {
    return null;
  }
}

// En paralelo y sin bloquear: el panel también lo llama.
async function scanRepos(roots = [], maxRepos = 16) {
  const seen = new Set();
  const dirs = [];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    const absRoot = path.resolve(root);
    const checkDir = (dir) => {
      if (seen.has(dir) || dirs.length >= maxRepos) return;
      if (!fs.existsSync(path.join(dir, '.git'))) return;
      seen.add(dir);
      dirs.push(dir);
    };
    checkDir(absRoot);
    let entries = [];
    try { entries = fs.readdirSync(absRoot, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const dir = path.join(absRoot, e.name);
      checkDir(dir);
      if (fs.existsSync(path.join(dir, '.git'))) continue;
      // Carpeta que agrupa proyectos ("Clientes/MiApp"): un nivel más.
      let subs = [];
      try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
      for (const s of subs) if (s.isDirectory() && !s.name.startsWith('.') && s.name !== 'node_modules') checkDir(path.join(dir, s.name));
    }
  }
  const infos = await Promise.all(dirs.map(gitInfo));
  return dirs.map((dir, i) => infos[i] && { name: path.basename(dir), dir, ...infos[i] }).filter(Boolean);
}

async function snapshot({ projectsDirs = [] } = {}) {
  const repos = await scanRepos(projectsDirs);
  let servers = [];
  try {
    servers = typeof serve.list === 'function' ? (await serve.list()) : [];
  } catch {}
  let ports = [];
  try {
    const all = typeof portCtl.listPorts === 'function' ? (await portCtl.listPorts()) : [];
    ports = (Array.isArray(all) ? all : []).filter((p) => DEV_PORT_RE.test(String(p.port || p.localPort || ''))).slice(0, 20);
  } catch {}
  let prod = [];
  try {
    const st = typeof prodHealth.loadState === 'function' ? prodHealth.loadState() : {};
    prod = Object.entries(st || {}).map(([url, v]) => ({ url, ok: Boolean(v?.ok), status: v?.status || 0, ms: v?.ms || 0, checkedAt: v?.checkedAt || '' }));
  } catch {}

  return {
    at: new Date().toISOString(),
    repos,
    servers,
    ports,
    prod
  };
}

function formatSummary(snap) {
  const lines = ['Radar de proyectos en tiempo real:'];
  if (snap.servers?.length) {
    lines.push('• Servidores locales activos:');
    for (const s of snap.servers) lines.push(`  - ${s.name || s.dir}: ${s.url || `puerto ${s.port}`} (${s.status || 'activo'})`);
  }
  if (snap.ports?.length) {
    lines.push(`• Puertos dev escuchando: ${snap.ports.map((p) => `${p.port || p.localPort}${p.process ? ` (${p.process})` : ''}`).join(', ')}`);
  }
  if (snap.repos?.length) {
    lines.push('• Repositorios:');
    for (const r of snap.repos.slice(0, 16)) {
      lines.push(`  - ${r.name} [${r.branch}${r.dirty ? ` · ${r.dirty} cambios` : ''}${r.ahead ? ` · ${r.ahead} sin subir` : r.ahead === null ? ' · sin remoto' : ''}]: ${r.subject || r.hash} (${r.when})`);
    }
  }
  if (snap.prod?.length) {
    lines.push('• Producción:');
    for (const p of snap.prod) lines.push(`  - ${p.url}: ${p.ok ? `OK (${p.ms} ms)` : `CAÍDO (${p.status})`}`);
  }
  return lines.join('\n');
}

const RADAR_RE = /\b(radar(\s+de\s+proyectos)?|qu[eé]\s+(proyectos?|servidores?|puertos?)\s+(est[aá]n|tengo)\s+(corriendo|levantados?|activos?)|estado\s+de\s+(mis\s+)?proyectos)\b/i;
const matchIntent = (text) => {
  const t = String(text || '').trim();
  return t.length <= 120 && RADAR_RE.test(t) ? { type: 'radar' } : null;
};

module.exports = { snapshot, formatSummary, scanRepos, matchIntent };

if (require.main === module) {
  const cmd = process.argv[2] || 'selftest';
  (async () => {
    if (cmd === 'selftest') {
      const assert = require('assert');
      assert.ok(matchIntent('muéstrame el radar de proyectos'));
      assert.ok(matchIntent('qué servidores están corriendo'));
      assert.strictEqual(matchIntent('hola corvy'), null);
      const repos = await scanRepos([path.join(__dirname, '..', '..')], 2);
      assert.ok(Array.isArray(repos));
      const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-radar-'));
      try {
        const nested = path.join(tmp, 'Clientes', 'MiApp');
        fs.mkdirSync(nested, { recursive: true });
        const run = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=', ...a], { cwd: nested, windowsHide: true, stdio: 'ignore' });
        run('init'); run('commit', '--allow-empty', '-m', 'uno | dos');
        const [r] = await scanRepos([tmp]);
        assert.strictEqual(r.name, 'MiApp', 'encuentra proyectos dentro de una carpeta que los agrupa');
        assert.strictEqual(r.subject, 'uno | dos');
        assert.strictEqual(r.ahead, null);
        assert.match(formatSummary({ repos: [{ ...r, ahead: 2 }] }), /2 sin subir/);
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      console.log('OK radar.js');
      return;
    }
    const os = require('os');
    const s = await snapshot({ projectsDirs: [path.join(os.homedir(), 'Desktop', 'Proyectos'), path.join(os.homedir(), 'Proyectos'), path.join(os.homedir(), 'Desktop')] });
    console.log(cmd === 'json' ? JSON.stringify(s, null, 2) : formatSummary(s));
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
