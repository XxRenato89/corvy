#!/usr/bin/env node
// Scraping rápido sin navegador: baja el HTML como un Chrome normal y saca los datos que la página ya trae
// incrustados (JSON-LD, og:*, JSON de la app). Mucho más rápido que abrir, hacer snapshot y clic página por página.
// Uso:
//   node scrape.js page <url> [--key nombreClave ...] [--out archivo.json]
//   node scrape.js airbnb <id|url> [...más] [--out archivo.json]
//   node scrape.js images <dir> <url|archivo.txt> [...] [--prefix p] [--width 960]
//   node scrape.js links <url> [--match regex]            (links de una página, sin navegador)
//   node scrape.js sitemap <sitio> [--match regex] [--limit N]  (todas las URL que el sitio declara)
//   node scrape.js product <url> [...]                    (producto por JSON-LD: nombre, precio, fotos, sku, nota)
//   node scrape.js shopify <tienda>                       (catálogo completo por /products.json)
//   node scrape.js woo <tienda>                           (catálogo WooCommerce por su Store API)
//   node scrape.js selftest
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, 'Accept-Language': 'es-CL,es;q=0.9,en;q=0.8', Accept: 'text/html,application/xhtml+xml,*/*' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Una petición con 1 reintento si el sitio responde 429 (demasiadas peticiones).
async function get(url, headers) {
  const r = await fetch(url, { headers, redirect: 'follow' });
  if (r.status !== 429) return r;
  await sleep(5000);
  return fetch(url, { headers, redirect: 'follow' });
}

async function getHtml(url) {
  const r = await get(url, HEADERS);
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  return r.text();
}

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Valor JSON que sigue a `"clave":` dentro del HTML (objeto, arreglo, texto o número), con corchetes balanceados.
function jsonAt(html, key, from = 0) {
  const i = html.indexOf(`"${key}":`, from);
  if (i < 0) return undefined;
  let s = i + key.length + 3;
  while (html[s] === ' ') s++;
  const open = html[s];
  if (open !== '{' && open !== '[') {
    const m = html.slice(s).match(/^("(?:[^"\\]|\\.)*"|-?[\d.]+(?:e-?\d+)?|true|false|null)/);
    return m ? JSON.parse(m[1]) : undefined;
  }
  const close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false;
  for (let e = s; e < html.length; e++) {
    const c = html[e];
    if (inStr) { if (c === '\\') e++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) {
      try { return JSON.parse(html.slice(s, e + 1)); } catch { return undefined; }
    }
  }
  return undefined;
}

