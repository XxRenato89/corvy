/**
 * Corvy — Toast discreto estilo Steam sobre juegos sin robar foco (WS_EX_NOACTIVATE | WS_EX_TRANSPARENT).
 * Autotest: node src/pc/game-toast.js
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT = path.join(__dirname, 'game-toast.ps1');
const ICON = path.join(__dirname, '..', '..', 'assets', 'corvy.jpg');
const VALID_CORNERS = new Set(['bottom-right', 'top-right', 'bottom-left', 'top-left']);

let activeProc = null;

function buildArgs({ title = '1 mensaje nuevo', subtitle = 'WhatsApp', corner = 'bottom-right', durationMs = 3600 } = {}) {
  const safeCorner = VALID_CORNERS.has(corner) ? corner : 'bottom-right';
  const args = [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', SCRIPT,
    '-Title', String(title || '1 mensaje nuevo').slice(0, 60),
    '-Subtitle', String(subtitle || '').slice(0, 40),
    '-Corner', safeCorner,
    '-DurationMs', String(Math.max(1200, Math.min(8000, Number(durationMs) || 3600)))
  ];
  if (fs.existsSync(ICON)) args.push('-IconPath', ICON);
  return args;
}

function show(opts = {}) {
  if (!fs.existsSync(SCRIPT)) return { ok: false, message: 'Falta game-toast.ps1' };
  if (activeProc) {
    try { activeProc.kill(); } catch {}
    activeProc = null;
  }
  const child = spawn('powershell.exe', buildArgs(opts), {
    windowsHide: true,
    stdio: 'ignore',
    detached: false
  });
  activeProc = child;
  child.on('exit', () => { if (activeProc === child) activeProc = null; });
  child.unref();
  return { ok: true };
}

module.exports = { show, buildArgs };

if (require.main === module) {
  const assert = require('assert');
  const args = buildArgs({ title: '2 mensajes nuevos', subtitle: 'WhatsApp', corner: 'top-left' });
  assert.ok(args.includes('-Corner') && args.includes('top-left'));
  assert.ok(args.includes('-Title') && args.includes('2 mensajes nuevos'));
  const bad = buildArgs({ corner: 'invalid' });
  assert.ok(bad.includes('bottom-right'));
  console.log('OK game-toast.js');
}
