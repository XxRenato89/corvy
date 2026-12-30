/** Corvy — Un objeto 3D meciéndose, sin fondo, como WebP animado para una web. Lo dibuja scene.py. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const paths = require('../paths');
const { findBlender } = require('../creative/blender');

const run = (bin, args, timeout) => new Promise((resolve, reject) => execFile(bin, args, { windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } }, (e, out, err) => (e ? reject(new Error((`${out}${err}`.match(/^(?:\w*Error|\[.*[Ee]rror.*): .+$/gm) || [e.message]).pop())) : resolve(out))));

/** items: [{ object, image, main, second, out }] → deja out (animado) y out sin extensión + "-fijo.webp". */
async function turntables(items, { size = 560, frames = 40, fps = 14 } = {}) {
  const exe = findBlender();
  if (!exe) throw new Error('Falta Blender para los objetos 3D. Es gratis: winget install BlenderFoundation.Blender');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-giro-'));
  try {
    const scenes = items.map((x, i) => { const out = path.join(work, String(i)); fs.mkdirSync(out); return { n: i + 1, turntable: true, object: x.object, image: x.image, frames, out, colors: { main: x.main, second: x.second } }; });
    const job = path.join(work, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ width: size, height: size, fps, samples: 16, format: 'square', font: path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', 'seguibl.ttf'), scenes }));
    await run(exe, ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '3', '--python', path.join(__dirname, 'scene.py'), '--', job], 10 * 60000);
    for (const [i, x] of items.entries()) {
      const src = path.join(scenes[i].out, 'f_%04d.png');
      await run(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', src, '-c:v', 'libwebp_anim', '-loop', '0', '-quality', '72', '-compression_level', '4', x.out], 5 * 60000);
      await run(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(scenes[i].out, 'f_0005.png'), '-c:v', 'libwebp', '-quality', '80', x.out.replace(/\.webp$/, '-fijo.webp')], 60000);
    }
    return { size };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

// Objetos planos: por detrás no tienen nada que mostrar, así que solo se mecen.
const FLAT = /^(?:phone|laptop|card|check|calendar|logo|chart|text:.*)$/;

/** Cuadros sueltos de un objeto dando la vuelta, para moverlo con el desplazamiento de la página. items: [{ …, dir }] */
async function sequences(items, { size = 1000, frames = 36 } = {}) {
  const exe = findBlender();
  if (!exe) throw new Error('Falta Blender para los objetos 3D. Es gratis: winget install BlenderFoundation.Blender');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-giro-'));
  try {
    const scenes = items.map((x, i) => { const out = path.join(work, String(i)); fs.mkdirSync(out); return { n: i + 1, turntable: true, sweep: FLAT.test(x.object) ? 50 : 360, object: x.object, image: x.image, frames, out, colors: { main: x.main, second: x.second } }; });
    const job = path.join(work, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ width: size, height: size, fps: 24, samples: 32, format: 'square', font: path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts', 'seguibl.ttf'), scenes }));
    await run(exe, ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '3', '--python', path.join(__dirname, 'scene.py'), '--', job], 10 * 60000);
    for (const [i, x] of items.entries()) {
      const tmp = `${x.dir}.tmp`;
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.mkdirSync(tmp, { recursive: true });
      await run(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(scenes[i].out, 'f_%04d.png'), '-c:v', 'libwebp', '-quality', '76', '-f', 'image2', path.join(tmp, '%02d.webp')], 5 * 60000);
      fs.renameSync(tmp, x.dir);
    }
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return { frames, size };
}

module.exports = { turntables, sequences };
