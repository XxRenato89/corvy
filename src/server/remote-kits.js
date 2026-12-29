/**
 * Corvy — Instaladores remotos: cada uno sale con su propio token, nunca con el de otro PC.
 * Si un instalador se filtra, solo abre el PC donde se usó. Cuando ese PC se conecta por primera vez
 * se vincula solo (data/pcs.json) y el instalador queda gastado: no puede vincular otro.
 *   create({ label })          -> { id, token }
 *   claim({ kitId, nodeId, name, tailscaleIp, remoteUrl }, pcs) -> PC vinculado, o null
 * Autotest: node src/server/remote-kits.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../lib/atomic-write');

const DEFAULT_FILE = path.join(__dirname, '..', '..', 'data', 'remote-kits.json');
const REMOTE_PORT = 4329;
const UNUSED_TTL_MS = 30 * 864e5;

function createStore(file = DEFAULT_FILE) {
  const read = () => { try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
  const write = (list) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, JSON.stringify(list, null, 2), { encoding: 'utf8', mode: 0o600 });
  };
  return {
    create({ label = '', now = Date.now() } = {}) {
      const kit = { id: crypto.randomBytes(16).toString('hex'), token: crypto.randomBytes(24).toString('hex'), label: String(label).slice(0, 40), createdAt: now };
      write([...read().filter((k) => !k.nodeId && now - k.createdAt < UNUSED_TTL_MS), kit]);
      return { id: kit.id, token: kit.token };
    },
    claim({ kitId, nodeId, name, tailscaleIp, remoteUrl } = {}, pcs, now = Date.now()) {
      if (!kitId || !nodeId) return null;
      const list = read();
      const kit = list.find((k) => k.id === kitId);
      if (!kit || kit.nodeId || now - kit.createdAt >= UNUSED_TTL_MS) return null;
      const base = tailscaleIp ? `http://${tailscaleIp}:${REMOTE_PORT}` : remoteUrl;
      if (!base) return null; // todavía sin red: se intenta en el próximo latido
      const pc = pcs.add({ name: kit.label || name || nodeId, link: `${new URL(base).origin}/?token=${kit.token}` });
      kit.nodeId = String(nodeId).slice(0, 64);
      delete kit.token; // ya vive en pcs.json
      write(list);
      return pc;
    }
  };
}

module.exports = { ...createStore(), createStore };

if (require.main === module) {
  const assert = require('assert');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-kits-'));
  const kits = createStore(path.join(dir, 'kits.json'));
  const pcs = require('./pcs').create(path.join(dir, 'pcs.json'));
  const a = kits.create();
  const b = kits.create({ label: 'Oficina' });
  assert.notStrictEqual(a.token, b.token, 'cada instalador tiene su token');
  assert.strictEqual(kits.claim({ kitId: 'otro', nodeId: 'x', tailscaleIp: '100.64.0.9' }, pcs), null);
  assert.strictEqual(kits.claim({ kitId: a.id, nodeId: 'pc-a' }, pcs), null, 'sin dirección espera');
  const pc = kits.claim({ kitId: a.id, nodeId: 'pc-a', name: 'CASA', tailscaleIp: '100.64.0.2' }, pcs);
  assert.deepStrictEqual([pc.name, pc.url, pc.token], ['CASA', 'http://100.64.0.2:4329', a.token]);
  assert.strictEqual(kits.claim({ kitId: a.id, nodeId: 'intruso', tailscaleIp: '100.64.0.66' }, pcs), null, 'un instalador vincula un solo PC');
  assert.strictEqual(kits.claim({ kitId: b.id, nodeId: 'pc-b', remoteUrl: 'https://x.trycloudflare.com/algo' }, pcs).name, 'Oficina');
  assert.strictEqual(pcs.list().length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK remote-kits.js');
}
