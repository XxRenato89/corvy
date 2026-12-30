/**
 * Corvy — Guion de una web: qué secciones hay, qué lleva cada una, revisión y correcciones cortas ("hero.title=Nuevo").
 * Autotest: node src/site/spec.js
 */
const brands = require('../brand/brand');

const { LOOKS: DIRECTIONS, THEMES } = require('./looks');

const LOOKS = Object.keys(DIRECTIONS);
const COMMON = ['type', 'id', 'title', 'text', 'menu', 'color'];
const ITEM = ['title', 'text', 'price', 'photo', 'pick'];
// Con cualquiera de estos el elemento abre su ficha: detail (texto largo), facts { Origen: 'Huila' }, options ['250 g=$7.900'], photos.
const SHEET = ['tag', 'detail', 'facts', 'options', 'photos'];
/** fields: propios de la sección · items: campos de cada elemento · need: lo que no puede faltar */
const SECTIONS = {
  hero: { fields: ['button', 'link', 'photo', 'pick', 'focus', 'word', 'chapters', 'slides'], need: ['title'] },
  services: { fields: ['items', 'style'], items: [...ITEM, ...SHEET], need: ['items'] },
  catalog: { fields: ['items', 'list', 'button'], items: [...ITEM, ...SHEET, 'category'], need: [] },
  slider: { fields: ['items', 'button'], items: [...ITEM, ...SHEET], need: ['items'] },
  finder: { fields: ['items'], items: ['q', 'options'], need: ['items'] },
  booking: { fields: ['items', 'hours', 'button'], items: ['title', 'text', 'price', 'minutes'], need: ['items'] },
  zones: { fields: ['items'], items: ['title', 'price', 'text'], need: ['items'] },
  tabs: { fields: ['items'], items: ['title', 'text', 'photo', 'pick', 'facts', 'list'], need: ['items'] },
  spots: { fields: ['photo', 'pick', 'items'], items: ['title', 'text', 'x', 'y'], need: ['photo', 'items'] },
  prices: { fields: ['items', 'button'], items: ['title', 'text', 'price', 'features', 'featured'], need: ['items'] },
  order: { fields: ['items', 'list', 'button'], items: ['title', 'text', 'price', 'category'], need: [] },
  compare: { fields: ['before', 'after'], need: ['before', 'after'] },
  strip: { fields: ['words'], need: ['words'] },
  steps: { fields: ['items'], items: ['title', 'text'], need: ['items'] },
  about: { fields: ['photo', 'pick', 'button', 'link'], need: ['text'] },
  gallery: { fields: ['photos'], need: ['photos'] },
  video: { fields: ['video'], need: ['video'] },
  faq: { fields: ['items'], items: ['q', 'a'], need: ['items'] },
  reviews: { fields: ['items'], items: ['text', 'name', 'source'], need: ['items'] },
  cta: { fields: ['button', 'link'], need: ['title'] },
  contact: { fields: ['map', 'button'], need: [] }
};
const TOP = ['brand', 'look', 'title', 'description', 'lang', 'message', 'demo', 'sections'];
const TITLES = { services: 'Servicios', catalog: 'Catálogo', prices: 'Precios', slider: 'Destacados', finder: '¿Cuál te conviene?', booking: 'Reserva tu hora', zones: 'Despacho', tabs: 'Guía', spots: 'De cerca', order: 'Arma tu pedido', compare: 'Antes y después', strip: '', steps: 'Cómo funciona', about: 'Nosotros', gallery: 'Galería', video: 'Video', faq: 'Preguntas frecuentes', reviews: 'Opiniones', contact: 'Contacto' };

const only = (o, allowed, where) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new Error(`${where} no tiene "${k}". Campos: ${allowed.join(', ')}.`); };

