/**
 * Corvy — Envío de notificaciones Push nativas vía Firebase Cloud Messaging (HTTP v1, sin dependencias).
 * Requiere:
 *   data/firebase-service-account.json  (clave privada de Cuenta de Servicio de Firebase)
 *   data/fcm-tokens.json               (tokens FCM registrados por la APK móvil)
 * Autotest: node src/fcm.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../lib/atomic-write');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SA_PATH = path.join(DATA_DIR, 'firebase-service-account.json');
const TOKENS_PATH = path.join(DATA_DIR, 'fcm-tokens.json');

let cachedAuth = { token: '', exp: 0 };

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function loadServiceAccount() {
  const sa = readJson(SA_PATH, null);
  return sa && sa.client_email && sa.private_key && sa.project_id ? sa : null;
}

function createJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3600
  }));
  const unsigned = `${header}.${claim}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key);
  return `${unsigned}.${b64url(sig)}`;
}

async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAuth.token && cachedAuth.exp - 60 > now) return cachedAuth.token;
  const assertion = createJwt(sa, now);
  const r = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`
  });
  const d = await r.json();
  if (!r.ok || !d.access_token) throw new Error(d.error_description || d.error || `OAuth HTTP ${r.status}`);
  cachedAuth = { token: d.access_token, exp: now + Number(d.expires_in || 3600) };
  return cachedAuth.token;
}

function loadTokens(file = TOKENS_PATH) {
  const list = readJson(file, []);
  return Array.isArray(list) ? list.filter((x) => x && typeof x.token === 'string' && x.token && x.token !== '[object Object]') : [];
}

function registerToken(token, meta = {}, file = TOKENS_PATH) {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean || clean === '[object Object]') return loadTokens(file);
  const list = loadTokens(file).filter((x) => x.token !== clean);
  list.push({
    token: clean,
    platform: String(meta.platform || 'android'),
    name: String(meta.name || 'corvyOS APK').slice(0, 60),
    updatedAt: new Date().toISOString()
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify(list.slice(-10), null, 2), 'utf8');
  return list;
}

function status() {
  const sa = loadServiceAccount();
  const tokens = loadTokens();
  return {
    configured: !!sa,
    projectId: sa?.project_id || null,
    devices: tokens.length
  };
}

// dataOnly: sin bloque notification, la app recibe el mensaje aun cerrada y arma ella la notificación (con botones).
async function sendPushToAll({ title, body = '', data = {}, dataOnly = false }) {
  const sa = loadServiceAccount();
  const tokens = loadTokens();
  if (!sa || !tokens.length) return { sent: 0, skipped: true };

  const accessToken = await getAccessToken(sa);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;
  let sent = 0;
  const dead = new Set();

  await Promise.all(tokens.map(async (dev) => {
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${accessToken}` },
        body: JSON.stringify({ message: buildMessage(dev.token, { title, body, data, dataOnly }) })
      });
      if (r.ok) { sent++; return; }
      const errText = await r.text();
      if (/UNREGISTERED|INVALID_ARGUMENT/i.test(errText)) dead.add(dev.token);
    } catch {}
  }));

  if (dead.size) {
    const kept = tokens.filter((x) => !dead.has(x.token));
    writeFileAtomic(TOKENS_PATH, JSON.stringify(kept, null, 2), 'utf8');
  }
  return { sent, removed: dead.size };
}

function buildMessage(token, { title, body = '', data = {}, dataOnly = false }) {
  const t = String(title || 'corvyOS').slice(0, 120);
  const b = String(body || '').slice(0, 400);
  const strData = Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v ?? '')]));
  if (dataOnly) return { token, android: { priority: 'high' }, data: { ...strData, title: t, body: b } };
  return { token, notification: { title: t, body: b }, android: { priority: 'high', notification: { channel_id: 'corvy-alerts' } }, data: strData };
}

module.exports = { SA_PATH, TOKENS_PATH, loadServiceAccount, createJwt, registerToken, loadTokens, status, sendPushToAll, buildMessage };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = createJwt({ client_email: 'test@proj.iam.gserviceaccount.com', private_key: pem }, 1700000000);
  assert.strictEqual(jwt.split('.').length, 3);
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-fcm-')), 'tokens.json');
  registerToken('tok-abc', { platform: 'android', name: 'Pixel' }, tmp);
  registerToken('tok-abc', { platform: 'android', name: 'Pixel 2' }, tmp);
  assert.strictEqual(loadTokens(tmp).length, 1);
  assert.strictEqual(loadTokens(tmp)[0].name, 'Pixel 2');
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  const dm = buildMessage('t', { title: 'Hola', body: 'b', data: { n: 1 }, dataOnly: true });
  assert.ok(!dm.notification && dm.data.title === 'Hola' && dm.data.n === '1', 'solo datos lleva título en data');
  assert.ok(buildMessage('t', { title: 'Hola' }).notification, 'el aviso normal no cambia');
  console.log('OK fcm.js');
}
