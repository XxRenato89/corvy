#!/usr/bin/env node
/**
 * Corvy — Webs completas desde un guion corto: secciones, letras, fotos, objetos 3D, textos para Google y revisión en celular y PC.
 *   site.js make <guion.json>
 *   site.js fix <guion.json> "hero.title=Nuevo" "services.items.2.price=$9.990" "look=poster" …
 *   site.js show <guion.json>      el guion en pocas líneas
 *   site.js options                secciones, campos y estilos
 *   site.js serve <guion.json>     la abre en este PC para verla (Ctrl+C para cerrar)
 * La web queda en la carpeta "web" junto al guion, lista para subir a cualquier hosting. Autotest: node src/site/site.js test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const paths = require('../paths');
const { parseFlags } = require('../lib/cli-flags');
const { info } = require('../media/video');
const { getPhoto, SPEC_RE } = require('../media/photos');
const { flowClip, FLOW_RE } = require('../media/flow');
const { normalize, applyChanges, SECTIONS, LOOKS } = require('./spec');
const looks = require('./looks');
const { page, esc, stackTheme } = require('./sections');

const FONTS = path.join(__dirname, '..', '..', 'data', 'fonts');
const IMAGE_RE = /\.(?:png|jpe?g|webp|bmp|avif)$/i;
const VIDEO_RE = /\.(?:mp4|mov|m4v|webm)$/i;
const sha = (x) => crypto.createHash('sha1').update(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)).digest('hex').slice(0, 10);

const ffmpeg = (args) => new Promise((resolve, reject) => execFile(paths.ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, timeout: 10 * 60000, maxBuffer: 8e6 }, (e, _o, err) => (e ? reject(new Error(`ffmpeg: ${String(err).trim().split(/\r?\n/).pop() || e.message}`)) : resolve())));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };

/** Ajusta una foto al ancho pedido; nunca la agranda. Guarda dos tamaños. */
async function photo(src, out, max = 1600) {
  const { ancho } = await info(src);
  const name = `img/${sha([fs.readFileSync(src).toString('base64').length, sha(fs.readFileSync(src)), max])}`;
  const make = async (w, file) => { if (!fs.existsSync(path.join(out, file))) await ffmpeg(['-i', src, '-vf', `scale='min(${w},iw)':-2:flags=lanczos`, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '78', path.join(out, file)]); };
  await make(max, `${name}.webp`);
  const small = ancho > 900 ? `${name}-m.webp` : '';
  if (small) await make(720, small);
  const r = await info(path.join(out, `${name}.webp`)).catch(() => null) || await info(src);
  return { kind: 'image', src: `${name}.webp`, small, w: r.ancho, h: r.alto };
}

