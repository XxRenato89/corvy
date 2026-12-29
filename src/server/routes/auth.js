/** Corvy — Rutas del panel. Entrada al panel: límite de intentos, código de vinculación, token y login. Va primero, sin sesión. */
const authGuard = require('../auth-guard');
const { LOCAL_HOSTS, isExtOrigin, safeEq } = require('../panel/auth');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, sendJson, readBody, authCookieHeader, sessionCookieHeader, tooMany } = ctx;

  return async function handle(req, res, { urlObj, pathname, clientIp, localDesk }) {
    // CORS exclusivo para la extensión local en Chromium/Edge/Firefox
    const reqOrigin = req.headers.origin;
    if (reqOrigin && isExtOrigin(reqOrigin) && LOCAL_HOSTS.has(String(req.headers.host || ''))) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-corvy-token, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }
    const lockSecs = localDesk ? 0 : authGuard.lockedFor(clientIp);
    const isAuthAttempt = urlObj.searchParams.has('token') || urlObj.searchParams.has('pair') || pathname === '/api/auth/login' || pathname === '/api/pair/redeem';
    if (lockSecs && (isAuthAttempt || pathname.startsWith('/api/'))) return tooMany(res, lockSecs);
    // Vinculación por código de un solo uso (?pair=CODE del QR): se canjea por una sesión revocable en cookie HttpOnly.
    const pairParam = urlObj.searchParams.get('pair');
    if (req.method === 'GET' && pairParam !== null) {
      const sess = authGuard.redeemPairCode(pairParam, { device: String(req.headers['user-agent'] || '').slice(0, 60), ip: clientIp });
      if (sess) {
        authGuard.recordSuccess(clientIp);
        res.writeHead(302, { 'Set-Cookie': sessionCookieHeader(req, sess.token), 'Location': '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      authGuard.recordFailure(clientIp, 'código de vinculación inválido o usado');
      res.writeHead(302, { 'Location': '/?auth_error=1' });
      return res.end();
    }
    // Canje de ?token= por cookie HttpOnly segura y limpieza de barra URL.
    // Compatibilidad con la app Android y enlaces antiguos; con "strictAuth": true en la config se rechaza (usar ?pair=).
    const tokenParam = urlObj.searchParams.get('token');
    if (req.method === 'GET' && tokenParam !== null) {
      if (config.strictAuth === true && !localDesk) {
        authGuard.recordFailure(clientIp, 'token en la URL rechazado (strictAuth)');
        res.writeHead(302, { 'Location': '/?auth_error=url_token' });
        return res.end();
      }
      if (config.panelToken && safeEq(tokenParam.trim(), config.panelToken)) {
        authGuard.recordSuccess(clientIp);
        res.writeHead(302, {
          'Set-Cookie': authCookieHeader(req, config.panelToken),
          'Location': pathname === '/' ? '/' : pathname,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer'
        });
        return res.end();
      }
      authGuard.recordFailure(clientIp, 'token inválido en la URL');
      res.writeHead(302, { 'Location': '/?auth_error=1' });
      return res.end();
    }
    // Login desde Vue AuthGate (token) o desde la app con un código de vinculación ({ code }).
    if (req.method === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/pair/redeem')) {
      try {
        const { token, code, device } = JSON.parse(await readBody(req) || '{}');
        if (code) {
          const sess = authGuard.redeemPairCode(code, { device: device || String(req.headers['user-agent'] || '').slice(0, 60), ip: clientIp });
          if (sess) {
            authGuard.recordSuccess(clientIp);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookieHeader(req, sess.token) });
            return res.end(JSON.stringify({ ok: true, token: sess.token, sessionId: sess.id }));
          }
        } else if (config.panelToken && safeEq(String(token || '').trim(), config.panelToken)) {
          authGuard.recordSuccess(clientIp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Set-Cookie': authCookieHeader(req, config.panelToken)
          });
          return res.end(JSON.stringify({ ok: true }));
        }
      } catch {}
      if (!localDesk) authGuard.recordFailure(clientIp, pathname === '/api/pair/redeem' ? 'código inválido' : 'login inválido');
      return sendJson(res, 401, { ok: false, message: 'Token o código inválido' });
    }

    return NEXT;
  };
};
