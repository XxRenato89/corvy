/**
 * Corvy — Guion corto de una caricatura → plan con cada segundo resuelto. Aquí se revisa todo y se completan tiempos,
 * colores, ánimos y globos, para que quien escribe el guion ponga solo lo que cambia.
 * Autotest: node src/toon/spec.js
 */
const FPS = 30;
const SKIES = ['day', 'sunset', 'lilac', 'pink', 'red', 'aqua', 'gold', 'night'];
const SHOTS = ['car', 'street', 'phone', 'card'];
const STYLES = ['short', 'long', 'curly', 'bun', 'bald', 'cap'];
const MOODS = ['happy', 'joy', 'proud', 'talk', 'calm', 'bored', 'complain', 'annoyed', 'angry', 'sad', 'scared', 'nervous', 'surprised', 'dizzy', 'asleep', 'yawn', 'wink', 'cool', 'chew'];
const ARMS = ['rest', 'wave', 'talk', 'point', 'up', 'up-left', 'dance', 'hips', 'headphones', 'phone', 'eat', 'carry', 'think', 'shrug', 'show'];
const PROPS = ['phone', 'food', 'coffee', 'suitcase', 'box', 'keys', 'float', 'money', 'bag'];
const EFFECTS = ['zzz', 'notes', 'disco', 'crumbs', 'smoke', 'hearts', 'sparkles', 'sweat', 'rain', 'shake'];
const TUNES = ['swing', 'lullaby', 'party', 'tense', 'happy', 'none'];
const VOICES = { female: 'female', male: 'male', none: '' };

/** Personajes listos: se usan por su nombre o como base ("like"). */
const PEOPLE = {
  driver: { style: 'short', skin: '#c9813f', hair: '#1a0c16', shirt: '#ffc20e' },
  sleepy: { style: 'long', skin: '#f2c49a', hair: '#6b2f1a', shirt: '#8a5be0', mood: 'asleep' },
  dj: { style: 'curly', skin: '#7d4a28', hair: '#2a1226', shirt: '#ff4f9e', glasses: 'sun', headphones: '#ffe14a', mood: 'cool' },
  grandpa: { style: 'bald', skin: '#f7dcc0', hair: '#ffffff', shirt: '#33a86a', mood: 'scared' },
  expert: { style: 'bun', skin: '#f5cfa8', hair: '#c9561e', shirt: '#3f7fe8', glasses: '#e8405a', mood: 'talk' },
  eater: { style: 'cap', skin: '#c9813f', hair: '#1a0c16', cap: '#19a895', shirt: '#ff6a3a', mood: 'chew', prop: 'food' },
  gold: { style: 'long', skin: '#d99a68', hair: '#2b1410', shirt: '#2fbf9b', mood: 'happy' },
  friend: { style: 'cap', skin: '#f2c49a', hair: '#6b2f1a', cap: '#3f7fe8', shirt: '#f0476a' },
  boss: { style: 'short', skin: '#f2c49a', hair: '#5a3a28', shirt: '#3b4a6b', glasses: '#2a1838' },
  client: { style: 'long', skin: '#f5cfa8', hair: '#f0b23a', shirt: '#ff8f5a' }
};
const LOOK_FIELDS = ['style', 'skin', 'hair', 'shirt', 'pants', 'cap', 'glasses', 'headphones', 'beard', 'mood', 'prop'];
const HEX = /^#[0-9a-f]{6}$/i;

