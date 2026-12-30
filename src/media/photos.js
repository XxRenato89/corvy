#!/usr/bin/env node
/**
 * Corvy — Fotos para webs y videos sin claves ni pagos:
 *   "search: bakery bread oven"      foto real con licencia libre de la biblioteca revisada de Corvy, con su crédito
 *   "create: mujer sonriendo con…"   imagen creada con la cuenta de Gemini ya conectada
 * No busca abierto en Wikimedia: sin nadie mirando, devuelve fotos históricas o de personas que no van en un negocio.
 * Autotest: node src/media/photos.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const LIBRARY = path.join(__dirname, '..', '..', 'workspace', '.agents', 'skills', 'forja', 'scripts', 'photos.json');
const UA = { 'User-Agent': 'corvy-photos/1.0' };
const FREE = /^(?:CC0|CC BY(?:-SA)? [\d.]+|Public domain)/i;
const SPEC_RE = /^(search|create):\s*(.+)$/is;
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 14);
const words = (s) => [...new Set(String(s).toLowerCase().match(/[a-z]{3,}/g) || [])].filter((w) => !/^(?:the|and|with|for|from)$/.test(w)).map((w) => w.replace(/(?:ies)$/, 'y').replace(/(?<=\w{3})s$/, ''));

/** Cuántas palabras de la búsqueda describen la foto; en empate gana la mejor calificada. */
function searchLibrary(query, photos, wide) {
  const q = words(query);
  return photos.map((p) => {
    const text = new Set(words(`${p.subject} ${p.tags.join(' ')} ${p.cat || ''}`));
    return { p, hits: q.filter((w) => text.has(w)).length };
  }).filter((x) => x.hits >= Math.min(2, q.length) && x.hits / q.length >= 0.5 && (!wide || x.p.w > x.p.h * 1.2) && FREE.test(x.p.license))
    .sort((a, b) => b.hits - a.hits || (Number(b.p.q) || 0) - (Number(a.p.q) || 0)).map((x) => x.p);
}
/** Wikimedia entrega anchos fijos: 1280 sirve para portada y pesa poco. */
const thumb = (file) => file.replace(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/)(\w\/\w\w\/)([^/]+)$/, '$1thumb/$2$3/1280px-$3');

