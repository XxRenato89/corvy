#!/usr/bin/env node
/**
 * Corvy — Servidores locales de proyectos que NO mueren con la sesión de Corvy.
 *
 * Problema: un `npm run dev` lanzado desde una sesión de agy muere cuando esa sesión se cierra (Job Object), y el
 * usuario ve "no abre". Este script lo lanza fuera de la sesión (Win32_Process.Create, como Forja y la bandeja) y
 * solo dice ARRIBA cuando la página responde de verdad.
 *
 *   node serve.js up <carpeta> [--port N] [--cmd "npm run dev"]   levanta (o detecta que ya está) y espera la respuesta
 *   node serve.js status [puerto]                                   ARRIBA / CAÍDO de los servidores conocidos
 *   node serve.js down <puerto>                                     apaga el que escucha en ese puerto
 *   node serve.js selftest
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const DATA = path.join(__dirname, '..', '..', 'data');
const REG = path.join(DATA, 'serve.json');
const LOGS = path.join(DATA, 'serve-logs');
const load = () => { try { return JSON.parse(fs.readFileSync(REG, 'utf8')); } catch { return {}; } };
const save = (r) => writeFileAtomic(REG, JSON.stringify(r, null, 2));

async function responds(port) {
  for (const host of ['127.0.0.1', 'localhost']) {
    try {
      const r = await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(4000) });
      if (r.status < 500) return true;
    } catch {}
  }
  return false;
}

// Qué comando y qué puerto usar, mirando el proyecto.
function detect(dir, port, cmd) {
  const pkgFile = path.join(dir, 'package.json');
  if (!cmd && fs.existsSync(pkgFile)) {
    const scripts = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).scripts || {};
    const name = ['dev', 'start', 'serve', 'preview'].find((s) => scripts[s]);
    if (name) {
      cmd = `npm run ${name}`;
      const m = scripts[name].match(/(?:-p|--port)[ =](\d{2,5})/);
      port = port || (m ? Number(m[1]) : /vite/.test(scripts[name]) ? 5173 : 3000);
    }
  }
  if (!cmd && fs.existsSync(path.join(dir, 'index.html'))) {
    port = port || 4399;
    cmd = `python -m http.server ${port} --bind 127.0.0.1`;
  }
  if (!cmd) throw new Error(`No sé cómo levantar ${dir}: no hay package.json con dev/start ni index.html. Usa --cmd.`);
  return { cmd, port: Number(port) || 3000 };
}

function launchDetached(cmd, dir, log) {
  const line = `cmd.exe /d /c "${cmd} > "${log}" 2>&1"`;
  const ps = `$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; `
    + `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${line.replace(/'/g, "''")}'; CurrentDirectory = '${dir.replace(/'/g, "''")}'; ProcessStartupInformation = $si }; $r.ProcessId`;
  return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, encoding: 'utf8' }).trim()) || null;
}

const tail = (file, n = 12) => { try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-n).join('\n'); } catch { return '(sin log)'; } };

async function up(dirArg, { port, cmd, waitS = 120 } = {}) {
  const dir = path.resolve(dirArg);
  if (!fs.existsSync(dir)) throw new Error(`No existe la carpeta ${dir}`);
  const d = detect(dir, port, cmd);
  const url = `http://localhost:${d.port}/`;
  if (await responds(d.port)) return console.log(`YA_ARRIBA ${url} (no lancé otro)`);
  fs.mkdirSync(LOGS, { recursive: true });
  const log = path.join(LOGS, `${d.port}.log`);
  const pid = launchDetached(d.cmd, dir, log);
  const reg = load();
  reg[d.port] = { dir, cmd: d.cmd, pid, log, startedAt: new Date().toISOString() };
  save(reg);
  for (let s = 0; s < waitS; s += 2) {
    if (await responds(d.port)) return console.log(`ARRIBA ${url} · ${d.cmd} · sigue vivo aunque se cierre esta sesión`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(`NO_RESPONDE ${url} tras ${waitS} s. Últimas líneas del log (${log}):\n${tail(log)}`);
  process.exitCode = 1;
}

async function status(only) {
  const reg = load();
  const ports = only ? [only] : Object.keys(reg);
  if (!ports.length) return console.log('No hay servidores registrados.');
  for (const p of ports) console.log(`${(await responds(p)) ? 'ARRIBA' : 'CAÍDO '} http://localhost:${p}/ · ${reg[p]?.dir || '?'}`);
}

// Windows reutiliza los PID: el registrado solo se cierra si ese proceso partió cuando lo lanzamos.
function stillOurs({ pid, startedAt }) {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Math.abs(Date.parse(out.trim()) - Date.parse(startedAt)) < 60000;
  } catch { return false; }
}

/** Puertos registrados de los servidores levantados desde una carpeta o sus subcarpetas. */
function serversOf(dir, reg = load()) {
  const root = path.resolve(dir).toLowerCase();
  return Object.keys(reg).filter((p) => { const d = path.resolve(reg[p].dir || '').toLowerCase(); return d === root || d.startsWith(root + path.sep); });
}