const fail = (m) => { throw new Error(m); };
const pickFrom = (list, v, what, where) => (list.includes(v) ? v : fail(`${where}: no existe ${what} "${v}". Hay: ${list.join(', ')}.`));
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Parte un texto en líneas parecidas; "/" fuerza el corte. */
const wrap = (text, max) => {
  const s = oneLine(text);
  if (s.includes(' / ')) return s.split(' / ').map((x) => x.trim()).filter(Boolean);
  const words = s.split(' ');
  const count = Math.ceil(s.length / max);
  const target = s.length / count;
  const lines = [''];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && lines.length < count && last.length + w.length / 2 > target) lines.push(w); else lines[lines.length - 1] = last ? `${last} ${w}` : w;
  }
  return lines;
};
/** Sílabas del «habla» de caricatura, en segundos de la escena. El sonido y la boca usan esta misma lista. */
const syllables = (at, until, text, n) => {
  const end = Math.min(at + 0.05 + Math.min(0.25 + 0.045 * text.length, 1.6), until - 0.05);
  const list = [];
  for (let u = at + 0.05, k = 0; u < end - 0.08; k++) { const x = Math.sin((k + 1) * 12.9898 + n * 78.233) * 43758.5453; const long = 0.09 + 0.05 * (x - Math.floor(x)); list.push([Number(u.toFixed(3)), Number(long.toFixed(3))]); u += long + (k % 5 === 4 ? 0.09 : 0.015); }
  return list;
};
const readTime = (text) => 0.75 + 0.062 * oneLine(text).length;

const cleanCast = (raw = {}) => {
  const cast = {};
  for (const [k, v] of Object.entries(PEOPLE)) cast[k] = { ...v };
  for (const [name, v] of Object.entries(raw)) {
    const { like, ...own } = v;
    if (like && !PEOPLE[like]) fail(`Personaje "${name}": no existe la base "${like}". Hay: ${Object.keys(PEOPLE).join(', ')}.`);
    for (const f of Object.keys(own)) if (!LOOK_FIELDS.includes(f)) fail(`Personaje "${name}": no existe "${f}". Campos: ${LOOK_FIELDS.join(', ')}.`);
    const look = { ...(PEOPLE[like || name] || PEOPLE.driver), ...own };
    pickFrom(STYLES, look.style, 'el peinado', `Personaje "${name}"`);
    for (const f of ['skin', 'hair', 'shirt', 'cap', 'pants', 'headphones']) if (look[f] && !HEX.test(look[f])) fail(`Personaje "${name}": ${f} debe ser un color como #ffb400.`);
    if (look.glasses && look.glasses !== 'sun' && !HEX.test(look.glasses)) fail(`Personaje "${name}": glasses es "sun" o un color como #e8405a.`);
    if (look.mood) pickFrom(MOODS, look.mood, 'el ánimo', `Personaje "${name}"`);
    if (look.prop) pickFrom(PROPS, look.prop, 'el objeto', `Personaje "${name}"`);
    cast[name] = look;
  }
  return cast;
};

/** "dj", "dj angry", "dj angry phone" o { who, mood, arms, prop } → estado completo. */
const readState = (raw, before, cast, where) => {
  let v = raw;
  if (typeof v === 'string') {
    v = {};
    for (const w of raw.trim().split(/\s+/)) {
      if (cast[w]) v.who = w; else if (MOODS.includes(w)) v.mood = w; else if (PROPS.includes(w)) v.prop = w; else if (ARMS.includes(w)) v.arms = w;
      else fail(`${where}: "${w}" no es un personaje (${Object.keys(cast).join(', ')}), ni un ánimo (${MOODS.join(', ')}), ni un objeto o gesto.`);
    }
  }
  const who = v.who || before?.who;
  if (!who || !cast[who]) fail(`${where}: falta el personaje. Hay: ${Object.keys(cast).join(', ')}.`);
  const same = who === before?.who;
  const s = { who, mood: v.mood || (same ? before.mood : cast[who].mood || 'happy') };
  const prop = v.prop === undefined ? (same ? before.prop : cast[who].prop) : v.prop;
  if (prop && prop !== 'none') s.prop = prop;
  if (v.arms || (same && before.arms && !v.mood)) s.arms = v.arms || before.arms;
  if (v.arms && v.prop === undefined) delete s.prop;
  pickFrom(MOODS, s.mood, 'el ánimo', where);
  if (s.prop) pickFrom(PROPS, s.prop, 'el objeto', where);
  if (s.arms) pickFrom(ARMS, s.arms, 'el gesto', where);
  return s;
};

