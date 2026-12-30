/**
 * Corvy — Guion de un video promocional: valores por defecto, revisión y correcciones ("2.text=Nuevo").
 * El guion es un JSON corto; todo lo que no se escribe tiene un valor razonable.
 * Autotest: node src/promo/script.js
 */
const fs = require('fs');
const path = require('path');

const OBJECTS = ['phone', 'laptop', 'card', 'box', 'bag', 'bottle', 'cup', 'coin', 'car', 'house', 'pin', 'heart', 'star', 'check', 'calendar', 'key', 'chart', 'gift', 'rocket', 'logo'];
const WITH_IMAGE = ['phone', 'laptop', 'card', 'box', 'bag', 'bottle', 'cup', 'logo'];
const MOTIONS = ['turn', 'spin', 'drop', 'rise', 'slide', 'zoom', 'fly'];
const FORMATS = { vertical: [1080, 1920], square: [1080, 1080], wide: [1920, 1080] };
const MUSIC = ['upbeat', 'calm', 'epic', 'tech', 'none'];
const VOICES = { female: 'es-CL-CatalinaNeural', male: 'es-CL-LorenzoNeural' };
const STYLES = {
  night: { bg: '#0b1020', glow: '#23356b', accent: '#38bdf8', second: '#f59e0b', text: '#ffffff' },
  light: { bg: '#dfe6f1', glow: '#ffffff', accent: '#2563eb', second: '#f97316', text: '#0f172a' },
  warm: { bg: '#5a1f12', glow: '#d9622b', accent: '#ffc247', second: '#fff1dc', text: '#ffffff' },
  fresh: { bg: '#04382f', glow: '#12866b', accent: '#a3e635', second: '#fde047', text: '#ffffff' },
  neon: { bg: '#12051f', glow: '#5b1496', accent: '#ff3d9a', second: '#22e6ff', text: '#ffffff' },
  elegant: { bg: '#0d0d0f', glow: '#3a3630', accent: '#d8b36a', second: '#f4efe6', text: '#ffffff' }
};
const MODEL_RE = /\.(?:glb|gltf|blend|fbx|obj|stl)$/i;
const IMAGE_RE = /\.(?:png|jpe?g|webp|bmp)$/i;
const CLIP_RE = /\.(?:mp4|mov|m4v|webm|mkv|avi|png|jpe?g|webp|bmp)$/i;
const HEX_RE = /^#[0-9a-f]{6}$/i;

const oneOf = (value, list, what) => { if (!list.includes(value)) throw new Error(`${what}: no existe "${value}". Hay: ${list.join(', ')}.`); return value; };

