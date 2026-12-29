/** Corvy — Rutas del panel. Página del panel y archivos públicos (sin datos privados). */
const fs = require('fs');
const path = require('path');
const { ASSETS_DIR, WEB_DIST_DIR } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { sendJson, serveStatic } = ctx;

  return async function handle(req, res, { pathname }) {
    // Estáticos de marca públicos para icono/PWA y shell Vue
    if (req.method === 'GET' && pathname === '/assets/corvy.jpg') {
      return serveStatic(res, path.join(ASSETS_DIR, 'corvy.jpg'), 'image/jpeg');
    }
    if (req.method === 'GET' && pathname === '/assets/corvy.ico') {
      return serveStatic(res, path.join(ASSETS_DIR, 'corvy.ico'), 'image/x-icon');
    }
    if (req.method === 'GET' && pathname === '/manifest.webmanifest') {
      return sendJson(res, 200, {
        name: 'corvyOS',
        short_name: 'corvyOS',
        start_url: '/',
        display: 'standalone',
        background_color: '#0a0d16',
        theme_color: '#0a0d16',
        icons: [{ src: '/assets/corvy.jpg', sizes: '1024x1024', type: 'image/jpeg' }]
      });
    }
    if (req.method === 'GET' && pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(`
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('/');
  }));
});
      `.trim());
    }
    // Shell SPA en Vue (sin datos privados; los endpoints /api/* exigen autenticación)
    if (req.method === 'GET' && pathname === '/') {
      const distHtml = path.join(WEB_DIST_DIR, 'index.html');
      if (!fs.existsSync(distHtml)) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Panel web no compilado. Ejecuta: npm run web:build');
      }
      return serveStatic(res, distHtml, 'text/html; charset=utf-8', req);
    }
    if (req.method === 'GET' && pathname.startsWith('/app/')) {
      const rel = path.normalize(pathname).replace(/^[/\\]+/, '');
      const target = path.resolve(WEB_DIST_DIR, rel);
      if (!target.startsWith(path.resolve(WEB_DIST_DIR) + path.sep) || !fs.existsSync(target)) {
        res.writeHead(404); return res.end();
      }
      const ext = path.extname(target).toLowerCase();
      const mime = ext === '.js' ? 'application/javascript; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : 'application/octet-stream';
      return serveStatic(res, target, mime, req);
    }

    return NEXT;
  };
};
