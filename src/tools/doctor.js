#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import paths from '../paths.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const TAILSCALE_EXE = paths.programs('Tailscale', 'tailscale.exe') || 'tailscale';

async function run(cmd, args, timeout = 3500) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: ROOT,
      timeout,
      windowsHide: true,
    });
    return { ok: true, out: (stdout || stderr || '').trim() };
  } catch (err) {
    return { ok: false, out: (err.stdout || err.stderr || err.message || '').trim() };
  }
}

async function checkCorvyOS() {
  try {
    const res = await fetch('http://127.0.0.1:4322/', { signal: AbortSignal.timeout(2500) });
    return `corvyOS: OK (HTTP ${res.status} en :4322)`;
  } catch {
    return 'corvyOS: CAIDO (no responde en :4322)';
  }
}

async function checkTailscale() {
  const ip = await run(TAILSCALE_EXE, ['ip', '-4'], 2500);
  if (!ip.ok || !ip.out) return 'Tailscale: DESCONECTADO';
  const serve = await run(TAILSCALE_EXE, ['serve', 'status'], 2500);
  const serveOn = serve.ok && /https?:\/\//i.test(serve.out);
  return `Tailscale: OK (${ip.out.split(/\r?\n/)[0]}) | Serve: ${serveOn ? 'ACTIVO' : 'INACTIVO'}`;
}

async function checkBrowser() {
  const res = await run('node', [path.join(ROOT, 'src/browser/browser-ctl.js'), 'tabs'], 3500);
  if (!res.ok) return 'Navegador: DESCONECTADO';
  const count = res.out ? res.out.split(/\r?\n/).filter(Boolean).length : 0;
  return `Navegador: OK (${count} pestañas)`;
}

async function checkServe() {
  const res = await run('node', [path.join(ROOT, 'src/tools/serve.js'), 'status'], 3000);
  if (!res.ok || !res.out || /ninguno|no hay|sin servidores/i.test(res.out)) {
    return 'Servidores locales: ninguno activo';
  }
  const lines = res.out.split(/\r?\n/).filter(Boolean);
  return `Servidores locales: ${lines.length} activo(s) -> ${lines.join(' | ')}`;
}

function checkSystem() {
  const totalGb = (os.totalmem() / 1024 ** 3).toFixed(1);
  const freeGb = (os.freemem() / 1024 ** 3).toFixed(1);
  const usedPct = Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100);
  return `RAM: ${usedPct}% usada (${freeGb} GB libres de ${totalGb} GB)`;
}

async function main() {
  if (process.argv.includes('selftest')) {
    console.log('doctor.js selftest OK');
    return;
  }
  const [corvy, ts, browser, serve] = await Promise.all([
    checkCorvyOS(),
    checkTailscale(),
    checkBrowser(),
    checkServe(),
  ]);
  const sys = checkSystem();
  console.log([corvy, ts, browser, serve, sys].join('\n'));
}

main();
