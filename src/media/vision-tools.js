/**
 * Corvy — Herramientas locales de visión (0 tokens IA):
 *   1. stitchContactSheet(imgPaths, outPath, cols): une varias imágenes o frames en una sola grilla numerada con ffmpeg.
 *   2. buildImagesSheet(candidates, downloadDir): descarga miniaturas, crea hoja de contacto y guarda índice en data/last-images.json.
 *   3. saveChosenImages(indices, outDir, prefix): descarga solo las imágenes aprobadas por Corvy.
 * Autotest: node src/vision-tools.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');

const FFMPEG_BIN = require('../paths').ffmpeg();
const ROOT_DIR = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const YTDLP_BIN = path.join(ROOT_DIR, 'tools', 'yt-dlp.exe');
const OCR_PS1 = path.join(__dirname, '..', 'documents', 'ocr.ps1');
const voiceNote = require('../meetings/voice-note');
const LAST_IMAGES_PATH = path.join(DATA_DIR, 'last-images.json');

function runFfmpeg(args, timeout = 25000) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG_BIN, args, { windowsHide: true, timeout }, (err, _out, stderr) => {
      if (err) reject(new Error((stderr || err.message).slice(-300)));
      else resolve();
    });
  });
}

async function fetchBuffer(url, timeoutMs = 10000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
      }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const ct = String(r.headers.get('content-type') || '');
    const buf = Buffer.from(await r.arrayBuffer());
    return { buf, ct };
  } finally {
    clearTimeout(t);
  }
}

function extFromMime(ct, url = '') {
  if (/png/i.test(ct)) return '.png';
  if (/webp/i.test(ct)) return '.webp';
  if (/gif/i.test(ct)) return '.gif';
  if (/jpe?g/i.test(ct)) return '.jpg';
  const m = String(url).match(/\.(png|jpe?g|webp|gif)(?=$|[?#])/i);
  return m ? `.${m[1].toLowerCase().replace('jpeg', 'jpg')}` : '.jpg';
}

/**
 * Une imágenes locales en una sola grilla JPG numerada (para gastar 1 sola lectura visual en vez de N).
 */