/** Guion completo y revisado. dir: carpeta del proyecto, para las rutas relativas. */
function normalize(raw, dir = '.') {
  const file = (f, re, what) => {
    const full = path.resolve(dir, f);
    if (!re.test(full)) throw new Error(`${what}: formato no compatible (${path.extname(full) || 'sin extensión'}).`);
    if (!fs.existsSync(full)) throw new Error(`${what}: no existe ${full}`);
    return full;
  };
  if (!Array.isArray(raw.scenes) || !raw.scenes.length) throw new Error('El guion necesita "scenes" con al menos una escena.');
  if (raw.scenes.length > 12) throw new Error('Máximo 12 escenas: un promocional largo no se ve completo.');
  // La ficha de marca pone todos los colores; del estilo queda solo si es claro u oscuro.
  const brand = raw.brand ? require('../brand/brand').load(raw.brand) : null;
  if (brand?.primary && (typeof raw.style !== 'object' || !raw.style)) {
    const base = raw.style || 'night';
    if (!STYLES[base]) oneOf(base, Object.keys(STYLES), 'style');
    // Fondo y detalles salen del mismo color: el de un estilo ajeno (naranja, morado) chocaría con la marca.
    const { mix, readable } = require('../lib/color');
    const p = brand.primary;
    const set = base === 'light' ? { bg: mix(p, '#ffffff', 0.86), glow: '#ffffff' } : { bg: mix(p, '#050608', 0.82), glow: mix(p, '#0b0d12', 0.42) };
    const accent = base === 'light' ? readable(p, set.bg, 4) : readable(brand.secondary || mix(p, '#ffffff', 0.6), set.glow, 4);
    raw = { ...raw, style: { base, ...set, accent, second: base === 'light' ? brand.secondary || mix(p, '#000000', 0.45) : '#fff3dc' } };
  }
  const style = typeof raw.style === 'object' && raw.style ? { ...STYLES[raw.style.base] || STYLES.night, ...raw.style } : STYLES[oneOf(raw.style || 'night', Object.keys(STYLES), 'style')];
  const colors = Object.fromEntries(['bg', 'glow', 'accent', 'second', 'text'].map((k) => { if (!HEX_RE.test(style[k])) throw new Error(`style.${k} debe ser un color como #2563eb.`); return [k, style[k]]; }));
  const warnings = [];
  const scenes = raw.scenes.map((s, i) => {
    const at = `Escena ${i + 1}`;
    const text = String(s.text || '').trim();
    const clip = String(s.clip || '').trim();
    const speech = s.speech === true;
    const say = String(s.say || '').trim();
    if (speech && (!clip || /^(?:search|create|flow):/i.test(clip) || !/\.(?:mp4|mov|m4v|webm|mkv|avi)$/i.test(clip))) throw new Error(`${at}: "speech" es para un video propio donde alguien habla.`);
    if (speech && say) throw new Error(`${at}: usa "speech" (la voz del video) o "say" (la voz de Corvy), no ambas.`);
    if (!text && !say && !speech) throw new Error(`${at}: falta "text" (lo que se lee) o "say" (lo que se escucha).`);
    if (text.replace(/\*/g, '').length > 48) warnings.push(`${at}: el texto es largo (${text.length} letras); hasta 40 se lee mejor.`);
    if (say.length > 260) warnings.push(`${at}: la voz es larga; mejor dividirla en dos escenas.`);
    let object = String(s.object || (clip ? '' : 'star')).trim();
    if (!object) object = '';
    else if (MODEL_RE.test(object)) object = file(object, MODEL_RE, `${at}, object`);
    else if (!/^text:\s*\S/.test(object)) {
      if (!OBJECTS.includes(object)) throw new Error(`${at}: no existe el objeto "${object}". Hay: ${OBJECTS.join(', ')}, "text:-30%" o un modelo propio (.glb, .blend, .stl).`);
    }
    if (object === 'logo' && !s.image && brand?.logo) s = { ...s, image: brand.logo };
    if (object === 'logo' && !s.image) throw new Error(`${at}: el objeto "logo" necesita "image".`);
    if (s.image && !WITH_IMAGE.includes(object)) warnings.push(`${at}: "${object}" no muestra imágenes; sirven ${WITH_IMAGE.join(', ')}.`);
    if (s.color && !HEX_RE.test(s.color)) throw new Error(`${at}: color debe ser como #2563eb.`);
    const seconds = s.seconds === undefined ? 0 : Number(s.seconds);
    if (!(seconds >= 0 && seconds <= (speech ? 60 : 15))) throw new Error(`${at}: seconds va de 1 a ${speech ? 60 : 15}.`);
    const from = Number(s.from || 0);
    const pick = Number(s.pick || 1);
    if (!(from >= 0)) throw new Error(`${at}: from son los segundos donde parte el video.`);
    if (!Number.isInteger(pick) || pick < 1 || pick > 20) throw new Error(`${at}: pick va de 1 a 20.`);
    const query = /^search:\s*(.+)$/i.exec(clip)?.[1];
    const create = /^create:\s*\S/i.test(clip);
    const flow = /^flow:\s*\S/i.test(clip);
    return {
      text, say, object, motion: oneOf(s.motion || MOTIONS[[2, 0, 5, 1][i % 4]], MOTIONS, `${at}, motion`),
      ...(s.image && WITH_IMAGE.includes(object) ? { image: file(s.image, IMAGE_RE, `${at}, image`) } : {}),
      ...(s.color ? { color: s.color } : {}), confetti: Boolean(s.confetti), seconds,
      ...(flow ? { flow: clip, pick } : create ? { create: clip, pick } : query ? { search: query, pick } : clip ? { clip: file(clip, CLIP_RE, `${at}, clip`) } : {}),
      ...(clip ? { from: query || create || flow ? 0 : from, speech, focus: oneOf(s.focus || 'center', ['left', 'center', 'right'], `${at}, focus`) } : {})
    };
  });
  const music = raw.music || 'upbeat';
  return {
    title: String(raw.title || brand?.name || 'promo'), format: oneOf(raw.format || 'vertical', Object.keys(FORMATS), 'format'), colors, scenes, warnings,
    music: /[\\/.]/.test(music) ? file(music, /\.(?:mp3|wav|m4a|ogg|flac)$/i, 'music') : oneOf(music, MUSIC, 'music'),
    voice: raw.voice === 'none' ? '' : VOICES[raw.voice || 'female'] || (/^[a-z]{2}-[A-Z]{2}-\w+$/.test(raw.voice) ? raw.voice : oneOf(raw.voice, [...Object.keys(VOICES), 'none'], 'voice')),
    captions: raw.captions !== false
  };
}