function parsePage(html, url, keys = []) {
  const meta = {};
  for (const m of html.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/g)) meta[m[1]] = decode(m[2]);
  const ldjson = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
    .filter(Boolean);
  const images = [...new Set((html.match(/https?:\/\/[^"'\s\\)]+?\.(?:jpe?g|png|webp)/gi) || []))];
  const out = { url, title: decode((html.match(/<title[^>]*>([^<]*)/) || [])[1] || ''), meta, ldjson, images };
  for (const k of keys) out[k] = jsonAt(html, k);
  return out;
}

async function airbnb(idOrUrl) {
  const id = String(idOrUrl).match(/(\d{6,})/)?.[1];
  if (!id) throw new Error(`No reconozco el anuncio: ${idOrUrl}`);
  const url = `https://www.airbnb.cl/rooms/${id}`;
  const html = await getHtml(url);
  const p = parsePage(html, url);
  const ld = p.ldjson.find((x) => x['@type'] === 'VacationRental') || {};
  const amen = jsonAt(html, 'seeAllAmenitiesGroups') || [];
  return {
    id,
    url,
    title: (ld.name || p.meta['og:description'] || '').trim(),
    summary: p.meta['og:title'] || '', // "Tipo · Ciudad · ★4.9 · 2 habitaciones · 3 camas · 2 baños"
    description: ld.description || '', // ojo: Airbnb lo corta en ~500 caracteres
    rating: ld.aggregateRating?.ratingValue ?? null,
    reviews: Number(ld.aggregateRating?.ratingCount || 0),
    guests: jsonAt(html, 'personCapacity') ?? null,
    amenities: amen.map((g) => ({ group: g.title, items: g.amenities.filter((a) => a.available).map((a) => a.title) })).filter((g) => g.items.length),
    photos: p.images.filter((u) => u.includes(`/Hosting-${id}/`)).map((u) => u.split('?')[0]),
  };
}

const abs = (href, base) => { try { return new URL(decode(href), base).href.split('#')[0]; } catch { return ''; } };

function links(html, base, match) {
  const re = match ? new RegExp(match) : null;
  const all = [...html.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => abs(m[1], base)).filter((u) => /^https?:/.test(u));
  return [...new Set(all)].filter((u) => !re || re.test(u));
}

// Sigue índices de sitemap (un nivel de anidación basta en casi todos los sitios).
async function sitemap(site, match, limit = 5000) {
  const root = new URL(site).origin;
  const re = match ? new RegExp(match) : null;
  const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => decode(m[1]));
  let xml = '';
  try { xml = await getHtml(`${root}/sitemap.xml`); } catch {
    const robots = await getHtml(`${root}/robots.txt`).catch(() => '');
    const sm = robots.match(/^sitemap:\s*(\S+)/im)?.[1];
    if (!sm) throw new Error('El sitio no publica sitemap.xml');
    xml = await getHtml(sm);
  }
  let urls = locs(xml);
  if (/<sitemapindex/i.test(xml)) {
    const out = [];
    for (const sm of urls) {
      if (out.length >= limit) break;
      out.push(...locs(await getHtml(sm).catch(() => '')));
      await sleep(300);
    }
    urls = out;
  }
  return urls.filter((u) => !re || re.test(u)).slice(0, limit);
}

// Producto genérico desde JSON-LD (sirve en Tiendanube, MercadoLibre, Shopify, Woo y la mayoría de tiendas).
function productFrom(p) {
  const flat = p.ldjson.flatMap((x) => (Array.isArray(x) ? x : x['@graph'] || [x]));
  const prod = flat.find((x) => [].concat(x['@type']).includes('Product'));
  if (!prod) return { url: p.url, title: p.meta['og:title'] || p.title, error: 'sin JSON-LD de producto' };
  const offer = [].concat(prod.offers || [])[0] || {};
  const imgs = [].concat(prod.image || []).map((i) => (typeof i === 'string' ? i : i.url)).filter(Boolean);
  return {
    url: p.url,
    name: prod.name,
    sku: prod.sku || null,
    brand: prod.brand?.name || prod.brand || null,
    price: Number(offer.price ?? offer.lowPrice) || null,
    currency: offer.priceCurrency || null,
    available: offer.availability ? /InStock/i.test(offer.availability) : null,
    rating: prod.aggregateRating?.ratingValue ?? null,
    reviews: Number(prod.aggregateRating?.reviewCount || prod.aggregateRating?.ratingCount || 0),
    description: prod.description || '',
    images: imgs.length ? imgs : [p.meta['og:image']].filter(Boolean),
  };
}

// Recorre páginas de una API JSON hasta que vuelva vacía.
async function paged(makeUrl, pick, max = 40) {
  const all = [];
  for (let page = 1; page <= max; page++) {
    const r = await get(makeUrl(page), { 'User-Agent': UA, Accept: 'application/json' });
    if (!r.ok) {
      if (page === 1) throw new Error(`HTTP ${r.status}: la tienda no expone esa API`);
      console.error(`AVISO: resultado PARCIAL (${all.length} items): la página ${page} respondió ${r.status}. Completa con sitemap --match /products/ + product.`);
      break;
    }
    const items = pick(await r.json());
    if (!items?.length) break;
    all.push(...items);
    await sleep(400);
  }
  return all;
}

const shopify = (store) => paged(
  (n) => `${new URL(store).origin}/products.json?limit=250&page=${n}`,
  (j) => (j.products || []).map((x) => ({
    id: x.id, title: x.title, handle: x.handle, url: `${new URL(store).origin}/products/${x.handle}`, vendor: x.vendor, type: x.product_type,
    price: Number(x.variants?.[0]?.price) || null, available: x.variants?.some((v) => v.available) ?? null,
    variants: (x.variants || []).map((v) => `${v.title}: ${v.price}`), images: (x.images || []).map((i) => i.src),
    description: (x.body_html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  })),
);

const woo = (store) => paged(
  (n) => `${new URL(store).origin}/wp-json/wc/store/v1/products?per_page=100&page=${n}`,
  (j) => (Array.isArray(j) ? j : []).map((x) => ({
    id: x.id, title: decode(x.name || ''), url: x.permalink, sku: x.sku,
    price: x.prices ? Number(x.prices.price) / 10 ** (x.prices.currency_minor_unit ?? 0) : null, currency: x.prices?.currency_code,
    available: x.is_in_stock, images: (x.images || []).map((i) => i.src),
    description: (x.short_description || x.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  })),
);

async function downloadImages(dir, urls, { prefix = '', width = 0 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const done = [];
  for (const [i, raw] of urls.entries()) {
    const url = width && raw.includes('muscache.com') ? `${raw.split('?')[0]}?im_w=${width}` : raw;
    const name = prefix ? `${prefix}-${i + 1}.jpg` : path.basename(raw.split('?')[0]).replace(/\.(jpe?g|png|webp)$/i, '') + '.jpg';
    const file = path.join(dir, name);
    if (fs.existsSync(file)) { done.push(file); continue; }
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) { console.error(`FALLO ${url} (${r.status} ${type})`); continue; }
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    done.push(file);
  }
  return done;
}

function flag(args, name, def) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

function selftest() {
  const assert = require('assert');
  const html = '<meta property="og:title" content="A &amp; B"><script type="application/ld+json">{"@type":"VacationRental","name":"X"}</script>'
    + '"a":{"b":[1,"}]",{"c":2}]},"n":4.5,"s":"h\\"i","img":"https://x.com/p/1.jpeg?w=1"';
  assert.deepStrictEqual(jsonAt(html, 'a'), { b: [1, '}]', { c: 2 }] });
  assert.strictEqual(jsonAt(html, 'n'), 4.5);
  assert.strictEqual(jsonAt(html, 's'), 'h"i');
  assert.strictEqual(jsonAt(html, 'nada'), undefined);
  const p = parsePage(html, 'u', ['n']);
  assert.strictEqual(p.meta['og:title'], 'A & B');
  assert.strictEqual(p.ldjson[0].name, 'X');
  assert.deepStrictEqual(p.images, ['https://x.com/p/1.jpeg']);
  assert.strictEqual(p.n, 4.5);
  assert.deepStrictEqual(links('<a href="/a?x=1#y">A</a><a class="b" href="https://o.com/b">B</a><a href="/a?x=1">', 'https://s.cl/z'), ['https://s.cl/a?x=1', 'https://o.com/b']);
  const prod = productFrom(parsePage('<script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Polera","sku":"P1","image":["https://s.cl/1.jpg"],"offers":{"price":"9990","priceCurrency":"CLP","availability":"https://schema.org/InStock"}}]}</script>', 'u'));
  assert.deepStrictEqual([prod.name, prod.price, prod.currency, prod.available, prod.images[0]], ['Polera', 9990, 'CLP', true, 'https://s.cl/1.jpg']);
  console.log('selftest OK');
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const out = flag(args, '--out');
  const save = (data) => {
    const text = JSON.stringify(data, null, 2);
    if (out) { fs.writeFileSync(out, text); console.log(`[ARCHIVO: ${path.resolve(out)}]`); } else console.log(text);
  };
  if (cmd === 'selftest') return selftest();
  if (cmd === 'page') {
    const keys = [];
    let k;
    while ((k = flag(args, '--key'))) keys.push(k);
    return save(parsePage(await getHtml(args[0]), args[0], keys));
  }
  if (cmd === 'airbnb') {
    const res = [];
    for (const a of args) { res.push(await airbnb(a)); await sleep(800); } // pausa corta: no martillar el sitio
    return save(res.length === 1 ? res[0] : res);
  }
  const match = flag(args, '--match');
  if (cmd === 'links') return save(links(await getHtml(args[0]), args[0], match));
  if (cmd === 'sitemap') return save(await sitemap(args[0], match, Number(flag(args, '--limit', 5000))));
  if (cmd === 'product') {
    const res = [];
    for (const u of args) { res.push(productFrom(parsePage(await getHtml(u), u))); await sleep(500); }
    return save(res.length === 1 ? res[0] : res);
  }
  if (cmd === 'shopify') return save(await shopify(args[0]));
  if (cmd === 'woo') return save(await woo(args[0]));
  if (cmd === 'images') {
    const prefix = flag(args, '--prefix', '');
    const width = Number(flag(args, '--width', 0));
    const [dir, ...src] = args;
    const urls = src.flatMap((s) => (fs.existsSync(s) ? fs.readFileSync(s, 'utf8').split(/\s+/) : [s])).filter((u) => /^https?:\/\//.test(u));
    const files = await downloadImages(dir, urls, { prefix, width });
    console.log(`DESCARGADAS ${files.length}/${urls.length} en ${path.resolve(dir)}`);
    return;
  }
  console.log('Uso: scrape.js page <url> [--key k] | airbnb <id...> | product <url...> | shopify <tienda> | woo <tienda> | links <url> [--match re] | sitemap <sitio> [--match re] [--limit N] | images <dir> <urls|archivo> [--prefix p] [--width 960] | selftest  [--out archivo.json]');
}

module.exports = { jsonAt, parsePage, airbnb, downloadImages, links, sitemap, productFrom, shopify, woo };
if (require.main === module) main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
