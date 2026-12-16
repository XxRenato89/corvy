#!/usr/bin/env node
/**
 * Corvy (Secret Corvy) — Auditor de archivos .env sin exponer secretos (0 tokens).
 * Compara .env.example vs .env, reporta claves faltantes o vacías y verifica si algún .env está en git.
 *
 *   node src/tools/env-doctor.js check <carpeta>
 *   node src/tools/env-doctor.js selftest
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function parseEnvKeys(text) {
  const map = new Map();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const val = m[2].replace(/^["']|["']$/g, '').trim();
    map.set(m[1], Boolean(val));
  }
  return map;
}

function checkDir(dir) {
  const root = path.resolve(dir || process.cwd());
  const exampleFile = ['.env.example', '.env.sample', '.env.template'].map((f) => path.join(root, f)).find((p) => fs.existsSync(p)) || null;
  const envFile = ['.env', '.env.local'].map((f) => path.join(root, f)).find((p) => fs.existsSync(p)) || null;

  const missing = [];
  const empty = [];
  const extra = [];

  const exKeys = exampleFile ? parseEnvKeys(fs.readFileSync(exampleFile, 'utf8')) : new Map();
  const envKeys = envFile ? parseEnvKeys(fs.readFileSync(envFile, 'utf8')) : new Map();

  for (const k of exKeys.keys()) {
    if (!envKeys.has(k)) missing.push(k);
    else if (!envKeys.get(k)) empty.push(k);
  }
  for (const [k, hasVal] of envKeys.entries()) {
    if (!hasVal && !empty.includes(k)) empty.push(k);
    if (exampleFile && !exKeys.has(k)) extra.push(k);
  }

  let trackedEnv = [];
  try {
    const out = execFileSync('git', ['ls-files', '--', '*.env*', '.env*'], { cwd: root, timeout: 3000, encoding: 'utf8', windowsHide: true });
    trackedEnv = out.split(/\r?\n/).map((s) => s.trim()).filter((f) => f && !/example|sample|template/i.test(f));
  } catch {}

  return {
    ok: missing.length === 0 && trackedEnv.length === 0,
    dir: root,
    exampleFile: exampleFile ? path.basename(exampleFile) : null,
    envFile: envFile ? path.basename(envFile) : null,
    missing,
    empty,
    extra,
    trackedEnv
  };
}

function selftest() {
  const assert = require('assert');
  const m = parseEnvKeys('# comment\nAPI_KEY=secret123\nEMPTY_VAR=\nexport PORT="3000"\n');
  assert.strictEqual(m.get('API_KEY'), true);
  assert.strictEqual(m.get('EMPTY_VAR'), false);
  assert.strictEqual(m.get('PORT'), true);
  console.log('OK env-doctor.js');
}

module.exports = { parseEnvKeys, checkDir };

if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'selftest') selftest();
  else if (cmd === 'check') {
    const r = checkDir(process.argv[3]);
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.trackedEnv.length ? 1 : 0);
  } else console.log('Uso: node src/tools/env-doctor.js check <carpeta> | selftest');
}
