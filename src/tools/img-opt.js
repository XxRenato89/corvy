#!/usr/bin/env node
/**
 * Corvy — Achicar imágenes para la web con ffmpeg (sin dependencias), una a la vez y con prioridad baja para no
 * molestar al usuario si está jugando.
 *
 *   node img-opt.js <carpeta> [--width 1600] [--quality 80] [--webp] [--out carpeta] [--dry]
 *
 * Sin --out escribe al lado (foto.jpg -> foto.webp con --webp; o reemplaza el .jpg solo si quedó más liviano).
 * --dry: solo cuenta cuánto pesan y cuánto se ahorraría aprox., sin tocar nada.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ffmpeg = () => {
  try { return require('../paths').ffmpeg(); } catch { return 'ffmpeg'; }
};

function run(bin, args) {
  return new Promise((resolve) => {
    const p = spawn(bin, args, { windowsHide: true });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW); } catch {}
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, err: err.slice(-300) }));
  });
}

// -q:v de ffmpeg para JPG va de 2 (mejor) a 31; se traduce desde una calidad 0-100.
const jpgQ = (quality) => Math.max(2, Math.min(31, Math.round(31 - (quality / 100) * 29)));

async function optimize(dir, { width = 1600, quality = 80, webp = false, out = null, dry = false } = {}) {
  const files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f));
  let before = 0, after = 0, done = 0;
  for (const f of files) {
    const src = path.join(dir, f);
    const size = fs.statSync(src).size;
    before += size;
    if (dry) continue;
    const ext = webp ? '.webp' : path.extname(f);
    const dest = path.join(out || dir, path.basename(f, path.extname(f)) + ext);
    const tmp = `${dest}.tmp${ext}`;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const q = webp ? ['-c:v', 'libwebp', '-quality', String(quality)] : (/png$/i.test(ext) ? [] : ['-q:v', String(jpgQ(quality))]);
    const r = await run(ffmpeg(), ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale='min(${width},iw)':-2`, ...q, tmp]);
    if (r.code !== 0 || !fs.existsSync(tmp)) { console.log(`FALLO ${f}: ${r.err}`); continue; }
    const newSize = fs.statSync(tmp).size;
    // Nunca empeorar: si no ahorra y es el mismo archivo, se deja el original.
    if (newSize >= size && dest === src) { fs.rmSync(tmp); after += size; continue; }
    fs.renameSync(tmp, dest);
    after += newSize;
    done++;
  }
  const mb = (b) => (b / 1048576).toFixed(1);
  if (dry) console.log(`SIMULACIÓN: ${files.length} imágenes, ${mb(before)} MB. A ${width} px suele bajar 50-80 %.`);
  else console.log(`LISTO: ${done}/${files.length} imágenes, ${mb(before)} MB → ${mb(after)} MB (${before ? Math.round((1 - after / before) * 100) : 0} % menos).`);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === 'selftest') {
    const assert = require('assert');
    assert.strictEqual(jpgQ(100), 2);
    assert.strictEqual(jpgQ(0), 31);
    assert.ok(jpgQ(80) > 2 && jpgQ(80) < 10);
    console.log('selftest OK');
    process.exit(0);
  }
  const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
  const has = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
  const o = { width: Number(opt('--width', 1600)), quality: Number(opt('--quality', 80)), out: opt('--out', null), webp: has('--webp'), dry: has('--dry') };
  if (!args[0] || !fs.existsSync(args[0])) { console.error('Uso: img-opt.js <carpeta> [--width 1600] [--quality 80] [--webp] [--out carpeta] [--dry]'); process.exit(1); }
  optimize(args[0], o).catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
module.exports = { optimize, jpgQ };
