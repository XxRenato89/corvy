#!/usr/bin/env node
/**
 * Corvy — Ficha de marca: los datos de un negocio guardados una vez, para webs, videos, documentos y QR.
 *   brand.js set <nombre> "phone=+56 9 …" "primary=#0099ff" "logo=C:/ruta/logo.png" …   crea o cambia (campo= lo borra)
 *   brand.js show <nombre>
 *   brand.js list
 * Viven en data/brands (no se suben a git). Si hay logo y no hay color, el color sale del logo.
 * Autotest: node src/brand/brand.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { writeFileAtomic } = require('../lib/atomic-write');
const { toHex } = require('../lib/color');

const DIR = process.env.CORVY_BRANDS_DIR || path.join(__dirname, '..', '..', 'data', 'brands');
const FIELDS = {
  name: 'nombre del negocio', tagline: 'frase corta', about: 'qué hace, en una o dos frases', tone: 'cómo habla (cercano, formal…)',
  primary: 'color principal', secondary: 'segundo color', logo: 'imagen del logo', phone: 'teléfono', whatsapp: 'WhatsApp', email: 'correo',
  address: 'dirección', city: 'ciudad', hours: 'horario; varias líneas separadas por ;', instagram: 'usuario', facebook: 'enlace o usuario', tiktok: 'usuario', web: 'sitio web'
};
const slugOf = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
const fileOf = (slug) => path.join(DIR, `${slug}.json`);

const list = () => { try { return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; } };

function load(name) {
  const slug = slugOf(name);
  if (!slug || !fs.existsSync(fileOf(slug))) throw new Error(`No hay ficha de marca "${name}".${list().length ? ` Hay: ${list().join(', ')}.` : ''} Se crea con: brand.js set "${name}" "phone=…"`);
  return { ...JSON.parse(fs.readFileSync(fileOf(slug), 'utf8')), slug };
}

/** Revisa y ordena los datos; sirve también para una marca escrita dentro del guion de una web. */
function clean(raw) {
  const b = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'slug') continue;
    if (!FIELDS[k]) throw new Error(`La ficha no tiene "${k}". Campos: ${Object.keys(FIELDS).join(', ')}.`);
    const value = String(Array.isArray(v) ? v.join('; ') : v).trim();
    if (!value) continue;
    if (['primary', 'secondary'].includes(k) && !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${k} debe ser un color como #0099ff.`);
    if (k === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error(`Correo no válido: ${value}`);
    if (['phone', 'whatsapp'].includes(k) && value.replace(/\D/g, '').length < 8) throw new Error(`${k} no parece un número completo: ${value}`);
    b[k] = ['instagram', 'tiktok'].includes(k) ? value.replace(/^https?:\/\/(?:www\.)?[^/]+\//i, '').replace(/^@|[/?].*$/g, '') : value;
  }
  return b;
}

/** Color más propio del logo: el saturado que más se repite; ignora blancos, negros, grises y lo transparente. */
function logoColor(file) {
  const raw = execFileSync(require('../paths').ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=64:64,format=rgba', '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true, timeout: 20000, maxBuffer: 1e6 });
  const bins = new Map();
  for (let i = 0; i + 3 < raw.length; i += 4) {
    const c = [raw[i], raw[i + 1], raw[i + 2]];
    const [max, min] = [Math.max(...c), Math.min(...c)];
    if (raw[i + 3] < 200 || max - min < 45 || max < 50) continue;
    const key = c.map((x) => x >> 5).join();
    const b = bins.get(key) || { n: 0, sum: [0, 0, 0] };
    b.n += (max - min) / 255;
    b.count = (b.count || 0) + 1;
    c.forEach((x, k) => { b.sum[k] += x; });
    bins.set(key, b);
  }
  const best = [...bins.values()].sort((a, b) => b.n - a.n)[0];
  return best ? toHex(best.sum.map((x) => x / best.count)) : '';
}

function set(name, changes) {
  const slug = slugOf(name);
  if (!slug) throw new Error('Falta el nombre de la marca.');
  const now = fs.existsSync(fileOf(slug)) ? load(slug) : { name: String(name).trim() };
  const notes = [];
  for (const c of changes) {
    const m = /^(\w+)=([\s\S]*)$/.exec(c);
    if (!m) throw new Error(`No entiendo "${c}". Ejemplo: "phone=+56 9 1234 5678"`);
    now[m[1]] = m[2];
  }
  const next = clean(now);
  if (!next.name) throw new Error('La ficha necesita "name".');
  fs.mkdirSync(DIR, { recursive: true });
  const logo = changes.some((c) => /^logo=./.test(c)) ? path.resolve(next.logo) : '';
  if (logo) {
    if (!/\.(?:png|jpe?g|webp|svg)$/i.test(logo) || !fs.existsSync(logo)) throw new Error(`No encuentro el logo (png, jpg, webp o svg): ${logo}`);
    next.logo = path.join(DIR, `${slug}-logo${path.extname(logo).toLowerCase()}`);
    if (logo !== next.logo) fs.copyFileSync(logo, next.logo);
    if (!next.primary && !/svg$/i.test(logo)) { const c = logoColor(next.logo); if (c) { next.primary = c; notes.push(`Color ${c} tomado del logo: confírmalo.`); } }
  }
  writeFileAtomic(fileOf(slug), `${JSON.stringify(next, null, 1)}\n`);
  return { ficha: slug, ...next, falta: Object.keys(FIELDS).filter((k) => !next[k]).join(', '), ...(notes.length ? { REVISAR: notes } : {}) };
}

module.exports = { load, set, list, clean, slugOf, FIELDS };

function selftest() {
  const assert = require('assert');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-brand-'));
  try {
    const env = { ...process.env, CORVY_BRANDS_DIR: path.join(dir, 'b') };
    const run = (...a) => execFileSync(process.execPath, [__filename, ...a], { env, encoding: 'utf8', stdio: 'pipe', windowsHide: true });
    const logo = path.join(dir, 'l.png');
    execFileSync(require('../paths').ffmpeg(), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=white:s=100x100,drawbox=20:20:60:60:0x0a7cff:fill', '-frames:v', '1', logo], { windowsHide: true });
    const r = JSON.parse(run('set', 'Lavandería Ñuñoa', 'phone=+56 9 1234 5678', 'instagram=https://instagram.com/lava.nunoa/', `logo=${logo}`));
    assert.strictEqual(r.ficha, 'lavanderia-nunoa');
    assert.strictEqual(r.instagram, 'lava.nunoa');
    assert.ok(/^#0[0-9a-f]7[0-9a-f]f[0-9a-f]$/.test(r.primary), r.primary);
    assert.strictEqual(JSON.parse(run('set', 'lavanderia nunoa', 'phone=')).phone, undefined);
    assert.match(run('list'), /lavanderia-nunoa/);
    assert.throws(() => run('set', 'x', 'fono=1'), /no tiene "fono"/);
    assert.throws(() => run('show', 'otra'), /No hay ficha/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK brand.js';
}

if (require.main === module) {
  const [cmd, name, ...rest] = process.argv.slice(2);
  try {
    const r = cmd === 'test' ? selftest() : cmd === 'set' ? set(name, rest) : cmd === 'show' ? load(name) : cmd === 'list' ? list().join('\n') || 'Todavía no hay fichas de marca.' : `Uso: brand.js set|show <nombre> … | list\nCampos: ${Object.entries(FIELDS).map(([k, v]) => `${k} (${v})`).join(', ')}`;
    console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1));
  } catch (e) { console.error(e.message); process.exit(1); }
}
