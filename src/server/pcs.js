/**
 * Corvy — Otros PC con Corvy (p. ej. el del trabajo). Cada PC tiene su propio Corvy, memoria y cuentas;
 * esta lista solo sirve para saltar de un panel al otro desde el panel o la app del teléfono.
 *
 * Se vincula pegando el "enlace de vinculación" del otro PC (http://<ip de Tailscale>:4322/?token=...),
 * que ese PC muestra en su selector. Los tokens se guardan en data/pcs.json: no se versiona y el panel no lo
 * entrega (BLOCKED_FILES en panel-api.js), igual que data/config.json.
 *
 *   const pcs = require('./pcs');
 *   pcs.add({ name: 'Trabajo', link: 'http://100.64.0.2:4322/?token=abc...' });
 *   pcs.list(); pcs.remove(id);
 * Autotest: node src/server/pcs.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const DEFAULT_FILE = path.join(__dirname, '..', '..', 'data', 'pcs.json');

/** Saca la dirección base y el token de un enlace de vinculación. Lanza un error claro si no sirve. */
function parseLink(link) {
  let u;
  try {
    u = new URL(String(link || '').trim());
  } catch {
    throw new Error('El enlace no es una dirección válida.');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('El enlace debe empezar con http:// o https://.');
  const token = (u.searchParams.get('token') || '').trim();
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(token)) throw new Error('Al enlace le falta el token (?token=...). Cópialo desde el otro PC.');
  return { url: u.origin, token };
}

function create(file = DEFAULT_FILE) {
  const read = () => {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.filter((p) => p && p.id && p.url && p.token) : [];
    } catch {
      return [];
    }
  };
  const write = (list) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, JSON.stringify(list, null, 2), { encoding: 'utf8', mode: 0o600 });
    return list;
  };
  return {
    list: read,
    /** Agrega un PC, o actualiza nombre y token si ya estaba (misma dirección). */
    add({ name, link }) {
      const { url, token } = parseLink(link);
      const label = String(name || '').trim().slice(0, 40) || new URL(url).hostname;
      const list = read();
      const found = list.find((p) => p.url === url);
      if (found) Object.assign(found, { name: label, token });
      else list.push({ id: crypto.randomBytes(6).toString('hex'), name: label, url, token });
      write(list);
      return found || list[list.length - 1];
    },
    remove(id) {
      const list = read();
      const next = list.filter((p) => p.id !== id);
      if (next.length === list.length) throw new Error('Ese PC ya no está en la lista.');
      write(next);
    },
  };
}

module.exports = { ...create(), create, parseLink, DEFAULT_FILE };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  const tmp = path.join(os.tmpdir(), `corvy-pcs-${process.pid}.json`);
  const pcs = create(tmp);
  assert.deepStrictEqual(parseLink('http://100.64.0.2:4322/?token=abcdef0123456789abcd'), { url: 'http://100.64.0.2:4322', token: 'abcdef0123456789abcd' });
  assert.throws(() => parseLink('http://100.64.0.2:4322/'), /token/);
  assert.throws(() => parseLink('ftp://x/?token=abcdef0123456789abcd'), /http/);
  assert.throws(() => parseLink('no es un enlace'), /válida/);
  const a = pcs.add({ name: 'Trabajo', link: 'http://100.64.0.2:4322/?token=abcdef0123456789abcd' });
  // El mismo PC con otro token se actualiza, no se duplica.
  pcs.add({ name: 'Oficina', link: 'http://100.64.0.2:4322/?token=ffffffffffffffffffff' });
  assert.strictEqual(pcs.list().length, 1);
  assert.deepStrictEqual([pcs.list()[0].name, pcs.list()[0].token], ['Oficina', 'ffffffffffffffffffff']);
  pcs.remove(a.id);
  assert.strictEqual(pcs.list().length, 0);
  assert.throws(() => pcs.remove('nada'), /ya no está/);
  fs.rmSync(tmp, { force: true });
  console.log('OK pcs.js');
}
