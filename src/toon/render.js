/**
 * Corvy — Graba una caricatura: sirve la página del dibujo, la abre en un navegador invisible y pasa cada cuadro a
 * ffmpeg. Solo escucha en este equipo y se cierra al terminar.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn, execFile } = require('child_process');
const paths = require('../paths');
const { withBrowser } = require('../lib/headless');

const PAGE = path.join(__dirname, 'page');
const FONTS = path.join(__dirname, '..', '..', 'data', 'fonts');
const FACES = ['900-italic', '800-normal'];
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
const typeOf = (f) => TYPES[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';

/** Letras de los títulos: se bajan una vez y quedan guardadas. */
async function fonts() {
  const out = {};
  for (const face of FACES) {
    const file = path.join(FONTS, `montserrat-${face}.woff2`);
    if (!fs.existsSync(file)) {
      const r = await fetch(`https://cdn.jsdelivr.net/fontsource/fonts/montserrat@latest/latin-${face}.woff2`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
      const data = r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (!data || data.subarray(0, 4).toString() !== 'wOF2') throw new Error('No pude bajar la letra de los títulos: la primera vez se necesita internet.');
      fs.mkdirSync(FONTS, { recursive: true });
      fs.writeFileSync(`${file}.${process.pid}`, data);
      fs.renameSync(`${file}.${process.pid}`, file);
    }
    out[face] = file;
  }
  return out;
}

const threeDir = () => { try { return path.dirname(require.resolve('three')); } catch { throw new Error('Falta la pieza 3D "three". En la carpeta de Corvy: npm install'); } };

/** Un tramo del video: recibe cuadros en cualquier orden y los entrega a ffmpeg en el suyo. */
function encoder(out, count, { fps, width, height, crf, preset }) {
  const ff = spawn(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', '-', '-vf', `scale=${width}:${height}:flags=lanczos:out_color_matrix=bt709:out_range=tv`, '-c:v', 'libx264', '-crf', String(crf), '-preset', preset, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-video_track_timescale', '15360', '-f', 'mp4', out], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let error = '';
  let next = 0;
  let chain = Promise.resolve();
  const waiting = new Map();
  ff.stderr.on('data', (d) => { error = `${error}${d}`.slice(-800); });
  ff.stdin.on('error', () => {});
  const done = new Promise((ok) => { ff.on('error', (e) => { error = e.message; ok(1); }); ff.on('close', ok); });
  const push = async () => {
    while (waiting.has(next)) {
      const b = waiting.get(next);
      waiting.delete(next);
      next += 1;
      if (!ff.stdin.write(b)) await Promise.race([new Promise((ok) => ff.stdin.once('drain', ok)), done]);
    }
  };
  return {
    add: (i, b) => { waiting.set(i, b); chain = chain.then(push); return chain; },
    alive: () => { if (ff.exitCode !== null) throw new Error(`ffmpeg: ${error.trim() || 'se cerró antes de tiempo'}`); },
    end: async () => { await chain; ff.stdin.end(); if (await done) throw new Error(`ffmpeg: ${error.trim()}`); if (next !== count) throw new Error(`Faltaron cuadros: ${next} de ${count}.`); },
    kill: async () => { ff.stdin.destroy(); ff.kill(); await done; }
  };
}

/**
 * times: segundos sueltos → devuelve sus imágenes. segments: [{ from, to, out }] → graba cada tramo en su archivo, sin
 * sonido. width: ancho final. pages: cuántas pestañas dibujan a la vez.
 */
async function record(plan, { times = null, segments = [], fps = plan.fps, width = 1080, crf = 16, preset = 'veryfast', pages = 2, onProgress } = {}) {
  const files = await fonts();
  const three = threeDir();
  const height = Math.round((width * 16) / 9 / 2) * 2;
  const shots = [];
  let current = null;
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, 'http://x');
    const send = (file) => fs.readFile(file, (e, data) => { r.writeHead(e ? 404 : 200, { 'content-type': typeOf(file) }); r.end(e ? '' : data); });
    if (url.pathname === '/') return send(path.join(PAGE, 'index.html'));
    if (url.pathname.startsWith('/page/')) return send(path.join(PAGE, path.basename(url.pathname)));
    if (url.pathname.startsWith('/three/')) return send(path.join(three, path.basename(url.pathname)));
    if (url.pathname.startsWith('/font/') && files[path.basename(url.pathname)]) return send(files[path.basename(url.pathname)]);
    if (url.pathname === '/logo' && plan.ending?.logo) return send(plan.ending.logo);
    if (url.pathname === '/frame' && q.method === 'POST') {
      const parts = [];
      q.on('data', (d) => parts.push(d));
      q.on('end', async () => {
        const i = Number(url.searchParams.get('i'));
        const b = Buffer.concat(parts);
        if (times) shots[i] = b; else await current.add(i, b);
        r.end('ok');
      });
      return undefined;
    }
    r.writeHead(404);
    return r.end();
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const frames = (s) => Math.round((s.to - s.from) * fps);
  const total = times ? times.length : segments.reduce((n, s) => n + frames(s), 0);
  try {
    await withBrowser(async ({ open }) => {
      const tabs = await Promise.all(Array.from({ length: times || plan.careful ? 1 : pages }, async () => {
        const p = await open(`http://127.0.0.1:${server.address().port}/`, { width: 540, height: 960, motion: true });
        await p.evaluate('new Promise((ok,no)=>{const t=Date.now();(function w(){window.prep?ok(1):Date.now()-t>15000?no(new Error("La página del dibujo no cargó.")):setTimeout(w,50)})()})');
        await p.evaluate(`window.prep(${JSON.stringify(plan)})`);
        return p;
      }));
      if (times) { for (let i = 0; i < total; i++) await tabs[0].evaluate(`window.send(${i},${times[i]},0.92)`); await tabs[0].evaluate('window.flush()'); return; }
      let done = 0;
      for (const s of segments) {
        const count = frames(s);
        current = encoder(s.out, count, { fps, width, height, crf, preset });
        try {
          await Promise.all(tabs.map(async (p, k) => {
            for (let i = k; i < count; i += tabs.length) {
              current.alive();
              await p.evaluate(`window.send(${i},${s.from + i / fps},0.95)`);
              done += 1;
              if (done % 20 === 0) onProgress?.(done, total);
            }
            await p.evaluate('window.flush()');
          }));
          await current.end();
        } catch (e) { await current.kill(); fs.rmSync(s.out, { force: true }); throw e; }
      }
    }, { timeout: 60000 + total * 2500, gpu: true });
    return { frames: total, shots };
  } finally { server.closeAllConnections?.(); server.close(); }
}

/** Junta varias imágenes en una sola hoja. */
async function sheet(shots, file, { width = 300, columns = 6 } = {}) {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-toon-'));
  try {
    shots.forEach((b, i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}.jpg`), b));
    const cols = Math.min(columns, shots.length);
    await new Promise((ok, no) => execFile(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(dir, '%03d.jpg'), '-vf', `scale=${width}:-2,tile=${cols}x${Math.ceil(shots.length / cols)}:padding=4`, '-frames:v', '1', file], { windowsHide: true }, (e, _o, err) => (e ? no(new Error(`ffmpeg: ${String(err).trim()}`)) : ok())));
    return file;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { record, sheet, fonts, threeDir };
