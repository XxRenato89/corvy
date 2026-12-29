/** Corvy — Quién puede entrar al panel: este PC, un token, una sesión o la extensión. */
const crypto = require('crypto');
const authGuard = require('../auth-guard');

const LOCAL_HOSTS = new Set(['127.0.0.1:4322', 'localhost:4322']);
function signToken(token) {
  return crypto.createHmac('sha256', String(token)).update('corvy-session-v1').digest('hex');
}
function safeEq(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function isExtOrigin(origin) {
  return /^(chrome|moz|edge)-extension:\/\/[a-z0-9-]+$/i.test(String(origin || ''));
}
function isLocalDesktop(req) {
  const addr = req.socket?.remoteAddress || '';
  const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  if (!isLoopback || req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return false;
  if (!LOCAL_HOSTS.has(req.headers.host)) return false;
  const origin = req.headers.origin;
  return !origin || LOCAL_HOSTS.has(origin.replace(/^https?:\/\//, ''));
}
function isAuthorizedPanelRequest(req, panelToken) {
  if (isLocalDesktop(req)) return true;
  const host = String(req.headers.host || '');
  const origin = req.headers.origin;
  if (origin) {
    if (isExtOrigin(origin)) {
      const addr = req.socket?.remoteAddress || '';
      const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
      if (!isLoopback || !LOCAL_HOSTS.has(host)) return false;
    } else if (origin.replace(/^https?:\/\//, '') !== host) {
      return false;
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const hdrToken = req.headers['x-corvy-token'] || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  // Sesiones de dispositivos vinculados por código (revocables, no exponen el token fijo).
  const ip = authGuard.clientIp(req);
  if (cookies.corvy_sess && authGuard.checkSession(cookies.corvy_sess, ip)) return true;
  if (hdrToken && String(hdrToken).startsWith('cs_') && authGuard.checkSession(hdrToken, ip)) return true;
  if (!panelToken) return false;
  if (cookies.corvy_auth && safeEq(cookies.corvy_auth, signToken(panelToken))) return true;
  if (hdrToken && safeEq(hdrToken, panelToken)) return true;
  return false;
}
/** ¿La petición trae alguna credencial? (para contar intentos fallidos, no visitas sin sesión). */
function carriesCredentials(req) {
  const cookies = parseCookies(req.headers.cookie);
  return Boolean(cookies.corvy_auth || cookies.corvy_sess || req.headers['x-corvy-token'] || req.headers.authorization);
}

module.exports = { LOCAL_HOSTS, signToken, safeEq, parseCookies, isExtOrigin, isLocalDesktop, isAuthorizedPanelRequest, carriesCredentials };
