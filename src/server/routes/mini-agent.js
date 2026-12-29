/** Corvy — Rutas del panel. Descarga y canal de los Mini-Corvy: usan su propio token, sin acceso al panel. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const pcs = require('../pcs');
const remoteKits = require('../remote-kits');
const mini = require('../mini');
const corvyInstall = require('../corvy-install');
const notifyCenter = require('../../notifications/notify');
const exportMini = require('../../../scripts/export-mini');
const { readRaw } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, sendJson, readBody, getTunnelUrl } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    // Descarga temporal de Mini-Corvy por enlace con expiración (sin acceso al panel)
    if (req.method === 'GET' && pathname === '/api/mini/download') {
      const invite = mini.verifyInvite(urlObj.searchParams.get('invite'));
      if (!invite) return sendJson(res, 401, { ok: false, message: 'Enlace de descarga inválido o expirado.' });
      const format = String(urlObj.searchParams.get('format') || 'zip').toLowerCase();
      try {
        if (format === 'exe') {
          const exeBuf = await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
            'Content-Length': exeBuf.length,
            'Cache-Control': 'no-store',
          });
          return res.end(exeBuf);
        }
        const zipBuf = await exportMini.buildMiniZipBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.zip"',
          'Content-Length': zipBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(zipBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar el paquete: ${e.message}` });
      }
    }
    // Endpoints unilaterales para el agente Mini-Corvy (solo token de agente, sin acceso al panel)
    if (pathname.startsWith('/api/mini/agent/')) {
      const dataDir = path.join(__dirname, '..', '..', '..', 'data');
      const agentTok = req.headers['x-mini-token'] || req.headers['x-corvy-token'];
      if (!mini.isValidAgentToken(agentTok, dataDir)) {
        return sendJson(res, 401, { ok: false, message: 'Token de agente Mini-Corvy inválido.' });
      }
      if (req.method === 'GET' && pathname === '/api/mini/agent/version') {
        try {
          const crypto = require('crypto');
          const exePath = path.join(os.homedir(), 'Downloads', 'Corvy', 'Mini-Corvy.exe');
          if (!fs.existsSync(exePath)) {
            return sendJson(res, 200, { ok: true, available: false });
          }
          const st = fs.statSync(exePath);
          const hash = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
          return sendJson(res, 200, { ok: true, available: true, sha256: hash, size: st.size, mtimeMs: st.mtimeMs });
        } catch (e) {
          return sendJson(res, 500, { ok: false, message: e.message });
        }
      }
      if (req.method === 'GET' && pathname === '/api/mini/agent/update.exe') {
        try {
          const exePath = path.join(os.homedir(), 'Downloads', 'Corvy', 'Mini-Corvy.exe');
          const exeBuf = fs.existsSync(exePath)
            ? fs.readFileSync(exePath)
            : await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
            'Content-Length': exeBuf.length,
            'Cache-Control': 'no-store',
          });
          return res.end(exeBuf);
        } catch (e) {
          return sendJson(res, 500, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/corvy-installed') {
        // Aviso del script de instalación remota (src/server/corvy-install.js): al quedar listo, vincula el PC.
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const st = corvyInstall.report(body, {
            onLinked: ({ name, link }) => {
              pcs.add({ name, link });
              notifyCenter.add('system', `Corvy quedó instalado en ${name}`, 'Ya puedes pedirle cosas: «en ' + name + ', …». Falta iniciar sesión en los modelos desde su panel.');
            }
          });
          if (st.stage === 'error') notifyCenter.add('system', `No se pudo instalar Corvy en ${st.nodeName || 'el otro PC'}`, st.error || 'Revisa corvy-instalacion.log en ese PC.');
          return sendJson(res, 200, { ok: true, stage: st.stage });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/heartbeat') {
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const r = mini.heartbeat(body);
          // Primer contacto de un instalador remoto: el PC se vincula solo, con el token propio de ese instalador.
          const linked = body.kitId ? remoteKits.claim({ ...body, nodeId: r.node?.id || body.id }, pcs) : null;
          if (linked) notifyCenter.add('system', `${linked.name} quedó vinculado`, `Ya puedes pedirle cosas: «en ${linked.name}, …».`);
          return sendJson(res, 200, { ok: true, node: r.node, commands: r.commands });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/result') {
        try {
          const body = JSON.parse(await readBody(req) || '{}');
          const entry = mini.reportResult(body.nodeId, body.cmdId, body);
          return sendJson(res, 200, { ok: true, entry });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/screenshot') {
        try {
          const nodeId = urlObj.searchParams.get('nodeId') || '';
          const cmdId = urlObj.searchParams.get('cmdId') || '';
          const buf = await readRaw(req, 25 * 1024 * 1024);
          const capDir = path.join(config.downloadDir || path.join(os.homedir(), 'Downloads', 'Corvy'), 'Capturas');
          const saved = mini.saveScreenshot(capDir, nodeId, cmdId, buf);
          return sendJson(res, 200, { ok: true, ...saved });
        } catch (e) {
          return sendJson(res, 400, { ok: false, message: e.message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/mini/agent/stream') {
        const nodeId = urlObj.searchParams.get('nodeId') || '';
        if (!nodeId) return sendJson(res, 400, { ok: false, message: 'nodeId requerido.' });
        let acc = Buffer.alloc(0);
        req.on('data', (chunk) => {
          acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
          while (acc.length > 4) {
            const soi = acc.indexOf(Buffer.from([0xff, 0xd8]));
            if (soi === -1) { acc = Buffer.alloc(0); break; }
            if (soi > 0) acc = acc.subarray(soi);
            const eoi = acc.indexOf(Buffer.from([0xff, 0xd9]), 2);
            if (eoi === -1) break;
            const frame = acc.subarray(0, eoi + 2);
            mini.pushStreamFrame(nodeId, frame);
            acc = acc.subarray(eoi + 2);
          }
          if (acc.length > 8 * 1024 * 1024) acc = Buffer.alloc(0);
        });
        req.on('end', () => {
          if (!res.writableEnded) sendJson(res, 200, { ok: true });
        });
        req.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        return;
      }
      if (req.method === 'GET' && pathname.startsWith('/api/mini/agent/transfer/')) {
        const trId = pathname.slice('/api/mini/agent/transfer/'.length);
        const tr = mini.getTransfer(trId);
        if (!tr) return sendJson(res, 404, { ok: false, message: 'Transferencia no encontrada o expirada.' });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': tr.size,
          'Cache-Control': 'no-store',
        });
        return fs.createReadStream(tr.filePath).pipe(res);
      }
      return sendJson(res, 404, { ok: false, message: 'Ruta de agente no válida.' });
    }

    return NEXT;
  };
};