const FIELDS = {
  scene: ['shot', 'title', 'label', 'color', 'say', 'sky', 'seconds', 'left', 'right', 'people', 'car', 'stopped', 'beats', 'fx', 'dance', 'panel', 'music', 'star'],
  beat: ['at', 'left', 'right', 'who', 'text', 'color', 'shout', 'keep', 'say', 'caption', 'fx', 'burst', 'panel', 'change'],
  panel: ['title', 'note', 'people', 'items', 'button', 'buttonColor', 'buttonInk', 'stamp']
};
const known = (o, list, where) => { for (const k of Object.keys(o)) if (!list.includes(k)) fail(`${where}: no existe el campo "${k}". Hay: ${list.join(', ')}.`); };

function readScene(raw, i, ctx) {
  const where = `Escena ${i + 1}`;
  known(raw, FIELDS.scene, where);
  const { cast } = ctx;
  const shot = pickFrom(SHOTS, raw.shot || (raw.panel ? 'card' : raw.people ? 'street' : 'car'), 'el plano', where);
  const s = { i, shot, sky: pickFrom(SKIES, raw.sky || SKIES[i % 7], 'el cielo', where), left: [], right: [], people: [], panel: [], bubbles: [], captions: [], effects: [], car: raw.car !== false, stopped: Boolean(raw.stopped), dance: Boolean(raw.dance), says: raw.say ? [{ text: oneLine(raw.say), at: i ? 0.1 : 0.15 }] : [], color: raw.color };
  if (raw.title) s.title = (Array.isArray(raw.title) ? raw.title.map(oneLine) : wrap(raw.title, 18)).slice(0, 3);
  if (shot === 'car') {
    if (Array.isArray(raw.left)) { s.parade = raw.left; raw.left.forEach((w) => cast[w] || fail(`${where}: no existe el personaje "${w}".`)); s.left = [{ ...readState(raw.left[0], null, cast, where), at: 0 }]; } else if (raw.left && raw.left !== 'none') s.left = [{ ...readState(raw.left, null, cast, where), at: 0 }];
    else s.left = [{ who: '', at: 0 }];
    s.right = [{ ...readState(raw.right || 'driver', null, cast, where), at: 0 }];
  } else if (shot === 'street') {
    if (!Array.isArray(raw.people) || !raw.people.length || raw.people.length > 6) fail(`${where}: "people" lleva de 1 a 6 personajes, por ejemplo ["dj","driver happy"].`);
    s.people = raw.people.map((p) => { const x = readState(p, null, cast, where); return [{ ...x, ...(raw.dance && !x.arms && !x.prop && ['joy', 'cool', 'talk'].includes(x.mood) ? { arms: 'dance' } : {}), at: 0 }]; });
  } else {
    known(raw.panel || {}, FIELDS.panel, `${where}, panel`);
    s.panel = [{ ...raw.panel, at: 0 }];
  }
  const whoIsIt = (name) => {
    if (shot === 'car') { if (['left', 'right'].includes(name)) return name; return s.left.some((x) => x.who === name) ? 'left' : s.right.some((x) => x.who === name) ? 'right' : fail(`${where}: "${name}" no está en el auto; usa left (pasajero) o right (conductor).`); }
    if (shot === 'street') { const n = Number.isInteger(name) ? name - 1 : s.people.findIndex((p) => p.some((x) => x.who === name)); return s.people[n] ? n : fail(`${where}: "${name}" no está en la escena.`); }
    return fail(`${where}: en ${shot} no hay quien hable.`);
  };

  // Tiempos: los que faltan se calculan por lo que demora leer cada globo.
  const beats = raw.beats || [];
  let clock = raw.label ? 0.55 : raw.title && i ? 0.7 : 0.3;
  const times = beats.map((b, n) => {
    known(b, FIELDS.beat, `${where}, momento ${n + 1}`);
    const at = typeof b.at === 'number' ? b.at : clock;
    clock = at + Math.max(readTime(b.text || b.caption || ''), 1.1) + (b.text ? 0.35 : 0);
    return at;
  });
  s.length = Math.max(raw.seconds || 0, raw.seconds ? 1.5 : Math.max(clock + 0.25, shot === 'street' || raw.title ? 3 : 2.6, s.title ? 1 + readTime(s.title.join(' ')) : 0), 0);
  let slot = 0;
  beats.forEach((b, n) => {
    const at = times[n];
    const spot = `${where}, momento ${n + 1}`;
    if (at >= s.length) fail(`${spot}: empieza en ${at} s y la escena dura ${s.length.toFixed(1)}.`);
    for (const side of ['left', 'right']) if (b[side]) { if (shot !== 'car') fail(`${spot}: ${side} solo existe en el plano car; usa "change":{"nombre":"ánimo"}.`); const track = s[side]; track.push({ ...readState(b[side], track[track.length - 1], cast, spot), at }); }
    for (const [name, v] of Object.entries(b.change || {})) { const k = whoIsIt(name); const track = typeof k === 'number' ? s.people[k] : s[k]; track.push({ ...readState(v, track[track.length - 1], cast, spot), at }); }
    if (b.panel) { known(b.panel, FIELDS.panel, spot); s.panel.push({ ...s.panel[s.panel.length - 1], ...b.panel, at }); }
    if (b.text) {
      const who = whoIsIt(b.who ?? (shot === 'car' ? 'left' : 1));
      // Un globo termina cuando habla otro, cuando cambia quien lo dice o cuando entra un texto abajo.
      const next = beats.findIndex((x, m) => m > n && (x.text || x.caption || x.burst || (typeof who === 'string' && x[who])));
      if (b.color && !HEX.test(b.color)) fail(`${spot}: color debe ser como #c9f5e6.`);
      const until = b.keep ? s.length - 0.1 : (next > 0 ? times[next] : s.length) - 0.1;
      s.bubbles.push({ who, lines: wrap(b.text, 17), at, until, slot: b.keep ? slot : 0, shout: Boolean(b.shout), color: b.color });
      const mine = s.bubbles[s.bubbles.length - 1];
      mine.syllables = syllables(at, until, mine.lines.join(' '), s.i * 9 + s.bubbles.length);
      const end = mine.syllables[mine.syllables.length - 1];
      mine.quiet = end ? end[0] + end[1] : at;
      if (b.keep) slot += 1;
      // Quien habla mueve la boca aunque el guion no lo diga.
      const track = typeof who === 'number' ? s.people[who] : s[who];
      const now = track.filter((x) => x.at <= at).pop();
      if (['happy', 'calm'].includes(now.mood)) track.push({ ...now, mood: 'talk', at }, { ...now, at: mine.quiet });
      else if (now.mood === 'bored') track.push({ ...now, mood: 'complain', at }, { ...now, at: mine.quiet });
    }
    if (b.say) s.says.push({ text: oneLine(b.say), at });
    if (b.caption) s.captions.push({ text: oneLine(b.caption), at, until: s.length - 0.08 });
    if (b.burst) s.effects.push({ kind: 'burst', text: oneLine(b.burst), at, until: Math.min(s.length, at + 1.9) }, { kind: 'shake', at, until: s.length });
    if (b.fx) addFx(b.fx, at, spot);
  });
  function addFx(list, at, spot) { for (const kind of [list].flat()) { pickFrom(EFFECTS, kind, 'el efecto', spot); s.effects.push({ kind, at, until: s.length, on: shot === 'car' ? 'left' : 0 }); } }
  if (raw.fx) addFx(raw.fx, 0, where);
  for (const track of [s.left, s.right, ...s.people]) track.sort((a, b) => a.at - b.at);
  if (raw.label) {
    const who = s.left[0]?.who || s.people[0]?.[0].who;
    const n = raw.star ? '★' : String(ctx.number += 1);
    s.label = { n, text: oneLine(raw.label), color: raw.color || (raw.star ? '#ffb400' : cast[who]?.shirt || '#8a5be0') };
  }
  if (raw.color && !HEX.test(raw.color)) fail(`${where}: color debe ser como #ffb400.`);
  s.music = pickFrom(TUNES, raw.music || (s.effects.some((e) => ['zzz'].includes(e.kind)) || s.sky === 'night' ? 'lullaby' : s.effects.some((e) => ['notes', 'disco'].includes(e.kind)) ? 'party' : s.left.concat(...s.people).some((x) => x.mood === 'scared') ? 'tense' : raw.star || raw.dance ? 'happy' : 'swing'), 'la música', where);
  return s;
}

