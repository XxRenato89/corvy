/**
 * Corvy — Parte que corre en la máquina de la nube: elige cómo usar su tarjeta de video y dibuja los tramos pedidos.
 *   cloud-worker.js <carpeta con job.json>
 */
const fs = require('fs');
const path = require('path');
const { withBrowser } = require('../lib/headless');
const { record } = require('./render');

const FLAGS = ['--no-sandbox --use-gl=angle --use-angle=gl-egl', '--no-sandbox --use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface', '--no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader'];
const CARD = "(()=>{const g=document.createElement('canvas').getContext('webgl2');if(!g)return '';const d=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(d?d.UNMASKED_RENDERER_WEBGL:g.RENDERER)})()";

async function pick() {
  let plain = null;
  for (const flags of FLAGS) {
    process.env.CORVY_GPU_FLAGS = flags;
    const card = await withBrowser(async ({ open }) => (await open('about:blank')).evaluate(CARD), { timeout: 30000, gpu: true }).catch(() => '');
    if (/nvidia/i.test(card)) return card;
    if (card) plain = { flags, card };
  }
  if (!plain) throw new Error('El navegador de la nube no puede dibujar en 3D.');
  process.env.CORVY_GPU_FLAGS = plain.flags;
  return plain.card;
}

(async () => {
  const dir = path.resolve(process.argv[2]);
  const { plan, segments, options } = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
  plan.careful = true;
  if (plan.ending?.logo) plan.ending.logo = path.join(dir, plan.ending.logo);
  if (process.platform === 'linux') console.log(`Tarjeta: ${await pick()}`);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  await record(plan, { segments: segments.map((s) => ({ ...s, out: path.join(dir, 'out', s.out) })), ...options, onProgress: (n, all) => console.log(`AVANCE ${n} ${all}`) });
})().catch((e) => { console.error(e.message); process.exit(1); });