async function clip(src, out, { loop }) {
  const i = await info(src);
  const name = `video/${sha([src, fs.statSync(src).size, loop])}`;
  const file = path.join(out, `${name}.mp4`);
  const limit = "scale='if(gt(iw,ih),min(1280,iw),min(720,iw))':-2";
  if (!fs.existsSync(file)) {
    // De fondo: máximo 12 s y sin sonido. Con controles: completo.
    await ffmpeg([...(loop ? ['-t', '12'] : []), '-i', src, '-vf', limit, ...(loop ? ['-an'] : ['-c:a', 'aac', '-b:a', '128k']), '-c:v', 'libx264', '-preset', 'medium', '-crf', loop ? '27' : '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
    await ffmpeg(['-ss', String(Math.min(1.5, i.segundos / 3)), '-i', src, '-vf', limit, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '75', path.join(out, `${name}.webp`)]);
  }
  const r = await info(file);
  return { kind: 'video', src: `${name}.mp4`, still: `${name}.webp`, w: r.ancho, h: r.alto };
}

/** Junta y prepara todas las imágenes del guion. Lo ya hecho se reutiliza. */
async function assets(site, dir, out, cache, onStep) {
  const used = new Set();
  const credits = [];
  const spins = [];
  const rounds = [];
  const jobs = [];
  const local = (f) => { const full = path.resolve(dir, f); if (!fs.existsSync(full)) throw new Error(`No existe: ${full}`); return full; };
  const fromFlow = async (value, o) => {
    onStep?.('Clip de Google Flow');
    const r = await flowClip(value, { cache, onStep, ...o, pick: Number(o.pick) || 1 });
    if (!site.warnings.some((w) => /Google Flow/.test(w))) site.warnings.push(`Hay clips creados con IA en Google Flow${r.reused ? '' : ` (hoy: ${r.usedToday} de ${r.limit} créditos)`}: sirven de ambiente, no como prueba del local, el equipo o un producto real. Díselo al usuario.`);
    return r.file;
  };
  const want = (value, set, { alt, wide = false, pick, hero = false, theme }) => {
    if (!value) return;
    const spin = /^3d:\s*(.+)$/i.exec(value);
    if (spin) {
      const { OBJECTS } = require('../promo/script');
      const [object, image] = spin[1].split('|').map((x) => x.trim());
      const file = /\.(?:glb|gltf|blend|fbx|obj|stl)$/i.test(object);
      if (!file && !/^text:\s*\S/.test(object) && !OBJECTS.includes(object)) throw new Error(`No existe el objeto 3D "${object}". Hay: ${OBJECTS.join(', ')}, text:-30% o un modelo propio.`);
      const obj = file ? local(object) : object;
      const pic = image ? local(image) : object === 'logo' ? site.brand.logo : undefined;
      // Sobre un fondo del color de la marca, el objeto toma el color compañero para que se despegue.
      const onBrand = ['brand', 'deep'].includes(theme);
      const main = onBrand ? site.tokens.pop : site.tokens.brand;
      const second = onBrand ? '#ffffff' : site.tokens.pop;
      if (hero) {
        const dir3 = `img/giro-${sha([obj, pic || '', main, second, pic ? fs.statSync(pic).size : 0, ...['objects.py', 'scene.py'].map((f) => sha(fs.readFileSync(path.join(__dirname, '..', 'promo', f))))])}`;
        rounds.push({ object: obj, image: pic, main, second, dir: path.join(out, dir3) });
        set({ kind: 'sequence', src: `${dir3}/01.webp`, dir: dir3, frames: 36, w: 1000, h: 1000, alt });
        return;
      }
      const name = `img/3d-${sha([obj, pic || '', main, second, pic ? fs.statSync(pic).size : 0, sha(fs.readFileSync(path.join(__dirname, '..', 'promo', 'objects.py')))])}.webp`;
      if (!spins.some((x) => x.name === name)) spins.push({ name, object: obj, image: pic, main, second, out: path.join(out, name) });
      set({ kind: 'spin', src: name, still: name.replace(/\.webp$/, '-fijo.webp'), w: 560, h: 560, alt });
      return;
    }
    const cut = /^cutout( solid)?:\s*(.+)$/is.exec(value);
    if (cut) {
      jobs.push(async () => {
        onStep?.('Recortando la foto');
        const from = SPEC_RE.test(cut[2]) ? await getPhoto(cut[2], { cache, pick: Number(pick) || 1, used }) : { file: local(cut[2]) };
        if (from.credit && !credits.some((c) => c.page === from.credit.page)) credits.push(from.credit);
        const png = path.join(cache, `recorte-${sha(fs.readFileSync(from.file))}${cut[1] ? '-macizo' : ''}.png`);
        if (!fs.existsSync(png)) { const r = await require('../media/cutout').cutout(from.file, png, { trim: true, solid: Boolean(cut[1]) }); if (r.REVISAR) site.warnings.push(`Recorte: ${r.REVISAR}`); }
        set({ ...(await photo(png, out, 1200)), kind: 'cut', alt });
      });
      return;
    }
    if (FLOW_RE.test(value)) {
      jobs.push(async () => { set({ ...(await clip(await fromFlow(value, { vertical: !wide, pick }), out, { loop: true })), alt }); });
      return;
    }
    jobs.push(async () => {
      if (SPEC_RE.test(value)) {
        onStep?.(`Foto: ${value}`);
        const p = await getPhoto(value, { cache, wide, pick: Number(pick) || 1, used });
        if (p.credit && !credits.some((c) => c.page === p.credit.page)) credits.push(p.credit);
        if (p.made && !site.warnings.some((w) => /creadas con IA/.test(w))) site.warnings.push('Hay imágenes creadas con IA: sirven de ambiente; los productos, el local y el equipo deberían ser fotos reales. Díselo al usuario.');
        if (p.repeated) site.warnings.push(`Se repite una foto: la biblioteca no tiene más de "${value}". Cambia la búsqueda o pon una propia.`);
        return set({ ...(await photo(p.file, out)), alt });
      }
      const f = local(value);
      if (VIDEO_RE.test(f)) return set({ ...(await clip(f, out, { loop: true })), alt });
      if (!IMAGE_RE.test(f)) throw new Error(`Formato no compatible: ${value}`);
      return set({ ...(await photo(f, out)), alt });
    });
  };
  const plain = (s) => String(s || '').replace(/\*/g, '');
  for (const s of site.sections) {
    want(s.photo, (m) => { s.media = m; }, { alt: s.type === 'hero' ? site.brand.name : plain(s.title), wide: s.type === 'hero', pick: s.pick, hero: s.type === 'hero', theme: s.theme });
    if (s.type === 'compare') { want(s.before, (m) => { s.before = m; }, { alt: 'Antes', wide: true }); want(s.after, (m) => { s.after = m; }, { alt: 'Después', wide: true }); }
    (s.items || []).forEach((x, i) => { if (x.photo) want(x.photo, (m) => { x.media = m; }, { alt: plain(x.title), pick: x.pick, theme: s.mode === 'stack' ? stackTheme(site, s, i) : s.theme }); });
    for (const x of s.items || []) if (x.photos) { x.medias = []; x.photos.forEach((p, i) => want(p, (m) => { x.medias[i] = m; }, { alt: `${plain(x.title)}, foto ${i + 2}`, theme: 'tint' })); }
    if (s.type === 'gallery') {
      s.medias = [];
      s.photos.forEach((p, i) => want(p, (m) => { s.medias[i] = m; }, { alt: `${site.brand.name}, foto ${i + 1}` }));
    }
    if (s.type === 'video' && FLOW_RE.test(s.video)) jobs.push(async () => { s.media = await clip(await fromFlow(s.video, { pick: s.pick }), out, { loop: false }); });
    else if (s.type === 'video') { const f = local(s.video); if (!VIDEO_RE.test(f)) throw new Error(`"video" debe ser un mp4, mov o webm: ${s.video}`); jobs.push(async () => { s.media = await clip(f, out, { loop: false }); }); }
  }
  // De a una: las imágenes creadas ocupan la misma cuenta y las demás son rápidas.
  // Los problemas de fotos se juntan y se dicen todos de una vez, para corregirlos en un solo cambio.
  const failed = [];
  for (const j of jobs) try { await j(); } catch (e) { failed.push(e.message); }
  if (failed.length) throw new Error([...new Set(failed)].join('\n'));
  for (const s of site.sections) if (s.slides?.some((x) => x.item.media.kind === 'image')) site.warnings.push('En la portada hay productos con el fondo de la foto puesto: con "cutout: …" o "3d:…" flotan y se ven mucho mejor.');
  const missing = spins.filter((x) => !fs.existsSync(x.out));
  if (missing.length) { onStep?.(`Dibujando ${missing.length} objeto(s) 3D`); await require('../promo/turntable').turntables(missing); }
  const turns = rounds.filter((x) => !fs.existsSync(x.dir));
  if (turns.length) { onStep?.('Dibujando el giro 3D de la portada'); await require('../promo/turntable').sequences(turns); }
  return credits;
}

/** Letras guardadas en la propia web. Sin internet, la página usa las del equipo. */
async function fonts(look, out, warnings) {
  const css = [];
  const preload = [];
  for (const f of new Map([looks.LOOKS[look].display, looks.LOOKS[look].body].map((x) => [x[1], x])).values()) {
    const file = path.join(FONTS, `${f[1]}-${f[2]}.woff2`);
    try {
      if (!fs.existsSync(file)) {
        const r = await fetch(looks.fontUrl(f), { signal: AbortSignal.timeout(30000) });
        const data = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
        if (!data || data.subarray(0, 4).toString() !== 'wOF2') throw new Error(`respondió ${r.status}`);
        write(file, data);
      }
      write(path.join(out, 'fonts', path.basename(file)), fs.readFileSync(file));
      css.push(`@font-face{font-family:"${f[0]}";src:url(fonts/${path.basename(file)}) format("woff2");font-weight:${f[2] === 'vf' ? '100 900' : f[2]};font-display:swap}`);
      preload.push(`fonts/${path.basename(file)}`);
    } catch (e) { warnings.push(`No pude bajar la letra ${f[0]} (${e.message}): quedó una del sistema. Repite con internet.`); }
  }
  return { css: css.join('\n'), preload };
}

async function make(file, { onStep, look = true } = {}) {
  const started = Date.now();
  const dir = path.dirname(path.resolve(file));
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''));
  for (const s of raw.sections || []) {
    if (!['catalog', 'order'].includes(s.type) || !s.list) continue;
    // El catálogo sale directo del Excel: ni se copia ni se lee por el chat.
    const rows = await require('../documents/letters').readRows(path.resolve(dir, s.list));
    const names = { title: /^(?:producto|nombre|titulo|título|title|name)$/i, text: /^(?:descripcion|descripción|detalle|text|description)$/i, price: /^(?:precio|valor|price)$/i, category: /^(?:categoria|categoría|tipo|category)$/i, photo: /^(?:foto|imagen|photo|image)$/i };
    const cols = Object.fromEntries(Object.entries(names).map(([k, re]) => [k, Object.keys(rows[0] || {}).find((c) => re.test(c.trim()))]));
    if (!cols.title) throw new Error(`${s.list} necesita una columna "producto" o "nombre". Tiene: ${Object.keys(rows[0] || {}).join(', ')}.`);
    s.items = rows.filter((r) => String(r[cols.title] || '').trim()).map((r) => Object.fromEntries(Object.entries(cols).filter(([, c]) => c && String(r[c] ?? '').trim()).map(([k, c]) => { const v = String(r[c]).trim(); return [k, k === 'price' && /^\d+$/.test(v) ? `$${Number(v).toLocaleString('es-CL')}` : k === 'photo' && !SPEC_RE.test(v) && !/^3d:/i.test(v) ? path.resolve(path.dirname(path.resolve(dir, s.list)), v) : v]; })));
  }
  const site = normalize(raw);
  site.tokens = looks.tokens(site.look, site.brand);
  // Cada sección cambia de ambiente siguiendo el orden de su estilo; nunca dos iguales seguidas.
  const { flow, services } = looks.LOOKS[site.look];
  site.palette = flow.filter((t) => t !== 'bg');
  let turn = 0;
  site.sections.forEach((s, i) => {
    const before = site.sections[i - 1]?.theme;
    s.theme = s.color || flow[turn % flow.length];
    if (!s.color) { turn++; if (s.theme === before) s.theme = flow[turn++ % flow.length]; }
    // El fondo de cada producto en su ficha y su tarjeta: recorre la paleta para que no se vean iguales.
    if (s.slides) s.slides.forEach((x, k) => { x.color ||= site.palette[k % site.palette.length]; x.item.tone = x.color; });
    if (s.slides) s.theme = s.slides[0].color;
    if (s.type === 'services') s.mode = s.style || (services === 'rail' && s.items.length < 3 ? 'stack' : services);
  });
  const out = path.join(dir, 'web');
  const cache = path.join(dir, '.web-cache');
  // Solo se escribe en una carpeta "web" propia: nunca encima de otro proyecto.
  if (fs.existsSync(out) && !fs.existsSync(path.join(cache, 'corvy-web'))) throw new Error(`Ya existe ${out} y no la hice yo. Pon el guion en otra carpeta.`);
  for (const d of [cache, path.join(out, 'img'), path.join(out, 'video')]) fs.mkdirSync(d, { recursive: true });
  if (!fs.existsSync(path.join(cache, 'corvy-web'))) fs.writeFileSync(path.join(cache, 'corvy-web'), '');
  const credits = await assets(site, dir, out, cache, onStep);
  for (const s of site.sections) if (['slider', 'catalog', 'services'].includes(s.type)) s.items.forEach((x, k) => { x.tone ||= site.palette[k % site.palette.length]; });
  const { css, preload } = await fonts(site.look, out, site.warnings);
  const L = looks.LOOKS[site.look];
  const t = site.tokens;
  const style = `${css}\n:root{--page:${t.themes[site.sections[0].theme].bg};--glow:${t.brand};--tone1:${t.brand};--tone2:${t.themes.tint.bg};--display:"${L.display[0]}";--body:"${L.body[0]}";color-scheme:light}\n${Object.entries(t.themes).map(([n, x]) => `.t-${n}{${Object.entries(x).map(([k, v]) => `--${k}:${v}`).join(';')}}`).join('\n')}\n${fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8')}`;
  const cssName = `style-${sha(style)}.css`;
  for (const f of fs.readdirSync(out)) if (/^style-\w+\.css$/.test(f)) fs.rmSync(path.join(out, f));
  write(path.join(out, cssName), style);
  const js = fs.readFileSync(path.join(__dirname, 'motion.js'), 'utf8') + fs.readFileSync(path.join(__dirname, 'ui.js'), 'utf8');
  const jsName = `motion-${sha(js)}.js`;
  for (const f of fs.readdirSync(out)) if (/^motion-\w+\.js$/.test(f) && f !== jsName) fs.rmSync(path.join(out, f));
  write(path.join(out, jsName), js);
  let logo = '';
  let icon = 'icon.svg';
  write(path.join(out, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${t.brand}"/><text x="32" y="45" font-family="system-ui,sans-serif" font-size="38" font-weight="800" text-anchor="middle" fill="${t.themes.brand.ink}">${esc([...site.brand.name][0].toUpperCase())}</text></svg>`);
  if (site.brand.logo) {
    const src = path.resolve(dir, site.brand.logo);
    if (!fs.existsSync(src)) site.warnings.push(`No encuentro el logo ${src}: usé el nombre.`);
    else if (/\.svg$/i.test(src)) { fs.copyFileSync(src, path.join(out, 'logo.svg')); logo = icon = 'logo.svg'; } else { await ffmpeg(['-i', src, '-vf', "scale=-2:'min(132,ih)'", '-frames:v', '1', path.join(out, 'logo.png')]); logo = icon = 'logo.png'; }
  }
  // La imagen que muestran WhatsApp y redes al compartir el enlace.
  const first = site.sections.map((s) => s.media).find((m) => m?.kind === 'image' || m?.kind === 'video');
  let cover = '';
  if (first) { cover = 'compartir.jpg'; await ffmpeg(['-i', path.join(out, first.kind === 'video' ? first.still : first.src), '-vf', 'scale=1200:630:force_original_aspect_ratio=increase,crop=1200:630', '-frames:v', '1', '-q:v', '4', path.join(out, cover)]); }
  const html = page(site, { css: cssName, js: jsName, icon, logo, cover, credits, preload, year: new Date().getFullYear() });
  // Si alguien tocó la página a mano, se guarda su versión antes de reemplazarla.
  const index = path.join(out, 'index.html');
  const seal = path.join(cache, 'corvy-web');
  const last = fs.readFileSync(seal, 'utf8');
  if (last && fs.existsSync(index) && sha(fs.readFileSync(index)) !== last) {
    const copy = path.join(dir, `editada-a-mano-${Date.now()}.html`);
    fs.copyFileSync(index, copy);
    site.warnings.push(`La página tenía cambios hechos a mano que no están en el guion. Los guardé en ${copy}: pásalos al guion con "fix".`);
  }
  write(index, html);
  fs.writeFileSync(seal, sha(Buffer.from(html)));
  // Fuera lo que ya no se usa (cambios de foto anteriores).
  for (const d of ['img', 'video', 'fonts']) if (fs.existsSync(path.join(out, d))) for (const f of fs.readdirSync(path.join(out, d))) if (!html.includes(`${d}/${f}`) && !style.includes(`${d}/${f}`)) fs.rmSync(path.join(out, d, f), { recursive: true });
  const bytes = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + fs.statSync(path.join(e.parentPath || e.path, e.name)).size, 0);
  let vista;
  if (look) {
    onStep?.('Revisando en celular y PC');
    vista = path.join(dir, 'vista.png');
    site.warnings.push(...await require('./check').check(out, vista));
  }
  return { web: path.join(out, 'index.html'), ...(vista ? { vista } : {}), secciones: site.sections.map((s, i) => `${i + 1} ${s.type}`).join(', '), peso_mb: Number((bytes / 1048576).toFixed(2)), demoro_s: Math.round((Date.now() - started) / 1000), ...(site.warnings.length ? { REVISAR: site.warnings } : {}) };
}

async function fix(file, changes, opts) {
  const before = fs.readFileSync(file, 'utf8');
  const next = applyChanges(JSON.parse(before.replace(/^\ufeff/, '')), changes);
  fs.writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
  try { return await make(file, opts); } catch (e) { fs.writeFileSync(file, before); throw e; }
}

function show(file) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cut = (x) => { const v = typeof x === 'string' ? x : JSON.stringify(x); return v.length > 90 ? `${v.slice(0, 90)}…` : v; };
  return [`marca ${typeof s.brand === 'string' ? s.brand : s.brand?.name} · estilo ${s.look || 'showcase'}`, ...s.sections.map((x, i) => `${i + 1}. ${x.type} · ${Object.entries(x).filter(([k]) => !['type', 'items'].includes(k)).map(([k, v]) => `${k}: ${cut(v)}`).join(' · ')}${(x.items || []).map((y, k) => `\n   ${k + 1}) ${cut(Object.values(y).join(' | '))}`).join('')}`)].join('\n');
}
const options = () => [`look: ${LOOKS.join(', ')}`, ...Object.entries(SECTIONS).map(([k, d]) => `${k}: title, text${d.fields.length ? `, ${d.fields.join(', ')}` : ''}${d.items ? ` · items: { ${d.items.join(', ')} }` : ''}`), 'photo: ruta · "search: bakery bread" (biblioteca libre, en inglés) · "create: …" (IA) · "3d:cup" o "3d:phone|captura.png" · un video corto · "cutout: foto.jpg" (recorta el producto y lo hace flotar; "cutout solid: …" si tiene etiqueta blanca)'].join('\n');