/** "true", "3" y listas se guardan con su tipo; lo demás es texto tal cual. */
const valueOf = (s) => (/^(?:true|false|-?\d+(?:\.\d+)?|\[.*\]|\{.*\})$/s.test(s.trim()) ? JSON.parse(s) : s);

/**
 * Aplica correcciones al guion sin reescribirlo: "2.text=Hola", "music=calm", "style.accent=#ff0000", "3.delete",
 * "2.image=" (borra el campo), "order=1,3,2" y 'add={"text":…}' (al final) o 'add2={…}' (en esa posición).
 * Los números de escena son siempre los del guion antes de esta corrección.
 */
function applyChanges(script, changes) {
  const s = structuredClone(script);
  const original = s.scenes.map((x) => x);
  const scene = (n) => { const x = original[Number(n) - 1]; if (!x) throw new Error(`No existe la escena ${n}: hay ${original.length}.`); return x; };
  for (const change of changes) {
    const del = /^(\d+)\.delete$/.exec(change);
    if (del) { const x = scene(del[1]); s.scenes = s.scenes.filter((y) => y !== x); continue; }
    const m = /^([\w.]+)=([\s\S]*)$/.exec(change);
    if (!m) throw new Error(`No entiendo "${change}". Ejemplos: 2.text=Hola · music=calm · 3.delete · order=1,3,2`);
    const [, key, value] = m;
    const add = /^add(\d*)$/.exec(key);
    if (add) { s.scenes.splice(add[1] ? Number(add[1]) - 1 : s.scenes.length, 0, JSON.parse(value)); continue; }
    if (key === 'order') {
      const list = value.split(',').map((n) => scene(n.trim()));
      if (new Set(list).size !== s.scenes.length || list.some((x) => !s.scenes.includes(x))) throw new Error('order debe nombrar todas las escenas una vez.');
      s.scenes = list;
      continue;
    }
    const parts = key.split('.');
    let target = s;
    if (/^\d+$/.test(parts[0])) target = scene(parts.shift());
    if (parts[0] === 'style' && parts[1]) {
      if (!STYLES.night[parts[1]]) throw new Error(`style no tiene "${parts[1]}". Hay: ${Object.keys(STYLES.night).join(', ')}.`);
      if (typeof target.style !== 'object' || !target.style) target.style = { base: target.style || 'night' };
      target = target.style;
      parts.shift();
    }
    const allowed = target === s ? ['title', 'brand', 'format', 'style', 'voice', 'music', 'captions'] : target === s.style ? Object.keys(STYLES.night) : ['text', 'say', 'object', 'motion', 'image', 'color', 'confetti', 'seconds', 'clip', 'from', 'focus', 'pick', 'speech'];
    if (parts.length !== 1 || !allowed.includes(parts[0])) throw new Error(`No existe el campo "${key}". Hay: ${allowed.join(', ')}.`);
    // Pedir un objeto quita el video de la escena, y un video nuevo parte de cero.
    if (parts[0] === 'object' && target !== s) delete target.clip;
    if (['object', 'clip'].includes(parts[0]) && target !== s) for (const k of ['from', 'focus', 'pick', 'speech']) delete target[k];
    if (value === '') delete target[parts[0]];
    else target[parts[0]] = ['text', 'say', 'title'].includes(parts[0]) ? value : valueOf(value);
  }
  return s;
}