/** Guion revisado. brand = ficha de marca ya cargada (o null). */
function normalize(raw, brand = null) {
  known(raw, ['title', 'brand', 'car', 'cast', 'voice', 'scenes', 'ending', 'music'], 'Guion');
  if (!Array.isArray(raw.scenes) || !raw.scenes.length) fail('Al guion le faltan escenas ("scenes").');
  if (raw.scenes.length > 14) fail('Máximo 14 escenas.');
  if (raw.car && !HEX.test(raw.car)) fail('car debe ser un color como #19b7a0.');
  const voice = raw.voice || 'female';
  if (!(voice in VOICES)) fail(`voice debe ser ${Object.keys(VOICES).join(', ')}.`);
  const ctx = { cast: cleanCast(raw.cast), number: 0 };
  const scenes = raw.scenes.map((s, i) => readScene(s, i, ctx));
  const p = { title: oneLine(raw.title) || 'caricatura', car: raw.car || '#19b7a0', voice: VOICES[voice], cast: ctx.cast, scenes, warnings: [], music: raw.music !== 'none' };
  for (const s of scenes) s.color ||= brand?.primary || '#0f3d3e';
  if (raw.ending !== false) {
    const e = raw.ending || {};
    known(e, ['hook', 'lines', 'name', 'cta', 'note', 'say', 'logo'], 'Cierre');
    const name = oneLine(e.name || brand?.name);
    if (!name) fail('Al cierre le falta "name" (el negocio) o una ficha de marca. Sin cierre: "ending": false.');
    p.ending = { hook: (Array.isArray(e.hook) ? e.hook : wrap(e.hook || 'Que no te pase', 9)).map((x) => x.toUpperCase()).slice(0, 2), lines: (e.lines || (brand?.tagline ? wrap(brand.tagline, 99) : [])).map((text) => ({ text: oneLine(text) })), name, nameLines: wrap(name, 11).slice(0, 2).map((x) => ({ text: x.toUpperCase() })), cta: oneLine(e.cta), note: e.note === undefined ? 'Contenido generado por IA' : oneLine(e.note), logo: e.logo || brand?.logo || '', color: brand?.primary || '#19b7a0' };
    p.ending.sayHook = e.say === false ? '' : `${p.ending.hook.join(' ').toLowerCase().replace(/^./, (x) => x.toUpperCase())}.`;
    p.ending.sayName = e.say === false ? '' : [...p.ending.lines.map((l) => l.text.replace(/[.]?$/, '.')), `${name}.`].join(' ');
  }
  return p;
}

