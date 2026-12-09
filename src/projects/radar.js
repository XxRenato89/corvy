#!/usr/bin/env node
/**
 * Corvy — Radar de estado por proyecto en tiempo real (0 tokens).
 * Consolida repositorios git locales (rama, último commit, archivos sin commit),
 * servidores locales activos (serve.js), puertos de desarrollo escuchando (port-ctl.js)
 * y estado de producción (prod-health.js).
 *
 * Uso:
 *   node src/projects/radar.js [json|selftest]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const serve = require('../tools/serve');
const portCtl = require('../tools/port-ctl');
const prodHealth = require('../tools/prod-health');

const DEV_PORT_RE = /^(300\d|301\d|400\d|4173|432\d|500\d|517\d|5432|6379|800\d|808\d|8888|900\d|1900\d)$/;

function gitInfo(dir) {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%h|%cr|%s'], {
      cwd: dir, encoding: 'utf8', timeout: 2500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: dir, encoding: 'utf8', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    const statusRaw = execFileSync('git', ['status', '--porcelain'], {
      cwd: dir, encoding: 'utf8', timeout: 2500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
    const dirty = statusRaw.split(/\r?\n/).filter(Boolean).length;
    const [hash = '', when = '', subject = ''] = out.split('|');
    return { branch, hash, when, subject: subject.slice(0, 90), dirty };
  } catch {
    return null;
  }
}

function scanRepos(roots = [], maxRepos = 16) {
  const seen = new Set();
  const repos = [];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    const absRoot = path.resolve(root);
    const checkDir = (dir) => {
      if (seen.has(dir) || repos.length >= maxRepos) return;
      if (!fs.existsSync(path.join(dir, '.git'))) return;
      seen.add(dir);
      const info = gitInfo(dir);
      if (info) repos.push({ name: path.basename(dir), dir, ...info });
    };
    checkDir(absRoot);
    let entries = [];
    try { entries = fs.readdirSync(absRoot, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      checkDir(path.join(absRoot, e.name));
    }
  }
  return repos;
}

async function snapshot({ projectsDirs = [] } = {}) {
  const repos = scanRepos(projectsDirs);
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
    for (const r of snap.repos.slice(0, 10)) {
      lines.push(`  - ${r.name} [${r.branch}${r.dirty ? ` · ${r.dirty} cambios` : ''}]: ${r.subject || r.hash} (${r.when})`);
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
      const repos = scanRepos([path.join(__dirname, '..', '..')], 2);
      assert.ok(Array.isArray(repos));
      console.log('OK radar.js');
      return;
    }
    const os = require('os');
    const s = await snapshot({ projectsDirs: [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Proyectos')] });
    console.log(cmd === 'json' ? JSON.stringify(s, null, 2) : formatSummary(s));
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