function down(port) {
  // El PID que escucha en el puerto (el de cmd.exe registrado puede ya no ser el padre real).
  const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
  const pids = new Set(out.split(/\r?\n/).filter((l) => new RegExp(`:${port}\\s.*LISTENING`).test(l)).map((l) => l.trim().split(/\s+/).pop()));
  const reg = load();
  if (reg[port]?.pid && stillOurs(reg[port])) pids.add(String(reg[port].pid));
  for (const pid of pids) { try { execFileSync('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {} }
  delete reg[port];
  save(reg);
  console.log(pids.size ? `APAGADO puerto ${port} (pid ${[...pids].join(', ')})` : `Nada escuchaba en el puerto ${port}`);
}

function selftest() {
  const assert = require('assert');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'serve-'));
  writeFileAtomic(path.join(tmp, 'package.json'), JSON.stringify({ scripts: { dev: 'next dev -p 3001' } }));
  assert.deepStrictEqual(detect(tmp), { cmd: 'npm run dev', port: 3001 });
  writeFileAtomic(path.join(tmp, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  assert.deepStrictEqual(detect(tmp), { cmd: 'npm run dev', port: 5173 });
  fs.rmSync(path.join(tmp, 'package.json'));
  fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>x</h1>');
  assert.deepStrictEqual(detect(tmp), { cmd: 'python -m http.server 4399 --bind 127.0.0.1', port: 4399 });
  assert.strictEqual(detect(tmp, 8080).port, 8080);
  fs.rmSync(tmp, { recursive: true, force: true });
  const reg = { 3000: { dir: path.join(tmp, 'App', 'web') }, 3001: { dir: path.join(tmp, 'App2') } };
  assert.deepStrictEqual(serversOf(path.join(tmp, 'app'), reg), ['3000'], 'App2 no es App');
  assert.strictEqual(stillOurs({ pid: process.pid, startedAt: '2020-01-01T00:00:00Z' }), false, 'PID reutilizado');
  console.log('selftest OK');
}

if (require.main === module) {
  const raw = process.argv.slice(2);
  const asJson = raw.includes('--json');
  const args = raw.filter((x) => x !== '--json');
  const cmd = args.shift();
  const opt = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const run = async () => {
    if (cmd === 'selftest') return selftest();
    if (asJson) {
      const lines = [];
      const orig = console.log;
      console.log = (...a) => lines.push(a.join(' '));
      try {
        if (cmd === 'up') { const port = opt('--port'); const c = opt('--cmd'); await up(args[0] || '.', { port, cmd: c }); }
        else if (cmd === 'status') await status(args[0]);
        else if (cmd === 'down') await down(args[0]);
        else throw new Error('Uso: serve.js up|status|down|selftest [--json]');
        orig(JSON.stringify({ ok: true, data: lines.join('\n'), error: null }));
        return;
      } finally {
        console.log = orig;
      }
    }
    if (cmd === 'up') { const port = opt('--port'); const c = opt('--cmd'); return up(args[0] || '.', { port, cmd: c }); }
    if (cmd === 'status') return status(args[0]);
    if (cmd === 'down') return down(args[0]);
    console.log('Uso: serve.js up <carpeta> [--port N] [--cmd "..."] | status [puerto] | down <puerto> | selftest [--json]');
  };
  run().catch((e) => {
    if (asJson) console.log(JSON.stringify({ ok: false, data: null, error: e.message }));
    else console.error('ERROR:', e.message);
    process.exit(1);
  });
}
module.exports = { detect, responds, serversOf };