/** Con las voces ya medidas (o sin ellas) fija cuándo empieza y termina todo. spoken: las frases de las escenas en orden + gancho + nombre. */
function schedule(p, spoken = []) {
  let at = 0;
  p.speech = [];
  let n = 0;
  p.scenes.forEach((s) => {
    const said = s.says.map((x) => ({ ...x, voice: spoken[n++] })).filter((x) => x.voice);
    // Una frase no pisa a la siguiente, y la escena espera a que terminen de hablar.
    said.forEach((x, k) => { if (k) x.at = Math.max(x.at, said[k - 1].at + said[k - 1].voice.seconds + 0.1); });
    for (const x of said) s.length = Math.max(s.length, x.at + x.voice.seconds + 0.15);
    s.a = at;
    s.b = at = Math.round((at + s.length) * FPS) / FPS;
    for (const x of said) p.speech.push({ file: x.voice.file, at: s.a + x.at, seconds: x.voice.seconds });
  });
  if (p.ending) {
    const e = p.ending;
    const [hook, name] = [spoken[n], spoken[n + 1]];
    e.hookAt = at;
    if (hook) p.speech.push({ file: hook.file, at: at + 0.25, seconds: hook.seconds });
    e.logoAt = at + Math.max(2.2, (hook?.seconds || 0) + 0.7);
    // Cada frase aparece cuando se dice.
    const flat = (x) => x.toLowerCase().normalize('NFD').replace(/[^a-z0-9ñ ]/g, '');
    const parts = [...e.lines, ...e.nameLines];
    if (name) {
      p.speech.push({ file: name.file, at: e.logoAt + 0.1, seconds: name.seconds });
      let k = 0;
      for (const l of parts) { l.at = e.logoAt + 0.05 + (name.words[Math.min(k, name.words.length - 1)]?.[0] || 0); k += flat(l.text).split(' ').length; }
    } else parts.forEach((l, i) => { l.at = e.logoAt + 0.1 + i * 0.85; });
    e.end = at = Math.round((Math.max(e.logoAt + 4.9, e.logoAt + (name?.seconds || 0) + 1.7)) * FPS) / FPS;
  }
  p.total = at;
  p.scenes.forEach((s, i) => { s.b = i < p.scenes.length - 1 || p.ending ? s.b : p.total; });
  p.fps = FPS;
  const promised = /\b([2-9]|10)\b/.exec(p.scenes[0].title?.join(' ') || '');
  const numbered = p.scenes.filter((s) => s.label && s.label.n !== '★').length;
  if (promised && numbered && Number(promised[1]) !== numbered) p.warnings.push(`El título promete ${promised[1]} y hay ${numbered} con número (la estrella no cuenta).`);
  if (p.total > 60) p.warnings.push(`Dura ${Math.round(p.total)} s: para redes conviene menos de 45.`);
  for (const s of p.scenes) for (const b of s.bubbles) if (b.until - b.at < 0.3 + 0.042 * b.lines.join(' ').length) p.warnings.push(`Escena ${s.i + 1}: «${b.lines.join(' ')}» se ve muy poco (${(b.until - b.at).toFixed(1)} s).`);
  return p;
}