function normalize(raw) {
  only(raw, TOP, 'La web');
  if (!raw.brand) throw new Error('Falta "brand": el nombre de una ficha de marca o { "name": "…", "primary": "#…", "whatsapp": "…" }.');
  const brand = typeof raw.brand === 'string' ? brands.load(raw.brand) : brands.clean(raw.brand);
  if (!brand.name) throw new Error('La marca necesita "name".');
  const look = raw.look || 'showcase';
  if (!LOOKS.includes(look)) throw new Error(`look: no existe "${look}". Hay: ${LOOKS.join(', ')}.`);
  if (!Array.isArray(raw.sections) || !raw.sections.length) throw new Error('Falta "sections".');
  const warnings = [];
  const ids = new Set();
  const sections = raw.sections.map((s, i) => {
    const at = `Sección ${i + 1} (${s.type || 'sin tipo'})`;
    const def = SECTIONS[s.type];
    if (!def) throw new Error(`${at}: no existe ese tipo. Hay: ${Object.keys(SECTIONS).join(', ')}.`);
    only(s, [...COMMON, ...def.fields], at);
    for (const k of def.need) if (!s[k] || (Array.isArray(s[k]) && !s[k].length)) throw new Error(`${at}: falta "${k}".`);
    if (['catalog', 'order'].includes(s.type) && !s.items && !s.list) throw new Error(`${at}: falta "items" o "list" (un csv o xlsx).`);
    if (s.color && !THEMES.includes(s.color)) throw new Error(`${at}: color puede ser ${THEMES.join(', ')}.`);
    if (s.style && !['stack', 'rail', 'list'].includes(s.style)) throw new Error(`${at}: style puede ser stack, rail o list.`);
    if (s.focus && !['left', 'center', 'right'].includes(s.focus)) throw new Error(`${at}: focus puede ser left, center o right.`);
    if (s.chapters) { if (!Array.isArray(s.chapters) || s.chapters.length > 3) throw new Error(`${at}: chapters lleva hasta 3 momentos { title, text }.`); s.chapters.forEach((x) => { only(x, ['title', 'text'], `${at}, chapters`); if (!x.title) throw new Error(`${at}, chapters: falta "title".`); }); }
    if (s.items) {
      if (!Array.isArray(s.items)) throw new Error(`${at}: items debe ser una lista.`);
      s.items.forEach((x, k) => {
        only(x, def.items, `${at}, elemento ${k + 1}`);
        if (x.facts && (typeof x.facts !== 'object' || Array.isArray(x.facts))) throw new Error(`${at}, elemento ${k + 1}: facts va así: { "Origen": "Huila" }.`);
        if (s.type === 'finder') {
          if (!x.q || !Array.isArray(x.options) || x.options.length < 2) throw new Error(`${at}, pregunta ${k + 1}: lleva "q" y al menos 2 "options" { text, to: ["Producto"] }.`);
          x.options.forEach((o) => { only(o, ['text', 'to'], `${at}, pregunta ${k + 1}`); if (!o.text || !Array.isArray(o.to) || !o.to.length) throw new Error(`${at}, pregunta ${k + 1}: cada opción lleva "text" y "to" con nombres de productos.`); });
          return;
        }
        if (x.options && (!Array.isArray(x.options) || x.options.some((o) => !/^[^=]+=\s*\$?\s*\d[\d.]*\s*$/.test(o)))) throw new Error(`${at}, elemento ${k + 1}: options va así: ["250 g=$7.900", "1 kg=$26.000"].`);
        if (s.type === 'spots' && ![x.x, x.y].every((v) => Number(v) >= 0 && Number(v) <= 100)) throw new Error(`${at}, elemento ${k + 1}: x e y son el lugar del punto en la foto, de 0 a 100.`);
        if (s.type === 'faq' ? !x.q || !x.a : s.type === 'reviews' ? !x.text || !x.name : !x.title) throw new Error(`${at}, elemento ${k + 1}: falta ${s.type === 'faq' ? '"q" o "a"' : s.type === 'reviews' ? '"text" o "name"' : '"title"'}.`);
      });
      if (s.type === 'reviews' && !raw.demo) warnings.push('Las opiniones deben ser de clientes reales que aceptaron aparecer: confírmalo con el usuario.');
    }
    const base = brands.slugOf(s.id || String(s.title || TITLES[s.type] || s.type).replace(/\*/g, '')) || s.type;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
    return { ...s, ...(s.items ? { items: s.items.map((x) => ({ ...x })) } : {}), title: s.title ?? TITLES[s.type] ?? '', id };
  });
  // Los productos se reconocen por su nombre: el mismo en dos secciones es uno solo.
  const products = new Map();
  const rich = (x) => SHEET.some((k) => k !== 'tag' && x[k]);
  for (const s of sections) if (['slider', 'catalog', 'services', 'order'].includes(s.type)) for (const x of s.items || []) { x.id = brands.slugOf(x.title.replace(/\*/g, '')) || 'x'; const old = products.get(x.id); if (!old || (rich(x) && !rich(old)) || (!old.photo && x.photo && !rich(old))) products.set(x.id, x); }
  const find = (name, at) => { const x = products.get(brands.slugOf(String(name))); if (!x) throw new Error(`${at}: no existe el producto "${name}". Hay: ${[...products.values()].map((y) => y.title).join(', ') || 'ninguno; van en slider, catalog o services'}.`); return x; };
  for (const [i, s] of sections.entries()) {
    const at = `Sección ${i + 1} (${s.type})`;
    if (s.slides) {
      if (s.chapters) throw new Error(`${at}: usa "slides" o "chapters", no los dos.`);
      if (!Array.isArray(s.slides) || s.slides.length < 2 || s.slides.length > 6) throw new Error(`${at}: slides lleva de 2 a 6 productos.`);
      s.slides = s.slides.map((x) => { const o = typeof x === 'string' ? { product: x } : x; only(o, ['product', 'word', 'color'], `${at}, slides`); if (o.color && !THEMES.includes(o.color)) throw new Error(`${at}: color puede ser ${THEMES.join(', ')}.`); const item = find(o.product, at); if (!item.photo) throw new Error(`${at}: "${item.title}" necesita "photo" para estar en la portada.`); return { ...o, item }; });
    }
    if (s.type === 'finder') for (const q of s.items) q.options = q.options.map((o) => ({ ...o, ids: o.to.map((n) => find(n, at).id) }));
    if (s.type === 'booking') { if (!s.hours && !brand.hours) throw new Error(`${at}: falta el horario: en la ficha de marca o en "hours", como "Sábado 11:00 a 14:00".`); if (!brand.whatsapp) throw new Error(`${at}: la reserva sale por WhatsApp y la marca no lo tiene.`); }
  }
  // En una demostración, un número inventado puede ser el de una persona de verdad.
  if (raw.demo) for (const k of ['whatsapp', 'phone']) if (brand[k] && !/0{6}/.test(String(brand[k]).replace(/\D/g, ''))) warnings.push(`Es una demostración y "${k}" es ${brand[k]}: si no es del usuario, puede ser de alguien real. Usa +56 9 0000 0000.`);
  if (sections[0].type !== 'hero') warnings.push('La primera sección debería ser "hero": es lo primero que se ve.');
  if (sections[0].title.replace(/\*/g, '').length > 42) warnings.push('El título de portada es largo; hasta 32 letras impacta más.');
  if (!brand.whatsapp && !brand.phone && !brand.email) warnings.push('La marca no tiene WhatsApp, teléfono ni correo: los botones no llevan a ninguna parte. Pídelos.');
  return { brand, look, sections, products, demo: !!raw.demo, warnings, lang: raw.lang || 'es-CL', message: raw.message || `Hola, los encontré en su web y quiero más información.`, title: raw.title || [brand.name, brand.tagline].filter(Boolean).join(' · '), description: raw.description || brand.about || String(sections[0].text || '').replace(/\*/g, '') };
}

