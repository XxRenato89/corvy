/**
 * Corvy — Navegador invisible, con perfil limpio y manejado directo por CDP: mide y captura páginas.
 * No usa --screenshot ni --dump-dom: en las versiones nuevas de Brave se quedan pegados.
 * Autotest: node src/lib/headless.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

/** Abre el navegador, entrega open({ width, height, mobile }) y lo cierra siempre al terminar. gpu: usa la tarjeta de video (escenas 3D). */
async function withBrowser(fn, { timeout = 90000, gpu = false } = {}) {
  const exe = process.env.CORVY_BROWSER || require('../paths').browserExe(['chrome', 'brave', 'edge']);
  if (!exe) throw new Error('No encontré Chrome, Brave ni Edge.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-web-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ...(gpu ? [...(process.env.CORVY_GPU_FLAGS ? process.env.CORVY_GPU_FLAGS.split(' ') : ['--use-angle=d3d11']), '--ignore-gpu-blocklist', '--enable-gpu', '--disable-frame-rate-limit'] : ['--disable-gpu']), '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync', '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--hide-scrollbars', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let failed = null;
  child.on('error', (e) => { failed = e; });
  let ws;
  let timer;
  const limit = new Promise((_, no) => { timer = setTimeout(() => no(new Error('El navegador se demoró demasiado.')), timeout); });
  limit.catch(() => {});
  try {
    const work = (async () => {
      const portFile = path.join(profile, 'DevToolsActivePort');
      let lines = [];
      for (let i = 0; i < 200 && lines.length < 2; i++) {
        if (failed) throw failed;
        await new Promise((r) => setTimeout(r, 100));
        try { lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/); } catch {}
      }
      if (lines.length < 2) throw new Error('El navegador no abrió.');
      ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
      await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('No pude conectarme al navegador.')); });
      let id = 0;
      const pending = new Map();
      const waiting = [];
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.no(new Error(m.error.message)); else p.ok(m.result); return; }
        const k = waiting.findIndex((w) => w.method === m.method && w.sessionId === m.sessionId);
        if (k >= 0) waiting.splice(k, 1)[0].ok(m.params);
      };
      const send = (method, params = {}, sessionId) => new Promise((ok, no) => { pending.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
      const open = async (url, { width = 1280, height = 900, mobile = false, motion = false } = {}) => {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const call = (m, p) => send(m, p, sessionId);
        await call('Page.enable');
        const size = (w, h) => call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
        await size(width, height);
        // Sin animaciones salvo que se pidan: las capturas salen con todo en su lugar.
        await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion ? 'no-preference' : 'reduce' }] });
        if (motion) await call('Emulation.setFocusEmulationEnabled', { enabled: true });
        const loaded = new Promise((ok) => waiting.push({ method: 'Page.loadEventFired', sessionId, ok }));
        const nav = await call('Page.navigate', { url });
        if (nav.errorText) throw new Error(`No abrió ${url}: ${nav.errorText}`);
        await Promise.race([loaded, new Promise((r) => setTimeout(r, 25000).unref())]);
        const evaluate = async (expression) => {
          const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'Falló la medición.');
          return r.result.value;
        };
        // Letras e imágenes listas, con un máximo para no esperar a algo que nunca llega.
        await evaluate('Promise.race([Promise.all([document.fonts.ready,...[...document.images].filter(i=>i.loading!=="lazy").map(i=>i.decode().catch(()=>{}))]),new Promise(r=>setTimeout(r,8000))]).then(()=>1)');
        return {
          evaluate, size,
          shot: async (file) => { const { data } = await call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(data, 'base64')); return file; },
          close: () => send('Target.closeTarget', { targetId })
        };
      };
      return fn({ open });
    })();
    work.catch(() => {});
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
    try { ws?.close(); } catch {}
    // Solo el navegador que abrí yo, con sus procesos hijos.
    if (child.pid && child.exitCode === null) await new Promise((ok) => (process.platform === 'win32' ? execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, ok) : (child.kill(), ok())));
    fs.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }, () => {});
  }
}

module.exports = { withBrowser };

if (require.main === module) {
  (async () => {
    if (!require('../paths').browserExe(['chrome', 'brave', 'edge'])) return console.log('OK headless.js (sin navegador: no probé)');
    const assert = require('assert');
    const file = path.join(os.tmpdir(), `corvy-headless-${process.pid}.png`);
    await withBrowser(async ({ open }) => {
      const p = await open('data:text/html,<meta name=viewport content="width=device-width"><h1>Hola</h1>', { width: 390, height: 700, mobile: true });
      assert.deepStrictEqual(await p.evaluate('[innerWidth, document.querySelector("h1").textContent]'), [390, 'Hola']);
      await p.shot(file);
    });
    assert.strictEqual(fs.readFileSync(file).readUInt32BE(16), 390);
    fs.rmSync(file);
    console.log('OK headless.js');
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
