/**
 * Corvy — Ejecuta un script de Python con sus librerías, sin instalar nada en el Python del usuario:
 * uv las descarga una vez a su caché y las reutiliza. Sin uv, usa el Python del PC si ya las tiene.
 * Autotest: node src/lib/python.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawnSync } = require('child_process');

const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

let uvBin;
function findUv() {
  if (uvBin !== undefined) return uvBin;
  const dirs = [...String(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), path.join(local, 'Microsoft', 'WinGet', 'Links')];
  const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try { dirs.push(...fs.readdirSync(packages).filter((n) => /^astral-sh\.uv_/i.test(n)).map((n) => path.join(packages, n))); } catch {}
  uvBin = dirs.filter(Boolean).map((d) => path.join(d.replace(/"/g, ''), process.platform === 'win32' ? 'uv.exe' : 'uv')).find((f) => fs.existsSync(f)) || null;
  return uvBin;
}

/** Comando para correr el script: { bin, args }. modules: nombres para importar, para saber si el Python del PC ya los tiene. */
function pythonCommand(script, args = [], { deps = [], modules = [], python = 'python' } = {}) {
  const has = (bin) => spawnSync(bin, ['-c', `import ${modules.join(', ')}`], { windowsHide: true, timeout: 30000 }).status === 0;
  if (python !== 'python' && modules.length && has(python)) return { bin: python, args: [script, ...args] };
  const uv = findUv();
  if (uv) return { bin: uv, args: ['run', '--no-project', '--quiet', '--python', '3.12', ...deps.flatMap((d) => ['--with', d]), 'python', script, ...args] };
  if (!modules.length || has('python')) return { bin: 'python', args: [script, ...args] };
  throw new Error(`Falta Python con ${deps.join(', ')}. Se resuelve instalando uv: winget install astral-sh.uv`);
}

/** Corre el script y entrega lo que imprimió. Los errores salen con la última línea, sin el rastro completo. */
function runPython(script, args = [], { timeout = 300000, ...opts } = {}) {
  return new Promise((resolve, reject) => {
    let cmd;
    try { cmd = pythonCommand(script, args, opts); } catch (e) { return reject(e); }
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONWARNINGS: 'ignore' };
    execFile(cmd.bin, cmd.args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, env }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout).trim());
      const last = String(stderr || err.message).trim().split(/\r?\n/).filter(Boolean).pop() || err.message;
      reject(new Error(err.killed ? 'Se demoró demasiado y lo detuve.' : last.replace(/^(?:\w+Error|SystemExit): /, '')));
    });
  });
}

module.exports = { findUv, pythonCommand, runPython };

if (require.main === module) {
  const assert = require('assert');
  if (findUv()) {
    const c = pythonCommand('a.py', ['x'], { deps: ['pillow'], modules: ['PIL'] });
    assert.ok(c.bin === findUv() && c.args.includes('--with') && c.args.slice(-2).join() === 'a.py,x');
  }
  assert.deepStrictEqual(pythonCommand('a.py', [], { modules: ['json'], python: process.platform === 'win32' ? 'python.exe' : 'python3' }).args, ['a.py'], 'si el Python configurado ya sirve, se usa');
  console.log('OK python.js');
}
