/** Corvy — Servidor. Utilidades HTTP que comparten las rutas del panel. */
const path = require('path');

module.exports = (core) => {
  const { DATA_DIR } = core;

  const TUNNEL_PATH = path.join(DATA_DIR, 'tunnel.json');
  core.tunnelState = null;
  function sendJson(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  function readBody(req, limit = 100000) {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > limit) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); }
      });
      req.on('end', () => resolve(body));
      req.on('error', reject);
    });
  }

  Object.assign(core, { sendJson, readBody, TUNNEL_PATH });
};
