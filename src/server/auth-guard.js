/**
 * Corvy — Capas de seguridad alrededor del token del panel (auditoría D1–D3).
 *   - Límite de intentos: bloqueo temporal por IP y global tras varios fallos (HTTP 429) + registro.
 *   - Vinculación por código de un solo uso (5 min) canjeable por una sesión revocable; el QR nunca lleva el token fijo.
 *   - Sesiones de dispositivos: lista con último uso, revocar una o todas (data/sessions.json, solo hashes).
 *   - Auditoría de /api/shell (data/shell-audit.jsonl) y confirmación extra para comandos peligrosos desde fuera del PC.
 *
 * Autotest: node src/server/auth-guard.js test
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../lib/atomic-write');

let DATA_DIR = path.join(__dirname, '..', '..', 'data');
const file = (n) => path.join(DATA_DIR, n);

// ---------------------------------------------------------------------------
// Límite de intentos
// ---------------------------------------------------------------------------
const WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_FAILS = 8;
const IP_LOCK_MS = 15 * 60 * 1000;
const GLOBAL_MAX_FAILS = 40;
const GLOBAL_LOCK_MS = 10 * 60 * 1000;
const fails = new Map(); // ip -> { times: [], lockedUntil }
let globalFails = [];
let globalLockedUntil = 0;

function clientIp(req) {
  const cf = req?.headers?.['cf-connecting-ip'];
  const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return String(cf || xff || req?.socket?.remoteAddress || 'desconocida').replace(/^::ffff:/, '');
}

/** ¿Está bloqueada esta IP (o todo el acceso remoto)? Devuelve segundos restantes o 0. */
function lockedFor(ip, now = Date.now()) {
  if (globalLockedUntil > now) return Math.ceil((globalLockedUntil - now) / 1000);
  const e = fails.get(ip);
  return e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0;
}

function recordFailure(ip, reason = 'token inválido', now = Date.now()) {
  const e = fails.get(ip) || { times: [], lockedUntil: 0 };
  e.times = e.times.filter((t) => now - t < WINDOW_MS);
  e.times.push(now);
  if (e.times.length >= IP_MAX_FAILS) e.lockedUntil = now + IP_LOCK_MS;
  fails.set(ip, e);
  globalFails = globalFails.filter((t) => now - t < WINDOW_MS);
  globalFails.push(now);
  if (globalFails.length >= GLOBAL_MAX_FAILS) globalLockedUntil = now + GLOBAL_LOCK_MS;
  appendLog('auth-failures.jsonl', { ip, reason, locked: e.lockedUntil > now });
  return lockedFor(ip, now);
}

function recordSuccess(ip) {
  fails.delete(ip);
}

function _resetLimits() { fails.clear(); globalFails = []; globalLockedUntil = 0; }

// ---------------------------------------------------------------------------
// Códigos de vinculación (un solo uso, 5 minutos)
// ---------------------------------------------------------------------------
const PAIR_TTL_MS = 5 * 60 * 1000;
const pairCodes = new Map(); // code -> { expires, label }

function createPairCode({ label = '', now = Date.now() } = {}) {
  for (const [c, v] of pairCodes) if (v.expires <= now) pairCodes.delete(c);
  // 8 caracteres sin ambigüedad (sin 0/O/1/I).
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = crypto.randomBytes(8);
  for (const b of bytes) code += alphabet[b % alphabet.length];
  pairCodes.set(code, { expires: now + PAIR_TTL_MS, label: String(label).slice(0, 60) });
  return { code, expiresAt: new Date(now + PAIR_TTL_MS).toISOString(), ttlSec: PAIR_TTL_MS / 1000 };
}

/** Canjea un código: válido una sola vez. Devuelve la sesión nueva o null. */
function redeemPairCode(code, { device = '', ip = '', now = Date.now() } = {}) {
  const c = String(code || '').trim().toUpperCase();
  const entry = pairCodes.get(c);
  pairCodes.delete(c);
  if (!entry || entry.expires <= now) return null;
  return createSession({ device: device || entry.label || 'Dispositivo', ip });
}