const typed = (s) => (/^(?:true|false|\[.*\]|\{.*\})$/s.test(s.trim()) ? JSON.parse(s) : s);

/**
 * "hero.title=…" · "2.text=…" · "services.items.3.price=$9.990" · "faq.items.2.delete" · "faq.items.add={…}" · "gallery.photos.1=foto.jpg"
 * "4.delete" · "add={…}" · "add3={…}" · "order=1,3,2" · "look=bold" · "campo=" lo borra.
 * Una sección se nombra por su número o por su tipo; los números son los de antes de esta corrección.
 */
function applyChanges(spec, changes) {
  const s = structuredClone(spec);
  const before = s.sections.slice();
  const lists = new Map(); // copia de cada lista, para que borrar uno no corra los números de los demás
  const section = (key) => {
    const x = /^\d+$/.test(key) ? before[key - 1] : before.find((y) => y.type === key || y.id === key);
    if (!x) throw new Error(`No existe la sección "${key}". Hay: ${before.map((y, i) => `${i + 1} ${y.type}`).join(', ')}.`);
    return x;
  };
  for (const change of changes) {
    const m = /^([\w.-]+?)(?:\.(delete)|=([\s\S]*))$/.exec(change);
    if (!m) throw new Error(`No entiendo "${change}". Ejemplos: hero.title=Hola · services.items.2.price=$5.000 · 4.delete`);
    const [, key, del, value] = m;
    const add = /^add(\d*)$/.exec(key);
    if (add && !del) { s.sections.splice(add[1] ? add[1] - 1 : s.sections.length, 0, JSON.parse(value)); continue; }
    if (key === 'order') {
      const next = value.split(',').map((k) => section(k.trim()));
      if (new Set(next).size !== s.sections.length || next.some((x) => !s.sections.includes(x))) throw new Error('order debe nombrar todas las secciones una vez.');
      s.sections = next;
      continue;
    }
    const parts = key.split('.');
    if (parts.length === 1 && !del) {
      if (!TOP.includes(key) || key === 'sections') throw new Error(`La web no tiene "${key}". Campos: ${TOP.filter((k) => k !== 'sections').join(', ')}. Para una sección: hero.title=…`);
      if (value === '') delete s[key]; else s[key] = typed(value);
      continue;
    }
    if (parts[0] === 'brand') {
      if (typeof s.brand === 'string') throw new Error(`Los datos de "${s.brand}" están en su ficha: brand.js set "${s.brand}" "${parts[1]}=${value ?? ''}" y luego site.js make.`);
      if (!value) delete s.brand[parts[1]]; else s.brand[parts[1]] = value;
      continue;
    }
    const sec = section(parts.shift());
    if (!parts.length) { s.sections = s.sections.filter((x) => x !== sec); continue; }
    const last = parts.pop();
    let at = sec;
    for (const p of parts) {
      if (Array.isArray(at)) { if (!lists.has(at)) lists.set(at, at.slice()); at = lists.get(at)[p - 1]; } else at = at[p];
      if (at === undefined || at === null) throw new Error(`No existe "${key}".`);
    }
    if (Array.isArray(at)) {
      if (!lists.has(at)) lists.set(at, at.slice());
      if (last === 'add') { at.push(typed(value)); continue; }
      const old = lists.get(at)[last - 1];
      if (old === undefined) throw new Error(`No existe "${key}": hay ${at.length}.`);
      if (del || value === '') at.splice(at.indexOf(old), 1); else at[at.indexOf(old)] = typed(value);
    } else if (del || value === '') delete at[last];
    else at[last] = typed(value);
  }
  return s;
}

