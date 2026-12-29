/**
 * Corvy — Códigos QR (PNG, SVG o PDF) para un enlace, texto, WiFi o WhatsApp. Se lee de vuelta antes de entregarlo.
 *   qr.js <salida.png|svg|pdf> "<texto o enlace>" [--color "#0f172a"]
 *   qr.js <salida> --wifi "<red>" --password "<clave>"
 *   qr.js <salida> --whatsapp 56912345678 [--message "Hola"]
 * Autotest: node src/tools/qr.js test
 */
const path = require('path');
const { runPython } = require('../lib/python');
const { parseFlags } = require('../lib/cli-flags');

/** Contenido del QR según las opciones. */
function qrText(text, { wifi, password, whatsapp, message } = {}) {
  const esc = (s) => String(s).replace(/([\\;,:"])/g, '\\$1');
  if (wifi) return password ? `WIFI:T:WPA;S:${esc(wifi)};P:${esc(password)};;` : `WIFI:T:nopass;S:${esc(wifi)};;`;
  if (whatsapp) return `https://wa.me/${String(whatsapp).replace(/\D/g, '')}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
  if (!text) throw new Error('Falta el texto o enlace del QR.');
  return text;
}

async function makeQr(out, text, { color = '#000000', ...opts } = {}) {
  if (!/\.(?:png|svg|pdf)$/i.test(out)) throw new Error('La salida debe ser .png, .svg o .pdf.');
  return JSON.parse(await runPython(path.join(__dirname, 'qr.py'), [qrText(text, opts), path.resolve(out), color],
    { deps: ['segno==1.6.6', 'opencv-python-headless==4.12.0.88', 'numpy==2.2.6'], modules: ['segno', 'cv2'] }));
}

module.exports = { makeQr, qrText };

if (require.main === module) {
  const argv = process.argv.slice(2);
  (async () => {
    if (argv[0] === 'test') {
      const assert = require('assert');
      assert.strictEqual(qrText('', { wifi: 'Casa;1', password: 'a:b' }), 'WIFI:T:WPA;S:Casa\\;1;P:a\\:b;;');
      assert.strictEqual(qrText('', { whatsapp: '+56 9 1234 5678', message: 'Hola, ¿tienen?' }), 'https://wa.me/56912345678?text=Hola%2C%20%C2%BFtienen%3F');
      assert.throws(() => qrText(''), /Falta/);
      return 'OK qr.js';
    }
    const { pos, flags } = parseFlags(argv);
    if (!pos.length) throw new Error('Uso: qr.js <salida.png|svg|pdf> "<texto>" | --wifi red --password clave | --whatsapp número');
    return JSON.stringify(await makeQr(pos[0], pos[1], flags), null, 1);
  })().then(console.log).catch((e) => { console.error(e.message); process.exit(1); });
}
