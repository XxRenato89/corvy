#!/usr/bin/env node
/**
 * Corvy — QA de una web antes de publicarla, sin dependencias.
 *
 *   node qa-web.js links <url> [--depth 1] [--max 60]   links e imágenes rotos, imágenes pesadas (>400 KB)
 *   node qa-web.js shots <url> [<url> ...] [--out carpeta] [--widths 390,768,1280]   capturas celular (390 px) y PC (1440 px) con Chrome headless
 *   node qa-web.js selftest
 *
 * Lo que no hace (usa el navegador real con browser-ctl): clics reales, consola de errores, gestos.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const HEAVY = 400 * 1024;

function assets(html, base) {
  const abs = (u) => { try { return new URL(u.replace(/&amp;/g, '&'), base).href.split('#')[0]; } catch { return ''; } };
  const pages = [...html.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => abs(m[1]));
  const imgs = [...html.matchAll(/<img\s[^>]*src="([^"]+)"/g)].map((m) => abs(m[1]));
  const origin = new URL(base).origin;
  return {
    pages: [...new Set(pages)].filter((u) => u.startsWith(origin)),
    imgs: [...new Set(imgs)].filter((u) => /^https?:/.test(u)),
  };
}

async function check(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    return { url, status: r.status, bytes: buf.length, html: (r.headers.get('content-type') || '').includes('html') ? buf.toString('utf8') : '' };
  } catch (e) { return { url, status: 0, bytes: 0, error: e.message, html: '' }; }
}

async function links(start, depth = 1, max = 60) {
  const seen = new Map();
  let frontier = [start];
  const imgs = new Set();
  for (let d = 0; d <= depth && frontier.length; d++) {
    const next = [];
    for (const u of frontier) {
      if (seen.has(u) || seen.size >= max) continue;
      const r = await check(u);
      seen.set(u, r);
      if (r.html) {
        const a = assets(r.html, u);
        a.imgs.forEach((i) => imgs.add(i));
        next.push(...a.pages);
      }
    }
    frontier = next;
  }
  const imgRes = [];
  for (const i of imgs) imgRes.push(await check(i));
  const broken = [...seen.values(), ...imgRes].filter((r) => r.status < 200 || r.status >= 400);
  const heavy = imgRes.filter((r) => r.bytes > HEAVY).sort((a, b) => b.bytes - a.bytes);
  for (const r of broken) console.log(`ROTO ${r.status || r.error} ${r.url}`);
  for (const r of heavy) console.log(`PESADA ${(r.bytes / 1024).toFixed(0)} KB ${r.url}`);
  const total = imgRes.reduce((s, r) => s + r.bytes, 0);
  console.log(`RESUMEN: ${seen.size} páginas, ${imgRes.length} imágenes (${(total / 1048576).toFixed(1)} MB), ${broken.length} rotos, ${heavy.length} pesadas.`);
  return { broken, heavy };
}

const chromePath = () => require('../paths').browserExe(['chrome', 'brave', 'edge']);

// Ventanas altas para ver casi toda la página en una sola imagen.
const SIZES = [['celular', 390, 2400], ['pc', 1440, 2400]];
const sizeLabel = (w) => (w < 600 ? 'celular' : w < 1024 ? 'tablet' : 'pc');
/** "390,768,1280" -> [['celular-390',390,2400], ...]; vacío = tamaños por defecto. */
function parseWidths(str) {
  const ws = String(str || '').split(',').map((x) => parseInt(x, 10)).filter((n) => n >= 280 && n <= 3840);
  return ws.length ? ws.map((w) => [`${sizeLabel(w)}-${w}`, w, 2400]) : SIZES;
}

async function shots(urls, outDir, sizes = SIZES) {
  const bin = chromePath();
  if (!bin) throw new Error('No encontré Chrome, Brave ni Edge');
  fs.mkdirSync(outDir, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-qa-'));
  for (const [i, url] of urls.entries()) {
    for (const [label, w, h] of sizes) {
      const file = path.join(outDir, `qa-${i + 1}-${label}.png`);
      // Chrome headless no baja de ~500 px de ancho: el celular se simula con un iframe de 390 px dentro de la página.
      let target = url;
      if (w < 500) {
        const frame = path.join(profile, `frame-${i}.html`);
        fs.writeFileSync(frame, `<!doctype html><body style="margin:0;background:#888"><iframe src="${url.replace(/"/g, '&quot;')}" style="width:${w}px;height:${h}px;border:0;background:#fff"></iframe></body>`);
        target = `file:///${frame.replace(/\\/g, '/')}`;
      }
      await new Promise((res) => execFile(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${profile}`,
        `--window-size=${Math.max(w, 520)},${h}`, '--virtual-time-budget=8000', `--screenshot=${file}`, target], { timeout: 60000, windowsHide: true }, () => res()));
      console.log(fs.existsSync(file) ? `[ARCHIVO: ${file}]` : `FALLO captura ${label} ${url}`);
    }
  }
  fs.rmSync(profile, { recursive: true, force: true });
}

function selftest() {
  const assert = require('assert');
  const a = assets('<a href="/x">x</a><a href="https://otro.com/y">y</a><img alt="" src="/i.jpg"><img src="https://cdn.com/j.png">', 'https://s.cl/p');
  assert.deepStrictEqual(a.pages, ['https://s.cl/x']);
  assert.deepStrictEqual(a.imgs, ['https://s.cl/i.jpg', 'https://cdn.com/j.png']);
  assert.deepStrictEqual(parseWidths('390,768,1280').map((x) => x[0]), ['celular-390', 'tablet-768', 'pc-1280']);
  assert.strictEqual(parseWidths('').length, 2);
  console.log('selftest OK');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
  const run = async () => {
    if (cmd === 'selftest') return selftest();
    if (cmd === 'links') return links(args[0], Number(opt('--depth', 1)), Number(opt('--max', 60)));
    if (cmd === 'shots') {
      const out = opt('--out', path.join(os.homedir(), 'Downloads', 'Corvy', 'qa')); // primero: saca --out de args
      const widths = opt('--widths', '');
      return shots(args, out, parseWidths(widths));
    }
    console.log('Uso: qa-web.js links <url> [--depth 1] [--max 60] | shots <url...> [--out carpeta] [--widths 390,768,1280] | selftest');
  };
  run().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
module.exports = { assets, links, shots, parseWidths };
