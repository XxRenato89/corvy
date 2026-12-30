/** Corvy — Rutas del panel. Extensión del navegador. */
const fs = require('fs');
const { writeFileAtomic } = require('../../lib/atomic-write');
const path = require('path');
const visionTools = require('../../media/vision-tools');
const { NEXT } = require('./next');

module.exports = (ctx) => {
  const { config, brain, sendJson, readBody, browserBridge, quietIfBusy } = ctx;

  return async function handle(req, res, { pathname }) {
    if (req.method === 'GET' && pathname === '/api/ext/status') {
      const st = browserBridge ? browserBridge.status() : { connected: false };
      return sendJson(res, 200, { ok: true, ...st });
    }
    if (req.method === 'POST' && pathname === '/api/ext/exec') {
      if (!browserBridge) return sendJson(res, 503, { ok: false, message: 'Puente de navegador no inicializado.' });
      const body = JSON.parse(await readBody(req, 200000) || '{}');
      const action = String(body.action || '').trim();
      const params = body.params && typeof body.params === 'object' ? body.params : {};
      if (!action) return sendJson(res, 400, { ok: false, message: 'Falta action.' });
      try {
        const imgDir = path.join(config.downloadDir, 'Imagenes');
        if (action === 'images') {
          const scraped = await browserBridge.exec('images_scrape', params, 20000);
          const sheet = await visionTools.buildImagesSheet(scraped.candidates, imgDir);
          brain.recordRecentFile?.(sheet.sheetPath, 'hoja-imagenes');
          return sendJson(res, 200, { ok: true, data: { url: scraped.url, title: scraped.title, sheetPath: sheet.sheetPath, items: sheet.items } });
        }
        if (action === 'save_image') {
          const indices = Array.isArray(params.indices) ? params.indices : [];
          const resList = await visionTools.saveChosenImages(indices, imgDir, params.prefix || 'img');
          for (const item of resList) {
            if (item.path) brain.recordRecentFile?.(item.path, 'descargado');
            if (item.error && item.url) {
              try {
                const dl = await browserBridge.exec('download', { url: item.url }, 15000);
                item.browserDownloadId = dl.downloadId;
                delete item.error;
              } catch {}
            }
          }
          return sendJson(res, 200, { ok: true, data: resList });
        }
        if (action === 'video_list') {
          let tabId = params.tabId;
          if (params.url) {
            const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
            tabId = opened?.id || tabId;
            await new Promise((r) => setTimeout(r, 2500));
          }
          const data = await browserBridge.exec('video_list', { ...params, tabId }, 35000);
          return sendJson(res, 200, { ok: true, data });
        }
        if (action === 'video') {
          // 1. Intento 100% en segundo plano con yt-dlp + ffmpeg (no requiere que Brave sea visible ni roba foco).
          if (params.url && params.offline !== false) {
            const off = await visionTools.analyzeVideoOffline(params.url, imgDir).catch(() => null);
            if (off && (off.framesSheet || off.audioTranscript || off.ocrText)) {
              if (off.framesSheet) brain.recordRecentFile?.(off.framesSheet, 'frames-video');
              return sendJson(res, 200, { ok: true, data: off });
            }
          }
          // 2. Respaldo usando la sesión autenticada del navegador (Instagram privado, cursos, etc.).
          let tabId = params.tabId;
          if (params.url) {
            const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
            tabId = opened?.id || tabId;
            await new Promise((r) => setTimeout(r, 2200));
          }
          const v = await browserBridge.exec('video_inspect', { ...params, tabId }, 55000);
          // Si Brave estaba minimizado y captureVisibleTab no sacó frames, pero sí obtuvimos el stream MP4 en memoria:
          if ((!v.frames || !v.frames.length) && v.audioDataUrl) {
            const offMem = await visionTools.analyzeVideoOffline(v.url || params.url, imgDir, { audioDataUrl: v.audioDataUrl }).catch(() => null);
            if (offMem) {
              if (offMem.framesSheet) brain.recordRecentFile?.(offMem.framesSheet, 'frames-video');
              return sendJson(res, 200, { ok: true, data: { ...offMem, tabId: v.tabId, title: v.title || offMem.title, caption: v.caption || offMem.caption } });
            }
          }
          let framesSheet = null;
          let ocrText = '';
          const [sheetRes, audioTranscript] = await Promise.all([
            Array.isArray(v.frames) && v.frames.length
              ? visionTools.saveVideoFramesSheet(v.frames, imgDir, v.rect).catch(() => null)
              : Promise.resolve(null),
            !v.transcript
              ? visionTools.transcribeVideoAudio({ url: v.url || params.url, audioDataUrl: v.audioDataUrl }).catch(() => '')
              : Promise.resolve('')
          ]);
          if (sheetRes) {
            framesSheet = typeof sheetRes === 'object' ? sheetRes.sheetPath : sheetRes;
            ocrText = typeof sheetRes === 'object' ? (sheetRes.ocrText || '') : '';
            if (framesSheet) brain.recordRecentFile?.(framesSheet, 'frames-video');
          }
          return sendJson(res, 200, {
            ok: true,
            data: {
              tabId: v.tabId,
              url: v.url,
              title: v.title,
              caption: v.caption || '',
              duration: v.duration,
              transcript: v.transcript || '',
              audioTranscript: audioTranscript || '',
              ocrText,
              framesSheet
            }
          });
        }
        if (action === 'compare_before' || action === 'compare_after') {
          const capDir = path.join(config.downloadDir, 'Capturas');
          fs.mkdirSync(capDir, { recursive: true });
          const beforeStateFile = path.join(__dirname, '..', '..', '..', 'data', 'last-before.json');
          const probeCode = `(() => {
            const vw = window.innerWidth || 1280;
            const overflowX = document.documentElement.scrollWidth > vw + 2;
            const brokenImages = [...document.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).length;
            let tinyText = 0, smallTargets = 0, unlabeledButtons = 0;
            for (const el of document.querySelectorAll('button, a, input, select, p, span, td, th, label')) {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) continue;
              const fs = parseFloat(getComputedStyle(el).fontSize || '14');
              if (fs > 0 && fs < 11.5 && (el.innerText || '').trim().length > 1) tinyText++;
              if (el.tagName === 'BUTTON') {
                if (r.height < 30 && r.width < 30) smallTargets++;
                if (!(el.innerText || '').trim() && !el.getAttribute('aria-label') && !el.getAttribute('title')) unlabeledButtons++;
              }
            }
            return { overflowX, brokenImages, tinyText, smallTargets, unlabeledButtons, textLen: (document.body?.innerText || '').trim().length };
          })()`;

          if (action === 'compare_before') {
            let tabId = params.tabId;
            if (params.url) {
              const opened = await browserBridge.exec('open', { url: params.url, active: true, waitLoad: true }, 25000);
              tabId = opened?.id || tabId;
              await new Promise((r) => setTimeout(r, 1500));
            }
            const shot = await browserBridge.exec('screenshot', { tabId }, 20000);
            const m = String(shot?.dataUrl || '').match(/^data:image\/png;base64,(.+)$/);
            if (!m) throw new Error('No se pudo capturar la imagen ANTES.');
            const beforePath = path.join(capDir, `antes-${Date.now().toString(36)}.png`);
            fs.writeFileSync(beforePath, Buffer.from(m[1], 'base64'));
            const ev = await browserBridge.exec('eval', { tabId: shot.tabId || tabId, code: probeCode }, 15000).catch(() => ({ value: {} }));
            const state = { at: new Date().toISOString(), tabId: shot.tabId || tabId, url: shot.url, title: shot.title, beforePath, metrics: ev?.value || {} };
            writeFileAtomic(beforeStateFile, JSON.stringify(state, null, 2), 'utf8');
            return sendJson(res, 200, { ok: true, data: state });
          }

          let prev = null;
          try { prev = JSON.parse(fs.readFileSync(beforeStateFile, 'utf8')); } catch {}
          if (!prev || !prev.beforePath || !fs.existsSync(prev.beforePath)) {
            throw new Error('Primero ejecuta "before" para guardar la captura ANTES.');
          }
          const tabId = params.tabId || prev.tabId;
          if (params.reload !== false) {
            await browserBridge.exec('reload', { tabId }, 15000).catch(() => {});
            await new Promise((r) => setTimeout(r, 1400));
          }
          const shot = await browserBridge.exec('screenshot', { tabId }, 20000);
          const m = String(shot?.dataUrl || '').match(/^data:image\/png;base64,(.+)$/);
          if (!m) throw new Error('No se pudo capturar la imagen DESPUÉS.');
          const afterPath = path.join(capDir, `despues-${Date.now().toString(36)}.png`);
          fs.writeFileSync(afterPath, Buffer.from(m[1], 'base64'));
          const ev = await browserBridge.exec('eval', { tabId: shot.tabId || tabId, code: probeCode }, 15000).catch(() => ({ value: {} }));
          const cur = ev?.value || {};
          const pm = prev.metrics || {};

          const comparePath = path.join(capDir, `antes-despues-${Date.now().toString(36)}.jpg`);
          await visionTools.stitchContactSheet([prev.beforePath, afterPath], comparePath, {
            cols: 2, cellW: 640, cellH: 400, labels: ['ANTES', 'DESPUES']
          });
          brain.recordRecentFile?.(comparePath, 'antes-despues');

          const issues = [];
          if (cur.textLen === 0 && (pm.textLen || 0) > 0) issues.push('La pantalla quedó en blanco tras el cambio (posible error de JS/compilación)');
          if (cur.overflowX && !pm.overflowX) issues.push('Se introdujo desborde horizontal (overflow-x)');
          if ((cur.brokenImages || 0) > (pm.brokenImages || 0)) issues.push(`Imágenes rotas nuevas: ${cur.brokenImages}`);
          if ((cur.unlabeledButtons || 0) > (pm.unlabeledButtons || 0)) issues.push(`Botones nuevos sin texto ni aria-label: ${cur.unlabeledButtons}`);
          if ((cur.tinyText || 0) > (pm.tinyText || 0)) issues.push(`Texto nuevo menor a 12px detectado (${cur.tinyText} elementos)`);

          return sendJson(res, 200, {
            ok: true,
            data: {
              tabId: shot.tabId || tabId,
              url: shot.url,
              title: shot.title,
              beforePath: prev.beforePath,
              afterPath,
              comparePath,
              beforeMetrics: pm,
              afterMetrics: cur,
              issues,
              status: issues.length ? 'AUTO_CORREGIR' : 'OK'
            }
          });
        }
        await quietIfBusy(action, params);
        const data = await browserBridge.exec(action, params, action === 'wa_get_audios' ? 60000 : action === 'yt_videos' ? 25000 : action === 'fullscreen' ? 15000 : action === 'views' || action === 'fetch_file' ? 60000 : 20000);
        if (action === 'wa_get_audios' && Array.isArray(data?.audios)) {
          const audios = visionTools.saveWaAudios(data.audios, path.join(config.downloadDir, 'WhatsApp'));
          for (const a of audios) if (a.path) brain.recordRecentFile?.(a.path, 'descargado');
          return sendJson(res, 200, { ok: true, data: { tabId: data.tabId, audios } });
        }
        if (action === 'views' && Array.isArray(data?.views)) {
          const capDir = path.join(config.downloadDir, 'Capturas');
          fs.mkdirSync(capDir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          for (const v of data.views) {
            v.files = v.parts.map((b64, i) => {
              const file = path.join(capDir, `vista-${stamp}-${v.width}-${i + 1}.png`);
              fs.writeFileSync(file, Buffer.from(b64, 'base64'));
              return file;
            });
            delete v.parts;
          }
          return sendJson(res, 200, { ok: true, data });
        }
        if (action === 'screenshot' && data?.dataUrl) {
          const m = String(data.dataUrl).match(/^data:image\/png;base64,(.+)$/);
          if (m) {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const capDir = path.join(config.downloadDir, 'Capturas');
            fs.mkdirSync(capDir, { recursive: true });
            const fullPath = path.join(capDir, `web-${stamp}.png`);
            fs.writeFileSync(fullPath, Buffer.from(m[1], 'base64'));
            brain.recordRecentFile?.(fullPath, 'captura-web');
            return sendJson(res, 200, { ok: true, data: { path: fullPath, title: data.title, url: data.url } });
          }
        }
        return sendJson(res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(res, 502, { ok: false, message: e.message });
      }
    }

    return NEXT;
  };
};
