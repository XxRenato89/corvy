/** Corvy — Rutas del panel. Mini-Corvy visto desde el panel: equipos, paquetes y envío de archivos. */
const path = require('path');
const tailscale = require('../../pc/tailscale');
const mini = require('../mini');
const corvyInstall = require('../corvy-install');
const exportMini = require('../../../scripts/export-mini');
const { readRaw } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { sendJson, readBody, getTunnelUrl } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/mini') {
      return sendJson(res, 200, { ok: true, nodes: mini.list(), installs: corvyInstall.statusByNode() });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/mini/stream/')) {
      const nodeId = decodeURIComponent(pathname.slice('/api/mini/stream/'.length));
      if (!nodeId) return sendJson(res, 400, { ok: false, message: 'nodeId requerido.' });
      res.writeHead(200, {
        'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
        'Connection': 'keep-alive',
      });
      mini.subscribeStream(nodeId, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/mini/package.exe') {
      try {
        const exeBuf = await exportMini.buildMiniExeBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.exe"',
          'Content-Length': exeBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(exeBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar Mini-Corvy.exe: ${e.message}` });
      }
    }
    if (req.method === 'GET' && pathname === '/api/mini/package.zip') {
      try {
        const zipBuf = await exportMini.buildMiniZipBuffer({ tunnelUrl: typeof getTunnelUrl === 'function' ? getTunnelUrl() : null });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="Mini-Corvy.zip"',
          'Content-Length': zipBuf.length,
          'Cache-Control': 'no-store',
        });
        return res.end(zipBuf);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude generar el ZIP: ${e.message}` });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/invite') {
      const body = JSON.parse(await readBody(req) || '{}');
      const inv = mini.createInvite(body.ttlMinutes || 30);
      const { candidates } = await exportMini.resolveUrls(typeof getTunnelUrl === 'function' ? getTunnelUrl() : null);
      return sendJson(res, 200, {
        ok: true,
        token: inv.token,
        expiresAt: inv.expiresAt,
        ttlMinutes: inv.ttlMinutes,
        urls: candidates.map((u) => `${u}/api/mini/download?invite=${inv.token}`),
        exeUrls: candidates.map((u) => `${u}/api/mini/download?invite=${inv.token}&format=exe`),
      });
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-file') {
      try {
        const nodeId = urlObj.searchParams.get('nodeId') || '';
        const filename = urlObj.searchParams.get('name') || `archivo-${Date.now()}`;
        const extract = urlObj.searchParams.get('extract') === '1';
        const open = urlObj.searchParams.get('open') === '1';
        const buf = await readRaw(req, 100 * 1024 * 1024);
        const stagingDir = path.join(__dirname, '..', '..', '..', 'data', 'mini-staging');
        const tr = mini.stageFile(stagingDir, nodeId, { filename, buffer: buf, extract, open });
        const cmd = mini.enqueue(nodeId, {
          type: 'receive_file',
          payload: { transferId: tr.id, filename: tr.filename, size: tr.size, extract: tr.extract, open: tr.open },
        });
        return sendJson(res, 200, { ok: true, transfer: { id: tr.id, filename: tr.filename, size: tr.size }, command: cmd, nodes: mini.list() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/start') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const stagingDir = path.join(__dirname, '..', '..', '..', 'data', 'mini-staging');
        const batch = mini.createBatch(stagingDir, body.nodeId, body.folderName || 'proyecto');
        return sendJson(res, 200, { ok: true, batchId: batch.id, folderName: batch.folderName });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/file') {
      try {
        const batchId = urlObj.searchParams.get('batchId') || '';
        const relPath = urlObj.searchParams.get('relPath') || '';
        const buf = await readRaw(req, 50 * 1024 * 1024);
        const info = mini.addBatchFile(batchId, relPath, buf);
        return sendJson(res, 200, { ok: true, ...info });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini/push-batch/commit') {
      try {
        const body = JSON.parse(await readBody(req) || '{}');
        const stagingDir = path.join(__dirname, '..', '..', '..', 'data', 'mini-staging');
        const tr = await mini.commitBatch(stagingDir, body.batchId, { open: !!body.open });
        const cmd = mini.enqueue(tr.nodeId, {
          type: 'receive_file',
          payload: { transferId: tr.id, filename: tr.filename, folderName: tr.folderName, size: tr.size, extract: true, open: tr.open },
        });
        return sendJson(res, 200, { ok: true, transfer: { id: tr.id, filename: tr.filename, size: tr.size }, command: cmd, nodes: mini.list() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }
    if (req.method === 'POST' && pathname === '/api/mini') {
      const body = JSON.parse(await readBody(req) || '{}');
      try {
        if (body.action === 'exec') {
          const cmd = mini.enqueue(body.nodeId, { type: body.type, payload: body.payload });
          const result = body.wait ? await mini.waitForResult(body.nodeId, cmd.id, body.timeoutMs || 15000) : null;
          return sendJson(res, 200, { ok: true, command: cmd, result, nodes: mini.list() });
        }
        if (body.action === 'install_corvy') {
          const node = mini.list().find((n) => n.id === body.nodeId);
          if (!node) throw new Error('Ese Mini-Corvy ya no está en la lista.');
          if (!node.online) throw new Error(`${node.name || node.id} no está conectado ahora.`);
          const ip = await tailscale.ip();
          let repoUrl = '';
          try { repoUrl = require('child_process').execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: path.join(__dirname, '..', '..', '..'), encoding: 'utf8', windowsHide: true }).trim(); } catch {}
          const { command } = corvyInstall.start({
            nodeId: node.id,
            nodeName: node.name || node.hostname || node.id,
            mainUrl: ip ? `http://${ip}:4322` : '',
            repoUrl,
            agentToken: mini.getOrCreateAgentToken(path.join(__dirname, '..', '..', '..', 'data'))
          });
          mini.enqueue(node.id, { type: 'shell', payload: { command } });
          return sendJson(res, 200, { ok: true, message: `Instalando Corvy en ${node.name || node.id}. Tarda unos minutos; te aviso cuando quede listo.`, nodes: mini.list(), installs: corvyInstall.statusByNode() });
        }
        if (body.action === 'remove') {
          mini.remove(body.nodeId);
          return sendJson(res, 200, { ok: true, nodes: mini.list() });
        }
        return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
      } catch (e) {
        return sendJson(res, 400, { ok: false, message: e.message });
      }
    }

    return NEXT;
  };
};