async function stitchContactSheet(files, outPath, { cols = 3, cellW = 360, cellH = 240, labels = null } = {}) {
  if (!files.length) throw new Error('Sin imágenes para armar la hoja.');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-sheet-'));
  try {
    const prepped = [];
    for (let i = 0; i < files.length; i++) {
      const dst = path.join(tmpDir, `tile-${i}.jpg`);
      const lbl = String(labels?.[i] ?? i).replace(/[:'\\]/g, '');
      const vf = [
        `scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease`,
        `pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=#0e1c21`,
        `drawbox=x=6:y=6:w=42:h=28:color=black@0.78:t=fill`,
        `drawtext=text='${lbl}':x=16:y=11:fontsize=20:fontcolor=#f9d4ba`
      ].join(',');
      try {
        await runFfmpeg(['-y', '-i', files[i], '-frames:v', '1', '-vf', vf, '-q:v', '3', dst]);
        if (fs.existsSync(dst)) prepped.push(dst);
      } catch {
        // Fallback si alguna build de ffmpeg no trae drawtext (libfreetype): sin texto, orden izquierda-derecha.
        const vfNoText = `scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=#0e1c21`;
        await runFfmpeg(['-y', '-i', files[i], '-frames:v', '1', '-vf', vfNoText, '-q:v', '3', dst]);
        if (fs.existsSync(dst)) prepped.push(dst);
      }
    }
    if (!prepped.length) throw new Error('ffmpeg no pudo procesar ninguna imagen.');
    const useCols = Math.min(cols, prepped.length);
    const rows = Math.ceil(prepped.length / useCols);
    const inputs = prepped.flatMap((p) => ['-i', p]);
    const concat = prepped.map((_, i) => `[${i}:v]`).join('') + `concat=n=${prepped.length}:v=1:a=0,tile=${useCols}x${rows}:padding=6:color=#081216[out]`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await runFfmpeg(['-y', ...inputs, '-filter_complex', concat, '-map', '[out]', '-q:v', '3', outPath]);
    return { path: outPath, count: prepped.length };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function buildImagesSheet(candidates, outDir) {
  const list = (Array.isArray(candidates) ? candidates : []).filter((c) => c && c.src).slice(0, 9);
  if (!list.length) throw new Error('No encontré imágenes válidas en esta pestaña.');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-imgs-'));
  const saved = [];
  const meta = [];
  try {
    await Promise.all(list.map(async (c, i) => {
      try {
        let buf;
        let ct = '';
        if (String(c.src).startsWith('data:image/')) {
          const m = c.src.match(/^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i);
          if (!m) return;
          ct = m[1];
          buf = Buffer.from(m[2], 'base64');
        } else {
          const res = await fetchBuffer(c.thumb || c.src, 8000);
          buf = res.buf;
          ct = res.ct;
        }
        if (!buf || buf.length < 1500) return;
        const f = path.join(tmpDir, `cand-${i}${extFromMime(ct, c.src)}`);
        fs.writeFileSync(f, buf);
        saved.push({ idx: i, file: f, item: c });
      } catch {}
    }));
    saved.sort((a, b) => a.idx - b.idx);
    if (!saved.length) throw new Error('No se pudieron descargar miniaturas de la página.');
    const reindexed = saved.map((s, idx) => {
      meta.push({ idx, url: s.item.full || s.item.src, thumb: s.item.src, alt: s.item.alt || '', width: s.item.width || 0, height: s.item.height || 0 });
      return s.file;
    });
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeFileAtomic(LAST_IMAGES_PATH, JSON.stringify({ at: new Date().toISOString(), items: meta }, null, 2), 'utf8');
    const sheetPath = path.join(outDir, `imagenes-hoja-${Date.now().toString(36)}.jpg`);
    await stitchContactSheet(reindexed, sheetPath, { cols: 3, cellW: 360, cellH: 240, labels: meta.map((m) => `#${m.idx}`) });
    return { sheetPath, items: meta };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function saveChosenImages(indices, outDir, prefix = 'img') {
  let savedList = [];
  try { savedList = JSON.parse(fs.readFileSync(LAST_IMAGES_PATH, 'utf8')).items || []; } catch {}
  const picked = indices
    .map((n) => savedList.find((x) => x.idx === Number(n)))
    .filter(Boolean);
  if (!picked.length) throw new Error('No hay imágenes guardadas con esos índices. Ejecuta primero images.');
  fs.mkdirSync(outDir, { recursive: true });
  const downloaded = [];
  const safePrefix = String(prefix || 'img').replace(/[^a-z0-9_-]/gi, '_').slice(0, 30) || 'img';
  for (const item of picked) {
    try {
      const { buf, ct } = await fetchBuffer(item.url, 12000);
      if (!buf || buf.length < 1000) throw new Error('Archivo vacío');
      const outFile = path.join(outDir, `${safePrefix}-${item.idx}-${Date.now().toString(36).slice(-4)}${extFromMime(ct, item.url)}`);
      fs.writeFileSync(outFile, buf);
      downloaded.push({ idx: item.idx, path: outFile, bytes: buf.length, url: item.url });
    } catch (e) {
      downloaded.push({ idx: item.idx, error: e.message, url: item.url });
    }
  }
  return downloaded;
}

function saveWaAudios(audios, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return audios.map((a, i) => {
    if (!a.base64) return { index: i + 1, error: a.error || 'Audio vacío' };
    const buf = Buffer.from(a.base64, 'base64');
    const file = path.join(outDir, `audio-${stamp}-${i + 1}.ogg`);
    fs.writeFileSync(file, buf);
    return { index: i + 1, path: file, bytes: buf.length };
  });
}

function runOcrOnFiles(files, timeout = 25000) {
  if (!files.length || !fs.existsSync(OCR_PS1)) return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR_PS1, ...files],
      { encoding: 'utf8', windowsHide: true, timeout },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(String(stdout).split(/\r?\n=====\r?\n/).map((s) => s.trim()));
      }
    );
  });
}

function dedupeFrameOcr(rawBlocks, labels) {
  const out = [];
  let prevLines = new Set();
  for (let i = 0; i < rawBlocks.length; i++) {
    const lines = String(rawBlocks[i] || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length >= 2);
    const fresh = lines.filter((l) => !prevLines.has(l.toLowerCase()));
    prevLines = new Set(lines.map((l) => l.toLowerCase()));
    if (fresh.length) out.push(`[${labels[i] || `#${i}`}] ${fresh.join(' | ')}`);
  }
  return out.join('\n');
}

async function saveVideoFramesSheet(framesDataUrls, outDir, rect = null) {
  if (!Array.isArray(framesDataUrls) || !framesDataUrls.length) throw new Error('Sin frames capturados.');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-vframes-'));
  try {
    const files = [];
    const labels = [];
    const canCrop = rect && rect.width >= 120 && rect.height >= 120;
    for (let i = 0; i < framesDataUrls.length; i++) {
      const f = framesDataUrls[i];
      const m = String(f.dataUrl || '').match(/^data:image\/(?:png|jpeg|webp);base64,(.+)$/i);
      if (!m) continue;
      const rawP = path.join(tmpDir, `raw-${i}.png`);
      fs.writeFileSync(rawP, Buffer.from(m[1], 'base64'));
      let useP = rawP;
      if (canCrop) {
        const cropP = path.join(tmpDir, `f-${i}.png`);
        const vf = `crop=min(${rect.width}\\,iw-${rect.x}):min(${rect.height}\\,ih-${rect.y}):${rect.x}:${rect.y}`;
        try {
          await runFfmpeg(['-y', '-i', rawP, '-vf', vf, '-frames:v', '1', cropP], 10000);
          if (fs.existsSync(cropP) && fs.statSync(cropP).size > 500) useP = cropP;
        } catch {}
      }
      files.push(useP);
      labels.push(f.stamp || `#${i}`);
    }
    if (!files.length) throw new Error('Frames inválidos.');
    const sheetPath = path.join(outDir, `video-frames-${Date.now().toString(36)}.jpg`);
    const isVertical = canCrop && rect.height > rect.width * 1.15;
    const [ocrBlocks] = await Promise.all([
      runOcrOnFiles(files),
      stitchContactSheet(files, sheetPath, isVertical ? { cols: 4, cellW: 270, cellH: 480, labels } : { cols: 2, cellW: 480, cellH: 270, labels })
    ]);
    const ocrText = dedupeFrameOcr(ocrBlocks, labels);
    return { sheetPath, ocrText };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function transcribeVideoAudio({ url, audioDataUrl } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-vaudio-'));
  try {
    // 1. Audio/MP4 extraído directamente desde la sesión del navegador
    if (audioDataUrl && /^data:[^;]+;base64,/i.test(audioDataUrl)) {
      const b64 = audioDataUrl.replace(/^data:[^;]+;base64,/i, '');
      const f = path.join(tmpDir, 'browser-media.mp4');
      fs.writeFileSync(f, Buffer.from(b64, 'base64'));
      const txt = await voiceNote.transcribe(f).catch(() => '');
      if (txt) return txt;
    }
    // 2. Respaldo con yt-dlp local (Instagram Reels, YouTube, TikTok, X, etc.)
    if (url && /^https?:/i.test(url) && fs.existsSync(YTDLP_BIN)) {
      const outTpl = path.join(tmpDir, 'dl.%(ext)s');
      await new Promise((resolve) => {
        execFile(
          YTDLP_BIN,
          ['--no-playlist', '--no-warnings', '-f', 'ba/b', '--max-filesize', '45M', '-o', outTpl, url],
          { windowsHide: true, timeout: 35000 },
          () => resolve()
        );
      });
      const hit = fs.readdirSync(tmpDir).find((n) => n.startsWith('dl.'));
      if (hit) {
        const txt = await voiceNote.transcribe(path.join(tmpDir, hit)).catch(() => '');
        if (txt) return txt;
      }
    }
    return '';
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

function probeVideoDuration(videoFile) {
  return new Promise((resolve) => {
    execFile(FFMPEG_BIN, ['-i', videoFile], { windowsHide: true, timeout: 10000 }, (_e, _o, stderr) => {
      const m = String(stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (!m) return resolve(0);
      resolve(Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])));
    });
  });
}

/**
 * Analiza un video 100% en segundo plano con yt-dlp + ffmpeg + Windows OCR + Google Speech/Whisper,
 * sin depender de captureVisibleTab (funciona aunque Brave esté minimizado o el usuario esté jugando).
 */
async function analyzeVideoOffline(url, outDir, { audioDataUrl = '' } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-voff-'));
  try {
    let videoFile = null;
    let info = {};
    if (audioDataUrl && /^data:video\/[^;]+;base64,/i.test(audioDataUrl)) {
      const b64 = audioDataUrl.replace(/^data:[^;]+;base64,/i, '');
      videoFile = path.join(tmpDir, 'browser.mp4');
      fs.writeFileSync(videoFile, Buffer.from(b64, 'base64'));
    } else if (url && /^https?:/i.test(url) && fs.existsSync(YTDLP_BIN)) {
      const outTpl = path.join(tmpDir, 'vid.%(ext)s');
      await new Promise((resolve) => {
        execFile(
          YTDLP_BIN,
          ['--no-playlist', '--no-warnings', '--write-info-json', '-f', 'b[ext=mp4]/b', '--max-filesize', '55M', '-o', outTpl, url],
          { windowsHide: true, timeout: 45000 },
          () => resolve()
        );
      });
      const files = fs.readdirSync(tmpDir);
      const infoFile = files.find((f) => f.endsWith('.info.json'));
      if (infoFile) {
        try { info = JSON.parse(fs.readFileSync(path.join(tmpDir, infoFile), 'utf8')); } catch {}
      }
      const mediaFile = files.find((f) => f.startsWith('vid.') && !f.endsWith('.json') && !f.endsWith('.part'));
      if (mediaFile) videoFile = path.join(tmpDir, mediaFile);
    }
    if (!videoFile || !fs.existsSync(videoFile)) return null;

    const duration = Math.round(Number(info.duration) || (await probeVideoDuration(videoFile)) || 0);
    const fracs = [0.08, 0.20, 0.32, 0.44, 0.56, 0.68, 0.80, 0.92];
    const stamps = duration > 3
      ? [...new Set(fracs.map((f) => Math.max(0, Math.min(duration - 0.3, Math.round(duration * f * 10) / 10))))]
      : [0];

    const frameFiles = [];
    const labels = [];
    for (let i = 0; i < stamps.length; i++) {
      const sec = stamps[i];
      const dst = path.join(tmpDir, `f-${i}.png`);
      try {
        await runFfmpeg(['-y', '-ss', String(sec), '-i', videoFile, '-frames:v', '1', dst], 12000);
        if (fs.existsSync(dst) && fs.statSync(dst).size > 500) {
          frameFiles.push(dst);
          const whole = Math.floor(sec);
          labels.push(`${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`);
        }
      } catch {}
    }

    fs.mkdirSync(outDir, { recursive: true });
    const sheetPath = frameFiles.length ? path.join(outDir, `video-frames-${Date.now().toString(36)}.jpg`) : null;
    const isVertical = Number(info.height) > Number(info.width) * 1.15;
    const [ocrBlocks, , audioTranscript] = await Promise.all([
      frameFiles.length ? runOcrOnFiles(frameFiles) : Promise.resolve([]),
      frameFiles.length
        ? stitchContactSheet(frameFiles, sheetPath, isVertical ? { cols: 4, cellW: 270, cellH: 480, labels } : { cols: 2, cellW: 480, cellH: 270, labels }).catch(() => null)
        : Promise.resolve(null),
      voiceNote.transcribe(videoFile).catch(() => '')
    ]);

    return {
      url: info.webpage_url || url,
      title: info.title || info.fulltitle || '',
      caption: String(info.description || '').replace(/\s+/g, ' ').trim().slice(0, 2000),
      duration,
      transcript: '',
      audioTranscript: audioTranscript || '',
      ocrText: dedupeFrameOcr(ocrBlocks, labels),
      framesSheet: sheetPath && fs.existsSync(sheetPath) ? sheetPath : null,
      offline: true
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { stitchContactSheet, buildImagesSheet, saveChosenImages, saveWaAudios, saveVideoFramesSheet, transcribeVideoAudio, analyzeVideoOffline, dedupeFrameOcr, runOcrOnFiles, LAST_IMAGES_PATH };

if (require.main === module) {
  const assert = require('assert');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-vtest-'));
  const img1 = path.join(tmp, 'a.png');
  const img2 = path.join(tmp, 'b.png');
  const out = path.join(tmp, 'sheet.jpg');
  (async () => {
    // Sin ffmpeg instalado (por ejemplo en CI) se prueba solo lo que no lo necesita.
    const hasFfmpeg = await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=1', '-frames:v', '1', img1]).then(() => true, (e) => { if (/ENOENT/.test(e.message)) return false; throw e; });
    if (hasFfmpeg) {
      await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1', '-frames:v', '1', img2]);
      const res = await stitchContactSheet([img1, img2], out, { cols: 2, labels: ['#0', '#1'] });
      assert.strictEqual(res.count, 2);
      assert.ok(fs.existsSync(out) && fs.statSync(out).size > 1000);
    }
    const [okAudio, badAudio] = saveWaAudios([{ base64: Buffer.from('OggS').toString('base64') }, { error: 'sin src' }], path.join(tmp, 'wa'));
    assert.strictEqual(fs.readFileSync(okAudio.path, 'utf8'), 'OggS');
    assert.deepStrictEqual(badAudio, { index: 2, error: 'sin src' });
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(hasFfmpeg ? 'OK vision-tools.js' : 'OK vision-tools.js (sin ffmpeg: se omite la hoja de contactos)');
  })().catch((e) => { console.error(e); process.exit(1); });
}
