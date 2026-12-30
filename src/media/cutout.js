/**
 * Corvy — Quitar el fondo de una foto con IA local (sin subirla a internet).
 *   cutout.js <foto> <salida.png> [--background "#ffffff" | fondo.jpg] [--trim]
 * La primera vez descarga el modelo ISNet (170 MB) a data/models.
 * Autotest: node src/media/cutout.js test
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { runPython } = require('../lib/python');
const { parseFlags, assertNotInput } = require('../lib/cli-flags');
const { DATA_DIR } = require('../paths');

const MODEL = path.join(DATA_DIR, 'models', 'isnet-general-use.onnx');
const MODEL_URL = 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx';
const MODEL_SHA256 = '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a';

async function ensureModel() {
  if (fs.existsSync(MODEL)) return;
  fs.mkdirSync(path.dirname(MODEL), { recursive: true });
  const tmp = `${MODEL}.${process.pid}.tmp`;
  try {
    const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(15 * 60000) });
    if (!res.ok) throw new Error(`No pude descargar el modelo (${res.status}).`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
    const hash = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(tmp), hash);
    if (hash.digest('hex') !== MODEL_SHA256) throw new Error('El modelo descargado no coincide con el original: no lo uso.');
    fs.renameSync(tmp, MODEL);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function cutout(input, out, { background = '', trim = false, solid = false } = {}) {
  if (!fs.existsSync(input)) throw new Error(`No existe: ${input}`);
  assertNotInput(out, [input]);
  if (!background && !/\.(?:png|webp)$/i.test(out)) throw new Error('Para dejar el fondo transparente la salida debe ser .png o .webp.');
  await ensureModel();
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const r = JSON.parse(await runPython(path.join(__dirname, 'cutout.py'), [MODEL, path.resolve(input), path.resolve(out), background, trim ? '1' : '0', solid ? '1' : '0'],
    { deps: ['onnxruntime==1.23.2', 'numpy==2.3.5', 'pillow==12.0.0'], modules: ['onnxruntime', 'numpy', 'PIL'] }));
  const warning = r.sujeto_pct < 1 || r.sujeto_pct > 97 ? 'No distinguí bien el objeto del fondo.' : r.dudoso_pct > 25 ? 'Hay partes que no quedaron claras (vidrio, sombras o algo pegado al objeto): míralas.' : '';
  return { archivo: path.resolve(out), ...r, ...(warning ? { REVISAR: warning } : {}) };
}

module.exports = { cutout };

if (require.main === module) {
  const argv = process.argv.slice(2);
  (async () => {
    if (argv[0] === 'test') {
      const assert = require('assert');
      await assert.rejects(cutout(__filename, __filename), /original no se toca/);
      await assert.rejects(cutout(__filename, 'x.jpg'), /transparente/);
      return 'OK cutout.js';
    }
    const { pos, flags } = parseFlags(argv, ['trim']);
    if (pos.length !== 2) throw new Error('Uso: cutout.js <foto> <salida.png> [--background "#ffffff"|imagen] [--trim]');
    return JSON.stringify(await cutout(pos[0], pos[1], flags), null, 1);
  })().then(console.log).catch((e) => { console.error(e.message); process.exit(1); });
}
