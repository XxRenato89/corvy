/**
 * Corvy — Apagar o encender cada monitor por separado (la lógica de Windows vive en monitors.ps1).
 * Autotest: node src/pc/monitors.js
 */
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = path.join(__dirname, 'monitors.ps1');

function parseResult(stdout) {
  const line = String(stdout || '').trim().split(/\r?\n/).pop();
  try { return JSON.parse(line); } catch { return { ok: false, message: 'No pude leer la respuesta de los monitores.' }; }
}

function call(args) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], { windowsHide: true, timeout: 20000 }, (_err, stdout) => resolve(parseResult(stdout)));
  });
}

const status = () => call(['-Action', 'status']);

function set(id, on) {
  const n = Number(id);
  if (n !== 1 && n !== 2) return Promise.resolve({ ok: false, message: 'Solo existen el monitor 1 y el 2.' });
  return call(['-Action', on ? 'on' : 'off', '-Id', String(n)]);
}

module.exports = { status, set, parseResult };

if (require.main === module) {
  const assert = require('assert');
  assert.deepStrictEqual(parseResult('aviso\n{"ok":true,"message":"Listo"}'), { ok: true, message: 'Listo' });
  assert.strictEqual(parseResult('').ok, false);
  set(3, false).then((r) => {
    assert.strictEqual(r.ok, false, 'un monitor inexistente no llega a Windows');
    console.log('OK monitors.js');
  });
}
