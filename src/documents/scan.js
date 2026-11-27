/**
 * Corvy — Escaneos desde el celular: imágenes -> un PDF (Pillow) + texto con el OCR de Windows (.txt al lado).
 * Queda en DescargasCorvy/Escaneos. Uso: node src/scan.js <img1> [img2...]
 * Autotest: node src/scan.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PY = path.join(__dirname, '..', '..', 'tools', 'markitdown-venv', 'Scripts', 'python.exe');
const OCR = path.join(__dirname, 'ocr.ps1');
const run = (bin, args, timeout) => new Promise((resolve, reject) => {
  execFile(bin, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n').pop())) : resolve(out)));
});

// Pillow: corrige la rotación EXIF de la foto y une las páginas en un PDF.
const PDF_PY = [
  'import sys', 'from PIL import Image, ImageOps',
  'out, imgs = sys.argv[1], sys.argv[2:]',
  'pages = [ImageOps.exif_transpose(Image.open(p)).convert("RGB") for p in imgs]',
  'pages[0].save(out, "PDF", resolution=150, save_all=True, append_images=pages[1:])'
].join('\n');

const stamp = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}`;

// Nombre a partir de la primera línea con sentido del OCR; si no hay, la fecha.
function titleFrom(text) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find((l) => /[a-záéíóúñ]{3}/i.test(l) && l.length >= 6);
  return line ? line.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').slice(0, 50).trim() : '';
}

async function scan(images, outDir) {
  if (!images.length) throw new Error('No llegó ninguna imagen.');
  fs.mkdirSync(outDir, { recursive: true });
  const text = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR, ...images], 120000).catch(() => '');
  const base = `Escaneo ${stamp()}${titleFrom(text) ? ` - ${titleFrom(text)}` : ''}`;
  const pdf = path.join(outDir, `${base}.pdf`);
  await run(PY, ['-c', PDF_PY, pdf, ...images], 120000);
  const pages = text.split(/^=====$/m).map((t) => t.trim());
  const txt = pages.some(Boolean) ? path.join(outDir, `${base}.txt`) : null;
  if (txt) fs.writeFileSync(txt, pages.map((t, i) => `--- Página ${i + 1} ---\n${t}`).join('\n\n'), 'utf8');
  return { pdf, txt, pages: images.length, text: pages.join('\n\n') };
}

module.exports = { scan, titleFrom };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === 'test') {
    const assert = require('assert');
    assert.strictEqual(titleFrom('12\nInforme de Redes II\nalgo'), 'Informe de Redes II');
    assert.strictEqual(titleFrom('   \n123'), '');
    console.log(fs.existsSync(PY) ? 'OK scan.js' : 'OK scan.js (sin tools/markitdown-venv: instálalo con npm run instalar)');
  } else {
    scan(args, path.join(os.tmpdir(), 'corvy-scan')).then((r) => console.log(r.pdf, r.txt, '\n', r.text.slice(0, 300))).catch((e) => { console.error(e.message); process.exit(1); });
  }
}