module.exports = { normalize, applyChanges, OBJECTS, MOTIONS, FORMATS, STYLES, MUSIC };

if (require.main === module) {
  const assert = require('assert');
  const base = { style: 'warm', scenes: [{ text: 'Uno', object: 'cup' }, { say: 'dos' }, { text: 'Tres', object: 'text: -30%' }] };
  const n = normalize(base);
  assert.deepStrictEqual([n.format, n.music, n.scenes[1].object, n.scenes[0].motion, n.voice], ['vertical', 'upbeat', 'star', 'drop', 'es-CL-CatalinaNeural']);
  assert.throws(() => normalize({ scenes: [{ text: 'x', object: 'avion' }] }), /no existe el objeto "avion"/);
  assert.throws(() => normalize({ scenes: [{ text: 'x', object: 'phone', image: 'nada.png' }] }), /no existe/);
  assert.throws(() => normalize({ scenes: [{ object: 'cup' }] }), /falta "text"/);
  const c = applyChanges(base, ['1.text=Hola = 2', '3.delete', '2.confetti=true', 'style.accent=#ff0000', 'add={"text":"Fin"}']);
  assert.deepStrictEqual([c.scenes.map((s) => s.text), c.scenes[1].confetti, normalize(c).colors.accent, normalize(c).colors.bg], [['Hola = 2', undefined, 'Fin'], true, '#ff0000', STYLES.warm.bg]);
  assert.strictEqual(base.scenes[0].text, 'Uno', 'el guion original no cambia');
  assert.deepStrictEqual(applyChanges(base, ['order=3,1,2']).scenes.map((s) => s.text || s.say), ['Tres', 'Uno', 'dos']);
  assert.strictEqual(applyChanges(base, ['1.text=2027']).scenes[0].text, '2027');
  assert.throws(() => applyChanges(base, ['1.texto=x']), /No existe el campo/);
  assert.throws(() => applyChanges(base, ['9.text=x']), /No existe la escena 9/);
  assert.throws(() => applyChanges(base, ['order=1,2']), /todas las escenas/);
  const people = normalize({ scenes: [{ text: 'a', clip: 'search: woman smiling' }, { text: 'b', clip: __filename.replace(/js$/, 'mp4'), object: 'cup' }].slice(0, 1) }).scenes[0];
  assert.deepStrictEqual([people.search, people.pick, people.object, people.focus], ['woman smiling', 1, '', 'center']);
  assert.match(normalize({ scenes: [{ text: 'a', clip: 'create: mujer doblando ropa' }] }).scenes[0].create, /mujer/);
  assert.throws(() => normalize({ brand: 'no-existe-xyz', scenes: [{ text: 'a' }] }), /No hay ficha/);
  assert.match(normalize({ scenes: [{ text: 'a', clip: 'flow: agua sobre café' }] }).scenes[0].flow, /agua/);
  assert.throws(() => normalize({ scenes: [{ clip: 'search: x', speech: true }] }), /video propio/);
  assert.throws(() => normalize({ scenes: [{ text: 'x', clip: 'nada.mp4' }] }), /no existe/);
  assert.deepStrictEqual(applyChanges({ scenes: [{ text: 'a', clip: 'search: x', pick: 3 }] }, ['1.object=car']).scenes[0], { text: 'a', object: 'car' });
  assert.deepStrictEqual(applyChanges({ scenes: [{ text: 'a', clip: 'search: x', pick: 3 }] }, ['1.clip=search: y']).scenes[0], { text: 'a', clip: 'search: y' });
  for (const o of OBJECTS) assert.ok(new RegExp(`\\b${o === 'box' ? 'package' : o}\\b`).test(fs.readFileSync(path.join(__dirname, 'objects.py'), 'utf8')), `falta dibujar ${o}`);
  console.log('OK script.js');
}