// ---------------------------------------------------------------------------
// Sesiones revocables (solo se guarda el hash del token de sesión)
// ---------------------------------------------------------------------------
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function loadSessions() {
  try { const s = JSON.parse(fs.readFileSync(file('sessions.json'), 'utf8')); return Array.isArray(s) ? s : []; } catch { return []; }
}
function saveSessions(list) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); writeFileAtomic(file('sessions.json'), JSON.stringify(list.slice(-50), null, 2), 'utf8'); } catch {}
}
function createSession({ device = 'Dispositivo', ip = '' } = {}) {
  const token = `cs_${crypto.randomBytes(24).toString('base64url')}`;
  const id = crypto.randomBytes(5).toString('hex');
  const now = new Date().toISOString();
  const list = loadSessions();
  list.push({ id, hash: hash(token), device: String(device).slice(0, 60), createdAt: now, lastUsed: now, lastIp: ip });
  saveSessions(list);
  return { id, token, device };
}
let lastTouch = 0;
function checkSession(token, ip = '') {
  if (!token || !String(token).startsWith('cs_')) return null;
  const h = hash(token);
  const list = loadSessions();
  const s = list.find((x) => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
  if (!s) return null;
  // Último uso, como mucho una escritura por minuto.
  if (Date.now() - lastTouch > 60000) {
    lastTouch = Date.now();
    s.lastUsed = new Date().toISOString();
    if (ip) s.lastIp = ip;
    saveSessions(list);
  }
  return s;
}
function listSessions() {
  return loadSessions().map(({ hash: _h, ...rest }) => rest);
}
function revokeSession(id) {
  const list = loadSessions();
  const next = list.filter((s) => s.id !== id);
  saveSessions(next);
  return next.length !== list.length;
}
function revokeAll() {
  const n = loadSessions().length;
  saveSessions([]);
  return n;
}

// ---------------------------------------------------------------------------
// Auditoría y controles de /api/shell
// ---------------------------------------------------------------------------
const DANGEROUS_SHELL_RE = /\b(?:rm\s+-[a-z]*r|rmdir\s+\/s|del\s+\/[sfq]|remove-item\b[^\n]*-recurse|format(?:\.com)?\s+[a-z]:|diskpart|bcdedit|reg\s+delete|remove-itemproperty|stop-computer|restart-computer|shutdown(?:\.exe)?\s+\/[srp]|git\s+push|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|net\s+user|set-executionpolicy|invoke-webrequest[^\n]*\|\s*iex|iwr[^\n]*\|\s*iex|curl[^\n]*\|\s*(?:sh|bash)|cipher\s+\/w|vssadmin|takeown|icacls[^\n]*\/grant)\b/i;
function isDangerousShell(command) {
  return DANGEROUS_SHELL_RE.test(String(command || ''));
}
function auditShell({ ip = '', remote = false, shell = '', command = '', cwd = '', outcome = '' } = {}) {
  appendLog('shell-audit.jsonl', { ip, remote, shell, cwd: String(cwd || '').slice(0, 200), command: String(command || '').slice(0, 500), outcome });
}

function appendLog(name, obj) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(file(name), JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n', 'utf8');
  } catch {}
}

module.exports = {
  clientIp,
  lockedFor,
  recordFailure,
  recordSuccess,
  createPairCode,
  redeemPairCode,
  createSession,
  checkSession,
  listSessions,
  revokeSession,
  revokeAll,
  isDangerousShell,
  auditShell,
  IP_MAX_FAILS,
  _resetLimits,
  _setDataDir: (d) => { DATA_DIR = d; }
};

if (require.main === module && process.argv[2] === 'test') {
  const assert = require('assert');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-auth-'));
  DATA_DIR = tmp;
  try {
    // Diez intentos fallidos -> bloqueado (429)
    const ip = '203.0.113.7';
    for (let i = 0; i < 10; i++) recordFailure(ip);
    assert.ok(lockedFor(ip) > 0, 'IP bloqueada tras varios fallos');
    assert.strictEqual(lockedFor('198.51.100.1'), 0, 'otra IP sigue libre');
    recordSuccess('198.51.100.1');
    assert.ok(fs.readFileSync(file('auth-failures.jsonl'), 'utf8').includes(ip));
    _resetLimits();
    for (let i = 0; i < 45; i++) recordFailure(`10.0.0.${i}`);
    assert.ok(lockedFor('192.0.2.50') > 0, 'bloqueo global ante ataque distribuido');
    _resetLimits();

    // Código de vinculación: sirve una vez y caduca
    const { code } = createPairCode({ label: 'Celular' });
    const sess = redeemPairCode(code, { ip: '100.64.0.2' });
    assert.ok(sess && sess.token.startsWith('cs_'));
    assert.strictEqual(redeemPairCode(code), null, 'el código falla la segunda vez');
    const old = createPairCode({ now: Date.now() - 10 * 60 * 1000 });
    assert.strictEqual(redeemPairCode(old.code), null, 'código caducado');
    assert.ok(checkSession(sess.token), 'la sesión autentica');
    assert.ok(!JSON.stringify(loadSessions()).includes(sess.token), 'no se guarda el token en claro');
    assert.strictEqual(listSessions()[0].device, 'Celular');
    assert.ok(revokeSession(sess.id));
    assert.strictEqual(checkSession(sess.token), null, 'revocada ya no entra');
    createSession({ device: 'a' }); createSession({ device: 'b' });
    assert.strictEqual(revokeAll(), 2);

    // Shell
    assert.ok(isDangerousShell('Remove-Item C:\\x -Recurse -Force'));
    assert.ok(isDangerousShell('git push origin main'));
    assert.ok(!isDangerousShell('Get-ChildItem'));
    auditShell({ ip, remote: true, shell: 'powershell', command: 'dir', outcome: 'ok' });
    assert.ok(fs.readFileSync(file('shell-audit.jsonl'), 'utf8').includes('"command":"dir"'));
    console.log('OK auth-guard.js');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
