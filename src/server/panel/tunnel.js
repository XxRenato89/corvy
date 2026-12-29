/** Corvy — Túnel de Cloudflare (acceso desde internet, opcional). */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CLOUDFLARED_BIN = path.join(__dirname, '..', '..', '..', 'tools', 'cloudflared.exe');
function startCloudflareTunnel(port = 4322, onReady = null) {
  const bin = fs.existsSync(CLOUDFLARED_BIN) ? CLOUDFLARED_BIN : 'cloudflared';
  let resolved = false;
  const state = { url: null, proc: null };
  try {
    const proc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    state.proc = proc;
    const onData = (chunk) => {
      const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !state.url) {
        state.url = m[0];
        if (!resolved && onReady) { resolved = true; onReady(state.url); }
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', () => {});
  } catch {}
  return state;
}

module.exports = { CLOUDFLARED_BIN, startCloudflareTunnel };
