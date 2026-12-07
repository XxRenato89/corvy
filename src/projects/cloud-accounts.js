#!/usr/bin/env node
/**
 * Corvy — Mapa de cuentas Cloud por proyecto (0 tokens, sin claves).
 * Evita mezclar cuenta personal con cuentas de proyectos/clientes en Expo, Render, Vercel o GitHub.
 *
 * Autotest: node src/projects/cloud-accounts.js selftest
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FILE = path.join(ROOT, 'data', 'projects-accounts.json');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}

function forProject(name) {
  const target = norm(name);
  if (!target) return null;
  const map = load();
  for (const [k, v] of Object.entries(map)) {
    const kn = norm(k);
    if (kn && (target === kn || target.includes(kn) || kn.includes(target))) {
      return { project: k, ...v };
    }
  }
  return null;
}

function promptSummary() {
  const entries = Object.entries(load());
  if (!entries.length) return '';
  return entries.map(([proj, accs]) => {
    const list = Object.entries(accs).map(([k, v]) => `${k}=${v}`).join(', ');
    return `${proj} (${list})`;
  }).join('; ');
}

function selftest() {
  const assert = require('assert');
  assert.strictEqual(norm('MiProyecto'), 'miproyecto');
  assert.strictEqual(typeof promptSummary(), 'string');
  console.log('OK cloud-accounts.js');
}

module.exports = { FILE, load, forProject, promptSummary };

if (require.main === module) {
  if (process.argv[2] === 'selftest') selftest();
  else console.log(JSON.stringify(load(), null, 2));
}
