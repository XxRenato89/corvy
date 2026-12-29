/** Corvy — Rutas del panel. Archivos: listar, bajar, subir, previsualizar, buscar y escanear. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const office = require('../../documents/office');
const scanner = require('../../documents/scan');
const docIndex = require('../../documents/doc-index');
const radar = require('../../projects/radar');
const voiceNote = require('../../meetings/voice-note');
const audioIndex = require('../../meetings/audio-index');
const { isAllowedPath, listDirectoryEntries } = require('../panel/files');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, PROYECTOS_DIR, ROOT_SHORTCUTS, brain, mediaTools, sendJson, readBody, allowedRoots, BLOCKED_FILES } = ctx;

  return async function handle(req, res, { urlObj, pathname }) {
    if (req.method === 'GET' && pathname === '/api/files') {
      const rawDir = urlObj.searchParams.get('dir') || ROOT_SHORTCUTS.corvy;
      const target = ROOT_SHORTCUTS[rawDir] || path.resolve(rawDir);
      if (!isAllowedPath(target, allowedRoots) || !fs.existsSync(target)) {
        return sendJson(res, 400, { ok: false, message: 'Ruta no permitida o inexistente.' });
      }
      return sendJson(res, 200, { ok: true, dir: target, entries: listDirectoryEntries(target, mediaTools) });
    }
    // Peso de los archivos que el chat entrega como tarjeta. Lo bloqueado o inexistente se responde igual: sin datos.
    if (req.method === 'POST' && pathname === '/api/files/info') {
      const body = JSON.parse(await readBody(req, 32000) || '{}');
      const files = {};
      for (const p of (Array.isArray(body.paths) ? body.paths : []).slice(0, 40)) {
        if (typeof p !== 'string') continue;
        files[p] = null;
        try {
          const full = path.resolve(p);
          if (!isAllowedPath(full, allowedRoots) || BLOCKED_FILES.test(full)) continue;
          const st = fs.statSync(full);
          if (st.isFile()) files[p] = { size: st.size };
        } catch {}
      }
      return sendJson(res, 200, { ok: true, files });
    }
    if (req.method === 'GET' && pathname === '/api/download') {
      const filePath = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendJson(res, 403, { ok: false, message: 'Archivo no disponible o bloqueado.' });
      }
      const name = path.basename(filePath);
      const ext = path.extname(name).toLowerCase();
      const mimes = {
        '.pdf': 'application/pdf',
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif',
        '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip', '.rtf': 'application/rtf',
        '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.odt': 'application/vnd.oasis.opendocument.text',
        '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.odp': 'application/vnd.oasis.opendocument.presentation',
        '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
        '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
        '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska'
      };
      const mime = mimes[ext] || 'application/octet-stream';
      const size = fs.statSync(filePath).size;
      const canInline = /^(image|audio|video)\//.test(mime) || mime === 'application/pdf';
      const headers = {
        'Content-Type': mime,
        'Content-Disposition': `${urlObj.searchParams.get('inline') === '1' && canInline ? 'inline' : 'attachment'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Accept-Ranges': 'bytes'
      };
      // Rangos: el reproductor de audio del chat los pide para adelantar o retroceder.
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(filePath, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Content-Length': size });
      return fs.createReadStream(filePath).pipe(res);
    }
    if (req.method === 'GET' && pathname === '/api/office/preview') {
      const filePath = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(filePath, allowedRoots) || BLOCKED_FILES.test(filePath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendJson(res, 403, { ok: false, message: 'Archivo no disponible o bloqueado.' });
      }
      try {
        const pdfPath = await office.previewPdf(filePath);
        const size = fs.statSync(pdfPath).size;
        const pdfName = path.basename(filePath, path.extname(filePath)) + '.pdf';
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${pdfName}"; filename*=UTF-8''${encodeURIComponent(pdfName)}`,
          'Content-Length': size
        });
        return fs.createReadStream(pdfPath).pipe(res);
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: e.message || 'No se pudo generar la vista PDF con LibreOffice.' });
      }
    }
    if (req.method === 'POST' && pathname === '/api/upload') {
      const rawName = path.basename(urlObj.searchParams.get('name') || `archivo-${Date.now()}`).replace(/[<>:"/\\|?*]/g, '_');
      const maxBytes = 30 * 1024 * 1024;
      let total = 0;
      const chunks = [];
      for await (const c of req) {
        total += c.length;
        if (total > maxBytes) return sendJson(res, 413, { ok: false, message: 'Archivo mayor a 30 MB.' });
        chunks.push(c);
      }
      const uploadDir = path.join(config.downloadDir, 'Subidas');
      fs.mkdirSync(uploadDir, { recursive: true });
      let destPath = path.join(uploadDir, rawName);
      if (fs.existsSync(destPath)) {
        const parsed = path.parse(rawName);
        destPath = path.join(uploadDir, `${parsed.name}-${Date.now().toString().slice(-4)}${parsed.ext}`);
      }
      fs.writeFileSync(destPath, Buffer.concat(chunks));
      brain.recordRecentFile?.(destPath, 'subido');
      return sendJson(res, 200, { ok: true, path: destPath, name: path.basename(destPath), size: total, kind: mediaTools.kindOf(destPath) });
    }
    // ---- Transcripción de un audio para la tarjeta del chat (del índice; si no está, se transcribe ahora) ----
    if (req.method === 'GET' && pathname === '/api/audio/text') {
      const p = path.resolve(urlObj.searchParams.get('path') || '');
      if (!isAllowedPath(p, allowedRoots) || !fs.existsSync(p) || !/\.(ogg|oga|opus|m4a|mp3|wav|aac)$/i.test(p)) return sendJson(res, 400, { ok: false, message: 'Audio no disponible.' });
      let text = audioIndex.textOf(p);
      if (text == null) {
        try { text = await voiceNote.transcribe(p); audioIndex.put(p, text); } catch (e) { return sendJson(res, 500, { ok: false, message: `No pude transcribirlo: ${e.message}` }); }
      }
      return sendJson(res, 200, { ok: true, text });
    }
    // ---- Índice de documentos y Radar de proyectos (0 tokens) ----
    if (req.method === 'GET' && pathname === '/api/docs/search') {
      const q = urlObj.searchParams.get('q') || '';
      const limit = Math.min(20, Math.max(1, Number(urlObj.searchParams.get('limit')) || 8));
      return sendJson(res, 200, { ok: true, results: docIndex.search(q, { limit }) });
    }
    if (req.method === 'GET' && pathname === '/api/radar') {
      const snap = await radar.snapshot({ projectsDirs: [PROYECTOS_DIR, path.join(os.homedir(), 'Desktop')] });
      return sendJson(res, 200, { ok: true, ...snap });
    }
    // ---- Escáner: imágenes ya subidas con /api/upload -> PDF + OCR en DescargasCorvy/Escaneos ----
    if (req.method === 'POST' && pathname === '/api/scan') {
      const body = JSON.parse(await readBody(req) || '{}');
      const imgs = (Array.isArray(body.paths) ? body.paths : []).filter((p) => typeof p === 'string' && isAllowedPath(p, allowedRoots) && fs.existsSync(p) && /\.(jpe?g|png|webp|heic)$/i.test(p));
      if (!imgs.length) return sendJson(res, 400, { ok: false, message: 'No llegaron imágenes.' });
      try {
        const r = await scanner.scan(imgs, path.join(config.downloadDir, 'Escaneos'));
        for (const p of imgs) { try { fs.unlinkSync(p); } catch {} }
        brain.recordRecentFile?.(r.pdf, 'escaneado');
        return sendJson(res, 200, { ok: true, pdf: r.pdf, txt: r.txt, name: path.basename(r.pdf), pages: r.pages, preview: r.text.slice(0, 400) });
      } catch (e) {
        return sendJson(res, 500, { ok: false, message: `No pude armar el PDF: ${e.message}` });
      }
    }

    return NEXT;
  };
};