/** "2.left=dj angry", "3.beats.1.text=Hola", "4.delete", "add={…}", "add2={…}", "order=1,3,2", "car=#ff0000". */
function applyChanges(raw, changes) {
  const g = JSON.parse(JSON.stringify(raw));
  const value = (s) => { try { return JSON.parse(s); } catch { return s; } };
  for (const c of changes) {
    let m;
    if ((m = /^(\d+)\.delete$/.exec(c))) { if (!g.scenes[m[1] - 1]) fail(`No hay escena ${m[1]}.`); g.scenes.splice(m[1] - 1, 1); continue; }
    m = /^([^=]+)=([\s\S]*)$/.exec(c);
    if (!m) fail(`No entiendo "${c}". Ejemplo: "2.label=El que manda".`);
    const [, key, text] = m;
    if (/^add\d*$/.test(key)) { const n = key.slice(3); const v = value(text); if (typeof v !== 'object') fail('add lleva la escena entre llaves.'); g.scenes.splice(n ? n - 1 : g.scenes.length, 0, v); continue; }
    if (key === 'order') { const o = text.split(',').map(Number); if ([...o].sort((a, b) => a - b).join() !== g.scenes.map((_, i) => i + 1).join()) fail(`order debe nombrar las ${g.scenes.length} escenas una vez.`); g.scenes = o.map((n) => g.scenes[n - 1]); continue; }
    const parts = key.split('.');
    let node = g;
    if (/^\d+$/.test(parts[0])) { node = g.scenes[parts.shift() - 1] || fail(`No hay esa escena en "${c}".`); }
    while (parts.length > 1) { const k = parts.shift(); const idx = Array.isArray(node) ? k - 1 : k; if (node[idx] === undefined) node[idx] = {}; node = node[idx]; if (typeof node !== 'object') fail(`"${key}" no se puede cambiar así.`); }
    const last = Array.isArray(node) ? parts[0] - 1 : parts[0];
    if (['__proto__', 'constructor', 'prototype'].includes(String(last))) fail('Campo no válido.');
    if (text === '') { if (Array.isArray(node)) node.splice(last, 1); else delete node[last]; } else node[last] = ['say', 'label', 'text', 'caption', 'name', 'cta'].includes(last) ? text : value(text);
  }
  return g;
}

