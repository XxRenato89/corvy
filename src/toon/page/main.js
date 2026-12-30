/** Corvy — Arma cada cuadro de una caricatura a partir del plan que entrega spec.js. window.paint(t) dibuja el segundo t. */
import { W, H, INK, clamp, span, mix, easeOut, spring, popIn, makeCanvas, at, ink, line, box, dot } from './ease.js';
import { createWorld } from './world.js';
import { drawPerson } from './people.js';
import { headline, badge, bubble, burst, pill, plain, mark, appear, inked, EFFECTS } from './text.js';
import { createEnding } from './ending.js';

const canvas = document.getElementById('out');
const c = canvas.getContext('2d', { willReadFrequently: true }); // cada cuadro se lee: en memoria es un 27 % más rápido
let plan;
let world;
let ending;

/** El último estado que ya empezó. */
const stateAt = (track, u) => { let s = track[0]; for (const k of track) if (u >= k.at) s = k; return s; };
const look = (name) => plan.cast[name];
const NECK = 1.49;
/** Abertura vertical para que a la distancia d se vean w metros hacia cada lado. */
const wide = (w, d) => (2 * Math.atan(((w / d) * H) / W) * 180) / Math.PI;
/** Cuánto abre la boca quien habla: sigue las mismas sílabas que suenan. */
const openOf = (s, who, u) => {
  for (const b of s.bubbles) {
    if (b.who !== who) continue;
    for (const [from, long] of b.syllables) if (u >= from && u < from + long) return Math.sin((Math.PI * (u - from)) / long);
    if (u >= b.at && u < b.quiet) return 0;
  }
  return null;
};

const carShot = (s, t, u) => {
  const d = s.b - s.a;
  const enter = easeOut(span(u, 0, 0.45));
  const side = s.i % 2 ? -1 : 1;
  const hit = s.effects.filter((e) => e.kind === 'shake' && u >= e.at).reduce((q, e) => q + Math.exp(-(u - e.at) * 3.2), 0);
  const sway = 0.75 * side * Math.cos(clamp(u / d) * Math.PI * 0.4);
  world.car.visible = true;
  world.car.position.set(0, 0.012 * Math.sin(t * 17) + 0.03 * hit * Math.sin(t * 60), 0);
  world.car.rotation.set(0.05 * hit, 0, 0.006 * Math.sin(t * 5));
  for (const r of world.wheels) r.rotation.x = s.stopped ? 0 : t * 14;
  world.setSky(s.sky, t, s.stopped ? 0 : -t * 9); // el auto viene hacia la cámara: la calle se aleja
  world.aim(sway + 0.02 * hit * Math.sin(t * 71), 2.1 + 0.3 * (1 - enter), 14 + 0.9 * (1 - enter) - 0.06 * u, 0, 1.66 + 0.02 * hit * Math.sin(t * 83) + 0.1 * (1 - enter), 0.6, wide(1.2, 12.4), 0.004 * Math.sin(t));
  const bump = 0.012 * Math.sin(t * 17 + 1);
  // Pasajero: puede ser uno, o un desfile que va cambiando.
  let left = stateAt(s.left, u);
  let rise = 1;
  let seed = 1;
  if (s.parade) { const every = d / Math.ceil(d / 0.55); const n = Math.floor(u / every); left = { ...left, who: s.parade[n % s.parade.length], mood: look(s.parade[n % s.parade.length]).mood || 'joy' }; seed = n; rise = n ? clamp(spring(u, n * every, 3.4, 0.5), 0, 1.15) : 1; }
  const right = stateAt(s.right, u);
  if (left?.who) world.person(0, look(left.who), left, t, -0.42, NECK - 0.75 * (1 - rise) + bump, -0.1, 1.03, { seed, open: s.parade ? null : openOf(s, 'left', u), lean: clamp(spring(u, left.at, 1.6, 0.5), 0, 1.15) });
  if (right?.who) world.person(1, look(right.who), right, t, 0.42, NECK + bump, -0.1, 1.03, { seed: 2, open: openOf(s, 'right', u), steer: 0.1 * Math.sin(t * 2.3) + 0.25 * hit, lean: clamp(spring(u, right.at, 1.6, 0.5), 0, 1.15) });
  world.render(c);
  return { left: world.screen(-0.42, NECK + 0.57, -0.1), right: world.screen(0.42, NECK + 0.57, -0.1) };
};

