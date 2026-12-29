#!/usr/bin/env node
/**
 * Corvy — Monitor de salud de producción + keep-warm para Render/Vercel (0 tokens).
 * Chequea URLs cada pocos minutos y solo avisa cuando una web/API cambia de estado (up <-> down).
 *
 * Autotest: node src/tools/prod-health.js selftest
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const ROOT = path.join(__dirname, '..', '..');
const CFG_FILE = path.join(ROOT, 'data', 'prod-health.json');
const STATE_FILE = path.join(ROOT, 'data', 'prod-health-state.json');

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeFileAtomic(f, JSON.stringify(obj, null, 2), 'utf8');
};

function defaultConfig() {
  return { enabled: true, keepWarm: false, sites: [] };
}

function loadConfig() {
  const raw = readJson(CFG_FILE, null);
  return raw ? { ...defaultConfig(), ...raw, sites: Array.isArray(raw.sites) ? raw.sites : [] } : defaultConfig();
}

function saveConfig(cfg) {
  writeJson(CFG_FILE, cfg);
  return cfg;
}

function loadState() {
  return readJson(STATE_FILE, { sites: {}, lastCheckAt: null });
}

function saveState(st) {
  writeJson(STATE_FILE, st);
}

async function pingUrl(url, timeoutMs = 10000) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    const ms = Date.now() - t0;
    const up = r.status >= 200 && r.status < 500;
    return { up, status: r.status, ms, error: up ? '' : `HTTP ${r.status}` };
  } catch (e) {
    return { up: false, status: 0, ms: Date.now() - t0, error: e.name === 'TimeoutError' ? 'Timeout' : e.message };
  }
}

function detectTransition(prev, curr) {
  if (!prev) return curr.up ? null : 'down';
  if (prev.up && !curr.up) return 'down';
  if (!prev.up && curr.up) return 'recovered';
  return null;
}

async function checkAll({ forceAll = false } = {}) {
  const cfg = loadConfig();
  if (!cfg.enabled && !forceAll) return { checked: 0, alerts: [], sites: [] };
  const st = loadState();
  const alerts = [];
  const results = [];

  for (const s of cfg.sites) {
    if (!s?.url) continue;
    const id = s.id || s.name || s.url;
    const prev = st.sites[id] || null;
    const r = await pingUrl(s.url);
    const transition = detectTransition(prev, r);
    const entry = {
      id,
      name: s.name || id,
      url: s.url,
      up: r.up,
      status: r.status,
      ms: r.ms,
      error: r.error,
      checkedAt: new Date().toISOString()
    };
    st.sites[id] = entry;
    results.push(entry);

    if (transition === 'down') {
      alerts.push({ kind: 'down', title: `Web/API caída: ${entry.name}`, body: `${entry.url} respondió ${entry.error || entry.status} (${entry.ms} ms).` });
    } else if (transition === 'recovered') {
      alerts.push({ kind: 'recovered', title: `Recuperada: ${entry.name}`, body: `${entry.url} volvió a responder OK (${entry.status} en ${entry.ms} ms).` });
    }
  }

  st.lastCheckAt = new Date().toISOString();
  saveState(st);
  return { checked: results.length, alerts, sites: results };
}

function toggleKeepWarm(flag) {
  const cfg = loadConfig();
  cfg.keepWarm = Boolean(flag);
  saveConfig(cfg);
  return cfg.keepWarm;
}

function getDashboard() {
  const cfg = loadConfig();
  const st = loadState();
  return {
    enabled: cfg.enabled,
    keepWarm: Boolean(cfg.keepWarm),
    lastCheckAt: st.lastCheckAt || null,
    sites: cfg.sites.map((s) => {
      const id = s.id || s.name || s.url;
      const cur = st.sites[id] || {};
      return { id, name: s.name || id, url: s.url, up: cur.up ?? null, status: cur.status ?? null, ms: cur.ms ?? null, error: cur.error || '', checkedAt: cur.checkedAt || null };
    })
  };
}

function selftest() {
  const assert = require('assert');
  assert.strictEqual(detectTransition(null, { up: true }), null);
  assert.strictEqual(detectTransition(null, { up: false }), 'down');
  assert.strictEqual(detectTransition({ up: true }, { up: false }), 'down');
  assert.strictEqual(detectTransition({ up: false }, { up: false }), null);
  assert.strictEqual(detectTransition({ up: false }, { up: true }), 'recovered');
  console.log('OK prod-health.js');
}

module.exports = { CFG_FILE, STATE_FILE, loadConfig, saveConfig, checkAll, toggleKeepWarm, getDashboard, detectTransition };

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'selftest') selftest();
  else if (cmd === 'check') checkAll({ forceAll: true }).then((r) => console.log(JSON.stringify(r, null, 2)));
  else if (cmd === 'status') console.log(JSON.stringify(getDashboard(), null, 2));
  else console.log('Uso: node src/tools/prod-health.js selftest | check | status');
}