/** spec: "search: …" o "create: …". Devuelve { file, credit, made }. Lo elegido se guarda en cache y no cambia solo. */
async function getPhoto(spec, { cache, wide = false, pick = 1, used = new Set(), get = fetch, make, library = LIBRARY } = {}) {
  const m = SPEC_RE.exec(spec);
  if (!m) throw new Error(`No entiendo la foto "${spec}": usa una ruta, "search: …" en inglés o "create: …".`);
  const [, kind, raw] = m;
  const query = raw.trim();
  const create = kind.toLowerCase() === 'create';
  let base = path.join(cache, `foto-${sha([kind.toLowerCase(), query, wide, pick])}`);
  // La misma búsqueda dos veces en una página da dos fotos, y cada una queda guardada en su lugar.
  for (let n = 2; ; n++) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')); } catch { break; }
    if (!fs.existsSync(path.join(cache, saved.name))) break;
    if (create || !used.has(saved.id) || saved.repeated) { used.add(saved.id); return { ...saved, file: path.join(cache, saved.name) }; }
    base = path.join(cache, `foto-${sha([kind.toLowerCase(), query, wide, pick])}-${n}`);
  }
  let saved;
  if (create) {
    const generate = make || require('../ai/gemini').generateImage;
    const name = `${path.basename(base)}.jpg`;
    await generate(`${query}. Fotografía realista, luz natural, ${wide ? 'horizontal 3:2' : 'encuadre 4:5'}, sin texto, sin letras, sin logotipos ni marcas de agua, nadie famoso.`, { outPath: path.join(cache, name) });
    if (!fs.existsSync(path.join(cache, name))) throw new Error('La imagen no se pudo crear.');
    saved = { id: name, name, made: true, credit: null };
  } else {
    let photos = [];
    try { photos = JSON.parse(fs.readFileSync(library, 'utf8')).photos; } catch {}
    const all = searchLibrary(query, photos, wide);
    const found = all.filter((p) => !used.has(p.id));
    // Si ya se usaron todas, se repite una antes que dejar la página a medias.
    const p = found[pick - 1] || (pick === 1 ? all[0] : undefined);
    if (!p) throw new Error(`La biblioteca no tiene ${pick > 1 ? 'más fotos' : 'fotos'} de "${query}". Usa "create: …" o una foto propia.`);
    const url = thumb(p.file);
    if (!/^https:\/\/upload\.wikimedia\.org\//.test(url)) throw new Error('El enlace de la foto no es de Wikimedia.');
    const r = await get(url, { headers: UA, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`No pude bajar la foto (${r.status}).`);
    const name = `${path.basename(base)}${/\.png$/i.test(url) ? '.png' : '.jpg'}`;
    fs.writeFileSync(path.join(cache, name), Buffer.from(await r.arrayBuffer()));
    saved = { id: p.id, name, ...(used.has(p.id) ? { repeated: true } : {}), credit: { author: p.author || 'autor en la página', license: p.license, page: p.page } };
  }
  fs.writeFileSync(`${base}.json`, JSON.stringify(saved));
  used.add(saved.id);
  return { ...saved, file: path.join(cache, saved.name) };
}

module.exports = { getPhoto, searchLibrary, SPEC_RE };

async function selftest() {
  const assert = require('assert');
  const lib = [{ id: 'a', subject: 'baker taking bread from oven', tags: ['bakery'], license: 'CC BY 4.0', w: 3000, h: 2000, q: 1 }, { id: 'b', subject: 'bread', tags: ['bakery', 'oven'], license: 'All rights', w: 3000, h: 2000 }, { id: 'c', subject: 'sea', tags: ['coast'], license: 'CC0', w: 3, h: 2 }];
  assert.deepStrictEqual(searchLibrary('bakery breads oven', lib).map((p) => p.id), ['a']);
  assert.strictEqual(thumb('https://upload.wikimedia.org/wikipedia/commons/2/23/A_b.jpg'), 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/23/A_b.jpg/1280px-A_b.jpg');
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-fotos-'));
  try {
    let calls = 0;
    const library = path.join(cache, 'lib.json');
    const at = (n) => `https://upload.wikimedia.org/wikipedia/commons/2/23/${n}.jpg`;
    fs.writeFileSync(library, JSON.stringify({ photos: [{ ...lib[0], file: at('a'), author: 'Ana', page: 'p' }, { ...lib[0], id: 'z', q: 0, file: at('z') }, { ...lib[2], file: 'https://otro.com/x.jpg' }] }));
    const o = { cache, library, get: async () => { calls++; return { ok: true, arrayBuffer: async () => new ArrayBuffer(3) }; } };
    const a = await getPhoto('search: bakery bread', o);
    assert.deepStrictEqual([a.id, a.credit.author], ['a', 'Ana']);
    await getPhoto('search: bakery bread', o);
    assert.strictEqual(calls, 1, 'la elección se conserva');
    assert.strictEqual((await getPhoto('search: bakery bread', { ...o, pick: 2 })).id, 'z');
    await assert.rejects(getPhoto('search: sea coast', o), /no es de Wikimedia/);
    await assert.rejects(getPhoto('search: spaceship', o), /no tiene fotos/);
    const c = await getPhoto('create: un gato', { cache, make: async (_p, o) => fs.writeFileSync(o.outPath, 'x') });
    assert.ok(c.made && fs.existsSync(c.file));
    await assert.rejects(getPhoto('gato', { cache }), /No entiendo/);
  } finally { fs.rmSync(cache, { recursive: true, force: true }); }
  return 'OK photos.js';
}
if (require.main === module) selftest().then(console.log).catch((e) => { console.error(e); process.exit(1); });
