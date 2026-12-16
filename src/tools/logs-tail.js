#!/usr/bin/env node
/**
 * Corvy (Inspector Corvy) — Extractor limpio y deduplicado de errores en logs (0 tokens).
 * Soporta archivos de log, data/serve-logs y adb logcat *:E (emuladores).
 *
 *   node src/tools/logs-tail.js file <ruta-log> [--limit 25]
 *   node src/tools/logs-tail.js serve [nombre]
 *   node src/tools/logs-tail.js adb [--limit 25]
 *   node src/tools/logs-tail.js selftest
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SERVE_LOGS_DIR = path.join(ROOT, 'data', 'serve-logs');
const ERR_RE = /\b(error|exception|fatal|traceback|failed|econnrefused|eaddrinuse|typeerror|referenceerror|syntaxerror|unhandled|500\b|502\b|503\b)\b/i;

function extractErrors(text, limit = 25) {
  const lines = String(text || '').split(/\r?\n/);
  const counts = new Map();
  const ordered = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || !ERR_RE.test(line)) continue;
    const key = line.replace(/\d{2,4}[-/:]\d{2}[-/:]\d{2,4}[T\s]?\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, '<ts>').slice(0, 140);
    if (!counts.has(key)) {
      counts.set(key, { line: line.slice(0, 260), count: 1 });
      ordered.push(key);
    } else {
      counts.get(key).count++;
    }
  }
  return ordered.slice(-limit).map((k) => counts.get(k));
}

function readServeLogs(nameFilter = '') {
  if (!fs.existsSync(SERVE_LOGS_DIR)) return [];
  const files = fs.readdirSync(SERVE_LOGS_DIR)
    .filter((f) => !nameFilter || f.toLowerCase().includes(nameFilter.toLowerCase()))
    .map((f) => path.join(SERVE_LOGS_DIR, f));
  const out = [];
  for (const f of files) {
    try {
      const txt = fs.readFileSync(f, 'utf8').slice(-40000);
      const errs = extractErrors(txt, 15);
      if (errs.length) out.push({ file: path.basename(f), errors: errs });
    } catch {}
  }
  return out;
}

function readAdbErrors(limit = 25) {
  const emu = require('../pc/emulators');
  const raw = execFileSync('adb', ['logcat', '-d', '-t', '200', '*:E'], { timeout: 6000, encoding: 'utf8', windowsHide: true });
  return { runningEmulators: emu.listRunning(), errors: extractErrors(raw, limit) };
}

function selftest() {
  const assert = require('assert');
  const sample = 'INFO ok\n2026-12-06T10:00:01 Error: ECONNREFUSED 5432\n2026-12-06T10:00:05 Error: ECONNREFUSED 5432\nTypeError: x is undefined\n';
  const res = extractErrors(sample, 10);
  assert.strictEqual(res.length, 2);
  assert.strictEqual(res[0].count, 2);
  console.log('OK logs-tail.js');
}

module.exports = { extractErrors, readServeLogs, readAdbErrors };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'selftest') selftest();
    else if (cmd === 'file') console.log(JSON.stringify(extractErrors(fs.readFileSync(path.resolve(arg), 'utf8').slice(-80000)), null, 2));
    else if (cmd === 'serve') console.log(JSON.stringify(readServeLogs(arg || ''), null, 2));
    else if (cmd === 'adb') console.log(JSON.stringify(readAdbErrors(), null, 2));
    else console.log('Uso: node src/tools/logs-tail.js file <ruta> | serve [nombre] | adb | selftest');
  } catch (e) { console.error('ERROR:', e.message); process.exit(1); }
}