module.exports = { normalize, schedule, applyChanges, wrap, PEOPLE, SKIES, SHOTS, STYLES, MOODS, ARMS, PROPS, EFFECTS, TUNES, FPS };

if (require.main === module) {
  const assert = require('assert');
  const base = { title: 'P', ending: { name: 'Taller Uno', lines: ['Rápido.'] }, scenes: [{ title: ['3 clientes', '¿Cuál eres?'], left: ['dj', 'grandpa'], seconds: 3 }, { label: 'El que duda', left: 'expert', beats: [{ text: 'Por ahí no' }, { left: 'angry', right: 'bored', who: 'right', text: 'El semáforo está a 3 cuadras' }] }, { label: 'El bueno', star: true, people: ['gold', 'driver happy'], beats: [{ who: 'driver', text: 'Gracias' }] }] };
  const p = schedule(normalize(base));
  assert.strictEqual(p.scenes[1].label.n, '1');
  assert.strictEqual(p.scenes[2].label.n, '★');
  assert.deepStrictEqual(p.scenes[1].bubbles[1].lines.length, 2);
  assert.strictEqual(p.scenes[1].left.find((x) => x.mood === 'angry').who, 'expert');
  assert.ok(p.scenes[1].right.some((x) => x.mood === 'complain'), 'quien habla mueve la boca');
  assert.ok(p.scenes.every((s, i) => !i || s.a === p.scenes[i - 1].b) && p.ending.hookAt === p.scenes[2].b && p.total > p.ending.logoAt);
  assert.deepStrictEqual(p.ending.nameLines.map((x) => x.text), ['TALLER UNO']);
  assert.deepStrictEqual(wrap('Yo te converso todo el viaje', 17), ['Yo te converso', 'todo el viaje']);
  assert.throws(() => normalize({ ...base, scenes: [{ left: 'nadie' }] }), /no es un personaje/);
  assert.throws(() => normalize({ ...base, scenes: [{ left: 'dj', colour: 1 }] }), /no existe el campo "colour"/);
  assert.throws(() => normalize({ scenes: base.scenes }), /le falta "name"/);
  const talk = schedule(normalize({ ending: false, scenes: [{ say: 'Uno', left: 'dj', seconds: 1.5, beats: [{ at: 0.5, say: 'Dos' }] }] }), [{ file: 'a', seconds: 1 }, { file: 'b', seconds: 2 }]);
  assert.deepStrictEqual([talk.speech.map((x) => x.at), Number(talk.total.toFixed(2))], [[0.15, 1.25], 3.4], 'las frases no se pisan');
  const b = p.scenes[1].bubbles[0];
  assert.ok(b.syllables.length > 2 && b.syllables[0][0] >= b.at && b.quiet <= b.until, 'la boca y el sonido van dentro del globo');
  const c = applyChanges(base, ['2.label=El experto', '2.beats.1.text=100', '3.delete', 'car=#ff0000', 'ending.cta=Llama']);
  assert.ok(c.scenes.length === 2 && c.scenes[1].label === 'El experto' && c.scenes[1].beats[0].text === '100' && c.car === '#ff0000' && c.ending.cta === 'Llama' && base.scenes.length === 3);
  console.log('OK toon/spec.js');
}