module.exports = { normalize, applyChanges, SECTIONS, LOOKS };

if (require.main === module) {
  const assert = require('assert');
  const base = { brand: { name: 'Pan Ñ', whatsapp: '56912345678' }, sections: [{ type: 'hero', title: 'Hola' }, { type: 'services', items: [{ title: 'a' }, { title: 'b' }, { title: 'c' }] }, { type: 'contact' }] };
  const n = normalize(base);
  assert.deepStrictEqual(n.sections.map((s) => s.id), ['hola', 'servicios', 'contacto']);
  assert.strictEqual(n.warnings.length, 0);
  assert.throws(() => normalize({ ...base, sections: [{ type: 'hero', titulo: 'x' }] }), /no tiene "titulo"/);
  assert.throws(() => normalize({ ...base, sections: [{ type: 'faq', items: [{ q: 'x' }] }] }), /falta "q" o "a"/);
  const c = applyChanges(base, ['hero.title=$5 = oferta', 'services.items.1.delete', 'services.items.3.price=$9.990', 'services.items.add={"title":"d"}', 'look=poster', 'contact.delete', 'brand.phone=+56 2 1234 5678']);
  assert.deepStrictEqual([c.sections.length, c.sections[0].title, c.look, c.brand.phone], [2, '$5 = oferta', 'poster', '+56 2 1234 5678']);
  assert.deepStrictEqual(c.sections[1].items, [{ title: 'b' }, { title: 'c', price: '$9.990' }, { title: 'd' }]);
  assert.strictEqual(base.sections[0].title, 'Hola');
  assert.deepStrictEqual(applyChanges(base, ['order=1,contact,services']).sections.map((s) => s.type), ['hero', 'contact', 'services']);
  assert.throws(() => applyChanges(base, ['precios.title=x']), /No existe la sección/);
  assert.throws(() => applyChanges({ ...base, brand: 'panaderia' }, ['brand.phone=1']), /están en su ficha/);
  const shop = { ...base, sections: [{ type: 'hero', title: 'x', slides: ['Pan Ñ', 'Té'] }, { type: 'slider', items: [{ title: 'Pan Ñ', photo: 'a.jpg', options: ['1 kg=$2.000'] }, { title: 'Té', photo: 'b.jpg' }] }, { type: 'finder', items: [{ q: '¿?', options: [{ text: 'a', to: ['Té'] }, { text: 'b', to: ['pan ñ'] }] }] }] };
  const m = normalize(shop);
  assert.strictEqual(m.sections[0].slides[0].item, m.sections[1].items[0]);
  assert.deepStrictEqual(m.sections[2].items[0].options[1].ids, ['pan-n']);
  assert.throws(() => normalize({ ...shop, sections: [{ type: 'hero', title: 'x', slides: ['Pan', 'Té'] }, shop.sections[1]] }), /no existe el producto "Pan"/);
  assert.throws(() => normalize({ ...base, sections: [{ type: 'slider', items: [{ title: 'a', options: ['grande'] }] }] }), /options va así/);
  assert.throws(() => normalize({ ...base, sections: [{ type: 'booking', items: [{ title: 'a' }] }] }), /falta el horario/);
  console.log('OK spec.js');
}