/** De pie en la calle: de una a seis personas, con el auto detrás si se pide. */
const streetShot = (s, t, u) => {
  const n = s.people.length;
  const enter = easeOut(span(u, 0, 0.5));
  world.car.visible = s.car;
  const crowd = n > 3;
  world.car.position.set(n > 1 ? 0 : 0.42, 0, crowd ? -1.3 : -1.6);
  world.car.rotation.set(0, n > 1 ? 0 : -0.42, 0);
  for (const r of world.wheels) r.rotation.x = 0;
  world.setSky(s.sky, t, -6 - s.i * 3);
  const spots = crowd ? s.people.map((_, i) => { const back = i % 2 === 1; const row = Math.ceil(n / 2); return back ? [((i - 1) / 2 - (Math.floor(n / 2) - 1) / 2) * 0.88, 1.98, 1.15] : [(i / 2 - (row - 1) / 2) * (1.56 / Math.max(1, row - 1)), 1.27, 2.5]; }) : s.people.map((_, i) => [n === 1 ? -0.4 : (i - (n - 1) / 2) * (n === 2 ? 1.05 : 0.82), 1.22, 2.3]);
  // La cámara se aleja lo justo para que quepan todos con sus brazos.
  const reach = Math.max(1.05, ...spots.map(([x]) => Math.abs(x) + 0.46));
  const sway = 0.3 * (s.i % 2 ? -1 : 1) * Math.cos((clamp(u / (s.b - s.a)) * Math.PI) / 2);
  world.aim(sway, 1.72, 12.5 + 0.9 * (1 - enter) - 0.06 * u, 0, crowd ? 1.52 : 1.36, 0, wide(reach, 10), 0.006 * Math.sin(t));
  const heads = {};
  s.people.map((p, i) => i).sort((a, b) => spots[a][2] - spots[b][2]).forEach((i) => {
    const st = stateAt(s.people[i], u);
    const [x, y, z] = spots[i];
    const up = clamp(spring(u, 0.02 + 0.08 * i, 2.9, 0.54), 0, 1.12);
    const hop = ['joy', 'cool'].includes(st.mood) && s.dance ? Math.abs(Math.sin(t * 6.5 + i)) : 0;
    world.person(i, look(st.who), st, t, x, y - 2.6 * (1 - up) + 0.09 * hop, z, 0.92, { seed: i + 1, open: openOf(s, i, u), feet: [-52, 638 - 22 * hop, 52, 638 - 22 * hop], lean: 0.35 });
    heads[i] = world.screen(x, y + 0.53, z);
  });
  world.render(c);
  return heads;
};

const avatar = (x, y, r, who, state, t, ring) => {
  c.save();
  dot(c, x, y, r); c.fillStyle = ring; c.fill(); c.clip();
  c.translate(x, y + r * 0.62); c.scale(r / 200, r / 200);
  drawPerson(c, look(who), { arms: 'rest', ...state }, t, { seed: 3 });
  c.restore();
  dot(c, x, y, r); c.lineWidth = 14; c.strokeStyle = INK; c.stroke();
};