async function selftest() {
  const assert = require('assert');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-site-test-'));
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1800x1200', '-frames:v', '1', path.join(dir, 'a.jpg')]);
    fs.writeFileSync(path.join(dir, 'lista.csv'), 'Producto;Precio;Categoría\nPan;1990;Dulce\nTé;$2.500;Bebida\n');
    const f = path.join(dir, 'guion.json');
    fs.writeFileSync(f, JSON.stringify({ brand: { name: 'Prueba', whatsapp: '912345678' }, look: 'poster', sections: [{ type: 'hero', title: 'Hola', photo: 'a.jpg' }, { type: 'catalog', list: 'lista.csv' }, { type: 'contact' }] }));
    const browser = Boolean(paths.browserExe(['chrome', 'brave', 'edge']));
    const r = await make(f, { look: browser });
    const html = fs.readFileSync(r.web, 'utf8');
    assert.ok(html.includes('$1.990') && html.includes('data-add="pan"') && html.includes('$2.500') && html.includes('data-cat="Bebida"'));
    assert.strictEqual(fs.readdirSync(path.join(dir, 'web', 'img')).length, 2);
    assert.deepStrictEqual((r.REVISAR || []).filter((x) => !/letra/.test(x)), []);
    await fix(f, ['hero.photo='], { look: false });
    assert.strictEqual(fs.readdirSync(path.join(dir, 'web', 'img')).length, 0, 'se borra lo que no se usa');
    fs.appendFileSync(path.join(dir, 'web', 'index.html'), '<!-- mano -->');
    assert.match((await make(f, { look: false })).REVISAR.join(), /hechos a mano/);
    assert.ok(!((await make(f, { look: false })).REVISAR || []).join().includes('a mano'));
    await assert.rejects(fix(f, ['hero.photo=nada.jpg'], { look: false }), /No existe/);
    assert.ok(!/nada\.jpg/.test(fs.readFileSync(f, 'utf8')), 'una corrección fallida no daña el guion');
    fs.mkdirSync(path.join(dir, 'x', 'web'), { recursive: true });
    fs.copyFileSync(f, path.join(dir, 'x', 'guion.json'));
    fs.copyFileSync(path.join(dir, 'lista.csv'), path.join(dir, 'x', 'lista.csv'));
    await assert.rejects(make(path.join(dir, 'x', 'guion.json')), /no la hice yo/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return 'OK site.js';
}

function serve(file) {
  const dir = path.join(path.dirname(path.resolve(file)), 'web');
  const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2', mp4: 'video/mp4' };
  const s = require('http').createServer((q, r) => {
    const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(dir + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end('No existe'); }
    r.writeHead(200, { 'Content-Type': types[path.extname(f).slice(1)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => { console.log(`http://127.0.0.1:${s.address().port}/`); s.on('close', () => ok('')); }));
}

module.exports = { make, fix, show };

async function main([cmd, ...argv]) {
  if (cmd === 'test') return selftest();
  if (cmd === 'options') return options();
  const { pos } = parseFlags(argv);
  if (!pos[0]) return 'Uso: site.js make|fix|show|serve <guion.json> … | options';
  if (!fs.existsSync(pos[0])) throw new Error(`No existe: ${pos[0]}`);
  if (cmd === 'show') return show(pos[0]);
  if (cmd === 'serve') return serve(pos[0]);
  const opts = { onStep: (s) => console.error(s) };
  if (cmd === 'make') return make(pos[0], opts);
  if (cmd === 'fix') { if (pos.length < 2) throw new Error('Falta la corrección, por ejemplo "hero.title=Nuevo".'); return fix(pos[0], pos.slice(1), opts); }
  throw new Error(`No existe la acción "${cmd}".`);
}
if (require.main === module) main(process.argv.slice(2)).then((r) => console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1))).catch((e) => { console.error(e.message); process.exit(1); });
