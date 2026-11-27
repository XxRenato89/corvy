/**
 * Corvy — Tailscale: la red privada que conecta el teléfono con este PC desde cualquier lugar.
 *   status()  { installed, state: 'Running'|'NeedsLogin'|'Stopped'|..., ip, name, phones }
 *   install() lo instala con winget (fuente oficial). Windows puede pedir permiso de administrador.
 *   login()   inicia el enlace de la cuenta y devuelve la URL que el usuario abre para entrar.
 * Autotest: node src/pc/tailscale.js
 */
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WIN_BIN = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
const bin = () => (fs.existsSync(WIN_BIN) ? WIN_BIN : 'tailscale');

const run = (file, args, timeout = 8000) => new Promise((resolve) => {
  execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
  });
});

/** Convierte la salida de `tailscale status --json` en lo que el panel necesita. */
function parseStatus(json) {
  let d;
  try { d = JSON.parse(json); } catch { return null; }
  const peers = Object.values(d.Peer || {});
  return {
    installed: true,
    state: d.BackendState || 'Unknown',
    ip: (d.Self?.TailscaleIPs || []).find((ip) => ip.includes('.')) || null,
    name: (d.Self?.DNSName || '').replace(/\.$/, '') || null,
    authUrl: d.AuthURL || null,
    // Teléfonos de la misma cuenta: con al menos uno, el usuario ya puede entrar desde el celular.
    phones: peers.filter((p) => /android|ios/i.test(p.OS || '')).map((p) => ({ name: p.HostName, online: !!p.Online })),
  };
}

async function status() {
  const r = await run(bin(), ['status', '--json']);
  // Sin sesión, status --json igual responde (con BackendState NeedsLogin); si falla del todo es que no está instalado o no corre.
  const parsed = parseStatus(r.out);
  if (parsed) return parsed;
  return { installed: fs.existsSync(WIN_BIN), state: fs.existsSync(WIN_BIN) ? 'Stopped' : 'NotInstalled', ip: null, name: null, authUrl: null, phones: [] };
}

let installing = null;
/** Instala Tailscale con winget. Una sola instalación a la vez. */
function install() {
  if (installing) return installing;
  installing = run('winget', ['install', '--id', 'Tailscale.Tailscale', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], 10 * 60 * 1000)
    .then((r) => ({ ok: r.ok || fs.existsSync(WIN_BIN), message: r.ok || fs.existsSync(WIN_BIN) ? 'Tailscale instalado.' : `No se pudo instalar: ${(r.err || r.out).trim().split('\n').pop()}` }))
    .finally(() => { installing = null; });
  return installing;
}

/** Inicia sesión: `tailscale login` imprime una URL y espera a que el usuario entre. Se deja corriendo en segundo plano. */
function login() {
  return new Promise((resolve) => {
    const child = spawn(bin(), ['login'], { windowsHide: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const done = (r) => { clearTimeout(timer); resolve(r); };
    const onData = (chunk) => {
      buf += chunk;
      const m = buf.match(/https:\/\/login\.tailscale\.com\/\S+/);
      if (m) { child.stdout.removeAllListeners(); child.stderr.removeAllListeners(); child.unref(); done({ ok: true, authUrl: m[0] }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => done({ ok: false, message: `No pude iniciar Tailscale: ${e.message}` }));
    child.on('close', () => done({ ok: true, authUrl: null, message: 'La sesión ya estaba iniciada.' }));
    const timer = setTimeout(() => { child.unref(); done({ ok: false, message: 'Tailscale no entregó el enlace para entrar. Ábrelo desde su ícono en la bandeja.' }); }, 20000);
  });
}

async function ip() {
  const s = await status();
  return s.state === 'Running' ? s.ip : null;
}

module.exports = { status, install, login, ip, parseStatus };

if (require.main === module) {
  const assert = require('assert');
  const s = parseStatus(JSON.stringify({
    BackendState: 'Running',
    Self: { TailscaleIPs: ['100.64.0.1', 'fd7a::1'], DNSName: 'mi-pc.tail.ts.net.' },
    Peer: { a: { HostName: 'Pixel', OS: 'android', Online: true }, b: { HostName: 'laptop', OS: 'windows', Online: false } },
  }));
  assert.deepStrictEqual([s.state, s.ip, s.name, s.phones.length], ['Running', '100.64.0.1', 'mi-pc.tail.ts.net', 1]);
  assert.strictEqual(parseStatus(JSON.stringify({ BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/x' })).authUrl, 'https://login.tailscale.com/a/x');
  assert.strictEqual(parseStatus('no es json'), null);
  console.log('OK tailscale.js');
}