/** Celular o documento grande delante de la calle: título, personas, lista, botón y timbre. */
const panelShot = (s, t, u) => {
  world.car.visible = false;
  world.setSky(s.sky, t, -t * 3);
  world.aim(0.4 * Math.cos(t * 0.3), 2.2, 9, 0.2, 2.1, 0);
  world.render(c);
  const p = stateAt(s.panel, u);
  const phone = s.shot === 'phone';
  const w = phone ? 640 : 790;
  const h = phone ? 1130 : 1010;
  at(c, W / 2, (phone ? 1180 : 1130) + 1300 * (1 - clamp(spring(u, 0.02, 1.7, 0.6), 0, 1.08)) + 8 * Math.sin(t * 1.7), 1, () => {
    box(c, -w / 2, -h / 2, w, h, phone ? 84 : 30); ink(c, phone ? INK : '#fffdf6', phone ? 26 : 18);
    c.save();
    box(c, -w / 2 + (phone ? 12 : 0), -h / 2 + (phone ? 12 : 0), w - (phone ? 24 : 0), h - (phone ? 24 : 0), phone ? 72 : 30); c.clip();
    c.fillStyle = phone ? '#effbf5' : '#fffdf6'; c.fillRect(-w / 2, -h / 2, w, h);
    const bar = phone ? 210 : 160;
    c.fillStyle = phone ? s.color : '#ffe9a0'; c.fillRect(-w / 2, -h / 2, w, bar);
    if (!phone) line(c, [[-w / 2, -h / 2 + bar], [w / 2, -h / 2 + bar]], 9);
    plain(c, p.title || '', 0, -h / 2 + (phone ? 146 : 84), phone ? 50 : 66, phone ? '#fff' : INK, { family: phone ? 'Corvy Plain' : 'Corvy Fat', max: w - 90 });
    if (phone) { box(c, -80, -h / 2 + 34, 160, 44, 22); c.fillStyle = INK; c.fill(); }
    let y = -h / 2 + bar + 66;
    if (p.note) { plain(c, p.note, 0, y, 42, '#6b7280', { max: w - 90 }); y += 40; }
    const people = p.people || [];
    if (people.length) {
      const r = people.length === 1 ? 160 : 132;
      y += r + 34;
      people.forEach((q, i) => {
        const x = (i - (people.length - 1) / 2) * 370;
        avatar(x, y, r, q.who, { mood: q.mood || (q.mark === 'no' ? 'nervous' : 'happy') }, t, ['#c9f5e6', '#ffd3e0', '#ffe9a0'][i % 3]);
        plain(c, q.name || '', x, y + r + 50, 46, INK, { max: 340 });
        if (q.mark) mark(c, q.mark === 'ok', x + r * 0.78, y + r * 0.7, appear(u, p.at + 0.1));
      });
      y += r + 120;
    }
    (p.items || []).forEach((text, i) => { const e = appear(u, p.at + 0.15 + i * 0.3); at(c, -w / 2 + 84, y + 14, e, () => mark(c, true, 0, 0, 0.72)); if (e > 0) plain(c, text, -w / 2 + 140, y + 14, 46, INK, { align: 'left', max: w - 190 }); y += 96; });
    if (!phone && !(p.items || []).length) for (let i = 0; i < 3; i++) line(c, [[-w / 2 + 90, y + i * 50], [w / 2 - (i === 2 ? 300 : 90), y + i * 50]], 9, '#d8d4c8');
    if (p.button) pill(c, p.button, 0, h / 2 - 170, 54, p.buttonColor || s.color, p.buttonInk || '#fff', { edge: 13, scale: 1 + 0.12 * Math.max(0, 1 - Math.abs(u - p.at - 0.1) * 6) });
    c.restore();
    if (p.stamp) at(c, 40, h / 2 - 190, 1 + 1.4 * (1 - easeOut(span(u, p.at, p.at + 0.18))), () => { box(c, -300, -86, 600, 172, 22); c.fillStyle = '#fffdf6'; c.fill(); c.lineWidth = 14; c.strokeStyle = '#d42b2b'; c.stroke(); plain(c, p.stamp, 0, 4, 96, '#d42b2b', { family: 'Corvy Fat', max: 520 }); }, -0.09, span(u, p.at, p.at + 0.08));
  }, -0.02 + 0.01 * Math.sin(t * 1.1));
  return {};
};

