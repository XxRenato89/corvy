/**
 * Corvy — PDF: unir, quitar, numerar, dividir, girar, comprimir, firmar con imagen, marca de agua, contraseña e imágenes.
 *   pdf.js join <salida.pdf> <a.pdf[:1-3,5]> <b.pdf> [--skip "texto"] [--number]
 *   pdf.js edit <entrada.pdf> <salida.pdf> [--number] [--compress] [--rotate 90] [--watermark "COPIA"] [--image firma.png --at x,y,ancho] [--lock clave | --unlock] [--pages 1-3]
 *   pdf.js split <entrada.pdf> <carpeta> [--groups "1-3;4-6"]
 *   pdf.js images <entrada.pdf> <carpeta> [--pages 1-3] [--dpi 150]
 *   pdf.js from-images <salida.pdf> <foto1> <foto2>…
 * Autotest: node src/documents/pdf.js test
 */
const path = require('path');
const fs = require('fs');
const { runPython } = require('../lib/python');
const { parseFlags, assertNotInput } = require('../lib/cli-flags');

const SCRIPT = path.join(__dirname, 'pdf_tools.py');
const run = async (job) => JSON.parse(await runPython(SCRIPT, [JSON.stringify(job)], { deps: ['pymupdf==1.26.6'], modules: ['pymupdf'] }));

/** "C:\a.pdf:1-3,5" -> { file, pages }. Los dos puntos de la unidad de disco no cuentan. */
function parseInput(arg) {
  const m = /^(.+\.pdf):([\d,\-\s]+)$/i.exec(arg);
  return m ? { file: m[1], pages: m[2] } : { file: arg };
}
const mustExist = (files) => { for (const f of files) if (!fs.existsSync(f)) throw new Error(`No existe: ${f}`); };

const join = (out, inputs, opts = {}) => {
  const list = inputs.map(parseInput);
  mustExist(list.map((i) => i.file));
  assertNotInput(out, list.map((i) => i.file));
  return run({ op: 'join', out, inputs: list, ...opts });
};

module.exports = { join, parseInput };

async function main([cmd, ...argv]) {
  if (cmd === 'test') {
    require('assert').deepStrictEqual([parseInput('C:\\x\\a.pdf'), parseInput('C:\\x\\a.pdf:1-3,5')], [{ file: 'C:\\x\\a.pdf' }, { file: 'C:\\x\\a.pdf', pages: '1-3,5' }]);
    await run({ op: 'test' });
    return 'OK pdf.js';
  }
  const { pos, flags } = parseFlags(argv, ['number', 'compress', 'unlock']);
  if (cmd === 'join' && pos.length > 1) return join(pos[0], pos.slice(1), flags);
  if (cmd === 'from-images' && pos.length > 1) { mustExist(pos.slice(1)); return run({ op: cmd, out: pos[0], images: pos.slice(1) }); }
  if (['edit', 'split', 'images'].includes(cmd) && pos.length === 2) {
    mustExist([pos[0], flags.image].filter(Boolean));
    assertNotInput(pos[1], [pos[0]]);
    if (flags.groups) flags.groups = flags.groups.split(';');
    return run({ op: cmd, input: pos[0], out: pos[1], ...flags });
  }
  throw new Error('Uso: pdf.js join|edit|split|images|from-images … (detalle en la skill documents)');
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1))).catch((e) => { console.error(e.message); process.exit(1); });
}
