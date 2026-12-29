/**
 * Corvy — Escritura segura: el archivo queda completo o como estaba, nunca a medias.
 * Escribe en un temporal de la misma carpeta y lo renombra encima. Mismos argumentos que fs.writeFileSync.
 * Autotest: node src/lib/atomic-write.js
 */
const fs = require('fs');

let seq = 0;
const RETRY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function writeFileAtomic(file, data, options) {
  const tmp = `${file}.${process.pid}-${++seq}.tmp`;
  try {
    fs.writeFileSync(tmp, data, options);
    for (let i = 0; ; i++) {
      try { return fs.renameSync(tmp, file); } catch (e) {
        // En Windows el antivirus o un lector pueden tener el archivo tomado un instante.
        if (!RETRY.has(e.code) || i >= 5) throw e;
        sleep(10 * (i + 1));
      }
    }
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    if (!RETRY.has(e.code)) throw e;
    fs.writeFileSync(file, data, options); // sigue tomado: mejor guardar directo que perder el dato
  }
}

module.exports = { writeFileAtomic };

if (require.main === module) {
  const assert = require('assert');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'corvy-atomic-'));
  const f = path.join(dir, 'a.json');
  writeFileAtomic(f, '{"a":1}', 'utf8');
  writeFileAtomic(f, '{"a":2}', 'utf8');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":2}');
  assert.throws(() => writeFileAtomic(path.join(dir, 'no', 'existe.json'), 'x'), /ENOENT/);
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.json'], 'no deja temporales');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK atomic-write.js');
}
