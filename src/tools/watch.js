#!/usr/bin/env node
/**
 * Corvy — Vigilar cambios en páginas y avisar solo cuando algo cambia.
 *
 *   node watch.js add <nombre> <url> [--mode airbnb|product|shopify|page|status]
 *   node watch.js check [nombre]      revisa una o todas; imprime CAMBIO … o SIN_CAMBIOS
 *   node watch.js list | remove <nombre> | selftest
 *
 * Guarda la última foto de cada vigilancia en data/watch.json. Para avisar al celular cuando hay CAMBIO,
 * quien lo llama (rutina de Corvy) manda la notificación; este script solo compara.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomic } = require('../lib/atomic-write');
const scrape = require('../browser/scrape');

const FILE = path.join(__dirname, '..', '..', 'data', 'watch.json');
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const save = (w) => writeFileAtomic(FILE, JSON.stringify(w, null, 2));
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);

// Reduce cada página a los pocos campos que importan: así un cambio de diseño no da falsos avisos.
async function snapshot(mode, url) {
  if (mode === 'status') {
    const t = Date.now();
    const r = await fetch(url, { redirect: 'follow' }).catch((e) => ({ status: 0, statusText: e.message }));
    return { estado: r.status === 200 ? 'arriba' : `CAÍDA (${r.status || r.statusText})`, lenta: Date.now() - t > 5000 ? 'sí' : 'no' };
  }
  if (mode === 'airbnb') {
    const a = await scrape.airbnb(url);
    return { titulo: a.title, nota: a.rating, reseñas: a.reviews, fotos: a.photos.length, huéspedes: a.guests };
  }
  if (mode === 'shopify') {
    const items = await scrape.shopify(url);
    return { productos: items.length, precios: hash(items.map((x) => `${x.handle}:${x.price}:${x.available}`).sort().join()) };
  }
  const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/131.0' } })).text();
  const page = scrape.parsePage(html, url);
  if (mode === 'product') {
    const p = scrape.productFrom(page);
    return { nombre: p.name, precio: p.price, disponible: p.available, nota: p.rating };
  }
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return { titulo: page.title, texto: hash(text) };
}

function diff(before, after) {
  return Object.keys({ ...before, ...after })
    .filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after[k]))
    .map((k) => `${k}: ${before?.[k] ?? '—'} → ${after[k] ?? '—'}`);
}

async function check(only) {
  const w = load();
  const names = only ? [only] : Object.keys(w);
  if (!names.length) return console.log('No hay vigilancias. Agrega una con: watch.js add <nombre> <url> --mode <modo>');
  let changes = 0;
  for (const n of names) {
    const item = w[n];
    if (!item) { console.log(`No existe la vigilancia "${n}"`); continue; }
    try {
      const now = await snapshot(item.mode, item.url);
      const d = item.last ? diff(item.last, now) : [];
      if (d.length) { changes++; console.log(`CAMBIO ${n} (${item.url})\n  ${d.join('\n  ')}`); }
      w[n] = { ...item, last: now, checkedAt: new Date().toISOString(), ...(d.length ? { changedAt: new Date().toISOString() } : {}) };
    } catch (e) { console.log(`ERROR ${n}: ${e.message}`); }
  }
  save(w);
  if (!changes) console.log('SIN_CAMBIOS');
}

function selftest() {
  const assert = require('assert');
  assert.deepStrictEqual(diff({ a: 1, b: 2 }, { a: 1, b: 3 }), ['b: 2 → 3']);
  assert.deepStrictEqual(diff({ a: 1 }, { a: 1 }), []);
  assert.deepStrictEqual(diff({}, { c: 'x' }), ['c: — → x']);
  console.log('selftest OK');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const mi = args.indexOf('--mode');
  const mode = mi >= 0 ? args.splice(mi, 2)[1] : 'page';
  const run = async () => {
    if (cmd === 'selftest') return selftest();
    if (cmd === 'add') {
      const [name, url] = args;
      if (!name || !url) throw new Error('Uso: watch.js add <nombre> <url> [--mode airbnb|product|shopify|page|status]');
      const w = load();
      w[name] = { url, mode, last: await snapshot(mode, url), checkedAt: new Date().toISOString() };
      save(w);
      return console.log(`VIGILANDO ${name} (${mode}): ${JSON.stringify(w[name].last)}`);
    }
    if (cmd === 'check') return check(args[0]);
    if (cmd === 'list') { for (const [n, x] of Object.entries(load())) console.log(`${n} · ${x.mode} · ${x.url} · revisado ${x.checkedAt || '-'}`); return; }
    if (cmd === 'remove') { const w = load(); delete w[args[0]]; save(w); return console.log(`Quitada ${args[0]}`); }
    console.log('Uso: watch.js add|check|list|remove|selftest');
  };
  run().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
module.exports = { diff, snapshot };