const SHOTS = { car: carShot, street: streetShot, phone: panelShot, card: panelShot };
// Globos que se acumulan: cada uno va a un lugar libre.
const SLOTS = [[0, 0], [310, -125], [-20, 690], [340, 800]];
const SLOT_COLORS = ['#fff', '#ffe14a', '#bfe0ff', '#ff86b8'];

const drawScene = (s, t) => {
  const u = t - s.a;
  world.clear();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  const heads = SHOTS[s.shot](s, t, u);
  if (s.noText) return;
  const spot = (who) => heads[who] || heads[0] || heads.left || [W / 2, 700];
  for (const e of s.effects) if (u >= e.at && u < e.until && EFFECTS[e.kind]) { const [x, y] = spot(e.on); c.save(); if (!['disco', 'rain', 'sparkles'].includes(e.kind)) { c.translate(x, y); c.scale(0.8, 0.8); c.translate(-x, -y); } EFFECTS[e.kind](c, t, u - e.at, [x, y]); c.restore(); }
  for (const e of s.effects) if (e.kind === 'burst') burst(c, u, e.text, e.at, e.until);
  if (s.label) badge(c, u, s.label.n, s.label.text, s.label.color, 0.13, s.b - s.a - 0.12);
  if (s.title) headline(c, u, s.title, s.i ? 0.06 : -1, s.b - s.a - 0.05);
  s.captions.forEach((q) => headline(c, u, [q.text], q.at, q.until, { y: s.title ? 1560 : 448, px: 84, colors: ['#ffc20e'] }));
  s.bubbles.forEach((b) => {
    const [x, y] = spot(b.who);
    const [dx, dy] = SLOTS[b.slot % 4];
    const px = Math.min(64, b.lines.length === 1 && b.lines[0].length < 14 ? 64 : 56);
    bubble(c, u, b.lines, x + dx, y + dy - (b.slot ? 0 : 6), b.slot ? 1 : x > W * 0.56 ? -1 : 1, b.at, b.until, { px, bg: b.shout ? '#e8342e' : b.color || SLOT_COLORS[b.slot % 4], color: b.shout ? '#fff' : INK });
  });
};

window.prep = async (p) => {
  plan = p;
  canvas.width = W;
  canvas.height = H;
  await Promise.all(['Corvy Fat', 'Corvy Plain'].map((f) => document.fonts.load(`80px "${f}"`, 'Aáñ¿')));
  for (const f of ['Corvy Fat', 'Corvy Plain']) if (!document.fonts.check(`80px "${f}"`)) throw new Error('No cargó la letra.');
  world = createWorld(p.car, p.careful);
  if (p.ending) {
    let image = null;
    if (p.ending.logo) { image = new Image(); image.src = '/logo'; await image.decode(); }
    ending = createEnding(p.ending, image, p.careful);
  }
  return true;
};
window.paint = (t) => {
  const last = plan.scenes[plan.scenes.length - 1];
  if (ending && t >= plan.ending.hookAt) { drawScene({ ...last, noText: true, b: plan.total }, t); ending(c, t); } else drawScene(plan.scenes.find((s) => t < s.b) || last, t);
};
// Mientras se comprime y se envía un cuadro ya se dibuja el siguiente; nunca más de tres en camino.
const sending = new Set();
let lost = null;
const deliver = async (i, blob) => {
  const r = await fetch(`/frame?i=${i}`, { method: 'POST', body: await blob });
  if (!r.ok) throw new Error('No se guardó el cuadro.');
};
window.send = async (i, t, quality) => {
  while (sending.size > 2) await Promise.race(sending);
  if (lost) throw lost;
  window.paint(t);
  const job = deliver(i, new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', quality))).catch((e) => { lost = e; }).finally(() => sending.delete(job));
  sending.add(job);
};
/** Espera a que lleguen todos los cuadros enviados. */
window.flush = async () => { await Promise.all(sending); if (lost) throw lost; };
