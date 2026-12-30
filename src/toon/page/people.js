/**
 * Corvy — Los monitos: se dibujan de nuevo en cada cuadro con tinta gruesa. El origen es el cuello; la cabeza mide unos
 * 300 de ancho. "look" es cómo es el personaje y "pose" cómo está en ese instante.
 */
import { INK, clamp, tone, ink, line, box, dot } from './ease.js';

/** Ánimos: ojos, boca, cejas y gestos listos, para que el guion solo diga una palabra. */
export const MOODS = {
  happy: { eyes: 'dot', mouth: 'smile' }, joy: { eyes: 'arc', mouth: 'open', blush: true }, proud: { eyes: 'arc', mouth: 'smile', blush: true },
  talk: { eyes: 'dot', mouth: 'talk', arms: 'talk' }, calm: { eyes: 'dot', mouth: 'flat' }, bored: { eyes: 'half', mouth: 'flat' }, complain: { eyes: 'half', mouth: 'talk' },
  annoyed: { eyes: 'half', mouth: 'zigzag' }, angry: { eyes: 'squint', mouth: 'teeth', shake: 3 }, sad: { eyes: 'half', mouth: 'sad', brow: 0.35 },
  scared: { eyes: 'wide', mouth: 'scream', brow: 0.35, shake: 4, arms: 'up-left' }, nervous: { eyes: 'wide', mouth: 'teeth', brow: 0.35, shake: 2 },
  surprised: { eyes: 'wide', mouth: 'round', brow: 0.1 }, dizzy: { eyes: 'spiral', mouth: 'zigzag', shake: 2 }, asleep: { eyes: 'closed', mouth: 'drool', tilt: 0.5 },
  yawn: { eyes: 'closed', mouth: 'yawn' }, wink: { eyes: 'wink', mouth: 'smile', blush: true }, cool: { eyes: 'dot', mouth: 'open' }, chew: { eyes: 'arc', mouth: 'chew', blush: true }
};
export const ARMS = ['rest', 'wave', 'talk', 'point', 'up', 'up-left', 'dance', 'hips', 'wheel', 'headphones', 'phone', 'eat', 'carry', 'think', 'shrug', 'show'];
export const PROPS = ['phone', 'food', 'coffee', 'suitcase', 'box', 'keys', 'float', 'money', 'bag'];

const arm = (c, side, [x, y, bend = 1], color) => {
  const x0 = side * 92;
  const y0 = 48;
  const d = Math.hypot(x - x0, y - y0) || 1;
  const a = Math.max(0, 270 - d) * 0.75 * bend;
  const nx = (side * Math.abs(y - y0)) / d;
  const ny = Math.abs(x - x0) / d;
  for (const [w, k] of [[40, INK], [21, color]]) {
    c.lineCap = 'round';
    c.lineWidth = w;
    c.strokeStyle = k;
    c.beginPath();
    c.moveTo(x0, y0);
    c.quadraticCurveTo((x0 + x) / 2 + nx * a, (y0 + y) / 2 + ny * a * 0.8, x, y);
    c.stroke();
  }
  dot(c, x, y, 23);
  c.fillStyle = INK;
  c.fill();
};

/** Dónde van las manos en cada gesto. t mueve lo que se mueve. */
const hands = (name, t, seed) => {
  const s = Math.sin(t * 6.5 + seed);
  switch (name) {
    case 'wave': return [[-150, 300, 0.4], [186, -40 + 22 * s, 0.7]];
    case 'talk': return [[-150, 300, 0.4], [90 + 16 * s, 150 + 26 * Math.sin(t * 9 + seed), 1]];
    case 'point': return [[-150, 300, 0.4], [214, 60 + 10 * s, 0.4]];
    case 'up': return [[-168, -96 + 8 * s, 0.25], [168, -96 - 8 * s, 0.25]];
    case 'up-left': return [[-186, -150 + 8 * s, 0.15], [150, 300, 0.4]];
    case 'dance': return [[-176, 70 + 14 * s, 1.1], [176, 70 - 14 * s, 1.1]];
    case 'hips': return [[-104, 210, 1], [104, 210, 1]];
    case 'wheel': return [[-128, 236, 0.45], [128, 236, 0.45]];
    case 'headphones': return [[-166, -84, 0.9], [186, 110 + 34 * s, 0.7]];
    case 'phone': return [[-96, 214, 0.9], [190, 110 + 12 * s, 0.6]];
    case 'eat': return [[-150, 300, 0.4], [150, 30 + 66 * clamp(Math.sin(t * 4.4 + seed) * 1.4, -1, 1), 0.8]];
    case 'carry': return [[-104, 210, 0.8], [104, 210, 0.8]];
    case 'think': return [[-150, 300, 0.4], [70, 26 + 6 * s, 1.1]];
    case 'shrug': return [[-196, 90 + 8 * s, 0.9], [196, 90 + 8 * s, 0.9]];
    case 'show': return [[-196, 60 + 12 * s, 0.8], [196, 60 - 12 * s, 0.8]];
    default: return [[-146, 300, 0.4], [146, 300, 0.4]];
  }
};

const hair = (c, look, back) => {
  const k = look.hair;
  const h = look.style;
  if (back) {
    if (h === 'long') {
      c.beginPath();
      c.moveTo(-160, -40);
      c.bezierCurveTo(-190, 90, -185, 190, -150, 236);
      c.lineTo(150, 236);
      c.bezierCurveTo(185, 190, 190, 90, 160, -40);
      c.closePath();
      ink(c, k);
    } else if (h === 'curly') {
      for (let i = 0; i < 11; i++) { const a = Math.PI * (0.94 + (i / 10) * 1.12); dot(c, Math.cos(a) * 150, Math.sin(a) * 138 - 6, 56); ink(c, k); }
    } else if (h === 'bun') { dot(c, 0, -178, 58); ink(c, k); }
    return;
  }
  if (h === 'bald') {
    for (const q of [-1, 1]) {
      c.beginPath();
      c.moveTo(q * 154, 26);
      c.quadraticCurveTo(q * 182, -60, q * 122, -96);
      c.quadraticCurveTo(q * 118, -30, q * 140, 26);
      c.closePath();
      ink(c, k);
    }
    line(c, [[-34, -128], [-6, -150], [30, -132]], 9);
    return;
  }
  if (h === 'cap') {
    c.beginPath();
    c.ellipse(0, 0, 160, 152, 0, Math.PI + 0.12, 2 * Math.PI - 0.12);
    c.quadraticCurveTo(0, -78, -158, -18);
    ink(c, look.cap || k);
    c.beginPath();
    c.ellipse(70, -34, 128, 25, 0.06, 0, 7);
    ink(c, tone(look.cap || k, 0.88));
    return;
  }
  c.beginPath();
  c.ellipse(0, 0, 160, 149, 0, Math.PI - 0.08, 2 * Math.PI + 0.08);
  if (h === 'curly') for (let i = 0; i <= 6; i++) c.arc(140 - i * 46.6, -58 - 18 * Math.sin((i / 6) * Math.PI), 30, 0.2, Math.PI - 0.2);
  else if (h === 'long') { c.quadraticCurveTo(128, -50, 26, -96); c.quadraticCurveTo(-60, -30, -158, 12); }
  else {
    c.quadraticCurveTo(132, -52, 88, -42);
    c.quadraticCurveTo(48, -20, 0, -46);
    c.quadraticCurveTo(-48, -20, -88, -42);
    c.quadraticCurveTo(-132, -52, -160, 10);
  }
  c.closePath();
  ink(c, k);
};

const eye = (c, kind, q, ax, t) => {
  const x = q * 54;
  const y = 10;
  c.lineCap = 'round';
  c.strokeStyle = c.fillStyle = INK;
  c.lineWidth = 11;
  if (kind === 'dot' || (kind === 'wink' && q < 0)) {
    c.beginPath(); c.ellipse(x + ax * 6, y, 14, 20, 0, 0, 7); c.fill();
    c.fillStyle = '#fff';
    dot(c, x + ax * 6 - 4, y - 8, 5); c.fill();
  } else if (kind === 'line') line(c, [[x - 22, y], [x + 22, y]], 11);
  else if (kind === 'arc' || kind === 'wink') { c.beginPath(); c.arc(x, y + 10, 25, Math.PI * 1.1, Math.PI * 1.9); c.stroke(); }
  else if (kind === 'closed') { c.beginPath(); c.arc(x, y - 8, 25, Math.PI * 0.12, Math.PI * 0.88); c.stroke(); }
  else if (kind === 'half') { c.beginPath(); c.arc(x + ax * 8, y, 17, 0, Math.PI); c.fill(); line(c, [[x - 30, y], [x + 30, y]], 11); }
  else if (kind === 'squint') line(c, [[x + q * 20, y - 16], [x - q * 14, y], [x + q * 20, y + 16]], 11);
  else if (kind === 'wide') { dot(c, x, y, 38); ink(c, '#fff', 11); dot(c, x + ax * 12, y, 11); c.fillStyle = INK; c.fill(); }
  else if (kind === 'spiral') {
    c.lineWidth = 7;
    c.beginPath();
    for (let i = 0; i <= 44; i++) { const a = i * 0.36 + t * 7; const r = i * 0.78; c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    c.stroke();
  }
};

/** open: null = no habla ahora; 0 a 1 = cuánto abre la boca en esta sílaba. */
const mouth = (c, kind, t, seed, open = null) => {
  const y = 76;
  c.strokeStyle = INK;
  c.lineWidth = 11;
  const oval = (w, h) => {
    c.beginPath(); c.ellipse(0, y, w, Math.max(3, h), 0, 0, 7); ink(c, '#7a1626', 10);
    if (h <= 14) return;
    c.save();
    c.beginPath(); c.ellipse(0, y, w - 4, h - 4, 0, 0, 7); c.clip();
    c.fillStyle = '#ff7f8e';
    c.beginPath(); c.ellipse(0, y + h * 0.75, w * 0.75, h * 0.62, 0, 0, 7); c.fill();
    c.restore();
  };
  if (open !== null) { const big = ['scream', 'open', 'yawn'].includes(kind); oval(big ? 40 : 29, 5 + (big ? 40 : 25) * open); return; }
  if (kind === 'talk') { line(c, [[-22, y], [22, y]], 11); return; }
  if (kind === 'smile') { c.beginPath(); c.arc(0, y - 22, 34, Math.PI * 0.16, Math.PI * 0.84); c.stroke(); }
  else if (kind === 'flat') line(c, [[-26, y], [26, y]], 11);
  else if (kind === 'sad') { c.beginPath(); c.arc(0, y + 26, 32, Math.PI * 1.18, Math.PI * 1.82); c.stroke(); }
  else if (kind === 'zigzag') line(c, [[-44, y + 6], [-26, y - 8], [-8, y + 8], [10, y - 8], [28, y + 8], [44, y - 6]], 11);
  else if (kind === 'open') {
    const shape = () => { c.beginPath(); c.moveTo(-50, y - 20); c.lineTo(50, y - 20); c.quadraticCurveTo(46, y + 42, 0, y + 42); c.quadraticCurveTo(-46, y + 42, -50, y - 20); c.closePath(); };
    shape(); ink(c, '#7a1626', 11);
    c.save(); shape(); c.clip(); c.fillStyle = '#ff7f8e'; c.beginPath(); c.ellipse(0, y + 36, 32, 22, 0, 0, 7); c.fill(); c.restore();
    shape(); c.stroke();
  } else if (kind === 'teeth') {
    box(c, -46, y - 22, 92, 46, 12); ink(c, '#fff', 11);
    line(c, [[-42, y + 1], [42, y + 1]], 7);
    for (const x of [-22, 0, 22]) line(c, [[x, y - 18], [x, y + 20]], 7);
  }
  else if (kind === 'round') oval(20, 24);
  else if (kind === 'scream') oval(44, 44 + 5 * Math.sin(t * 22));
  else if (kind === 'yawn') oval(36, 44);
  else if (kind === 'chew') { const k = Math.sin(t * 13 + seed); c.beginPath(); c.ellipse(4 * k, y, 24, 6 + 4 * Math.abs(k), 0, 0.2, Math.PI - 0.2); c.stroke(); }
  else if (kind === 'drool') {
    oval(26, 25);
    const n = 24 + 14 * Math.abs(Math.sin(t * 1.6));
    line(c, [[14, y + 18], [16, y + 18 + n]], 17);
    line(c, [[14, y + 18], [16, y + 18 + n]], 8, '#cfeaff');
  }
};

const face = (c, look, pose, t, seed, open) => {
  const [ax, ay] = pose.gaze || [0, 0];
  const blink = (t * 0.31 + seed * 0.37) % 1 < 0.035;
  c.save();
  c.translate(ax * 26, ay * 16);
  if (pose.blush) { c.fillStyle = 'rgba(255,90,90,.35)'; for (const q of [-1, 1]) { c.beginPath(); c.ellipse(q * 92, 48, 28, 18, 0, 0, 7); c.fill(); } }
  const kind = (pose.eyes || 'dot') === 'dot' && blink ? 'line' : pose.eyes || 'dot';
  for (const q of [-1, 1]) {
    if (look.glasses !== 'sun') eye(c, kind, q, ax, t);
    if (pose.brow && look.glasses !== 'sun') line(c, [[q * 34, -58 - 40 * pose.brow], [q * 82, -58 + 26 * pose.brow]], 10);
  }
  if (look.glasses) {
    const sun = look.glasses === 'sun';
    for (const q of [-1, 1]) {
      box(c, q * 56 - 47, -30, 94, 78, 30);
      if (sun) { ink(c, '#2a1838', 11); line(c, [[q * 56 - 22, 24], [q * 56 + 6, -14]], 8, 'rgba(255,255,255,.6)'); }
      else { c.fillStyle = 'rgba(200,240,255,.28)'; c.fill(); c.lineWidth = 11; c.strokeStyle = look.glasses; c.stroke(); }
    }
    line(c, [[-10, 0], [10, 0]], 11, sun ? INK : look.glasses);
  }
  mouth(c, pose.mouth || 'smile', t, seed, open);
  if (look.beard) { c.beginPath(); c.arc(0, 40, 116, 0.42, Math.PI - 0.42); c.lineWidth = 30; c.strokeStyle = look.hair; c.stroke(); }
  c.restore();
};

const headphones = (c, color) => {
  for (const [w, k] of [[42, INK], [22, color]]) { c.lineWidth = w; c.strokeStyle = k; c.beginPath(); c.arc(0, -8, 172, Math.PI * 1.04, Math.PI * 1.96); c.stroke(); }
  for (const q of [-1, 1]) { box(c, q * 166 - 25, -26, 50, 100, 22); ink(c, color, 13); }
};

const PROP = {
  phone: (c, [x, y]) => {
    c.save(); c.translate(x + 4, y - 32); c.rotate(-0.12);
    box(c, -58, -92, 116, 184, 22); ink(c, '#2a1838', 14);
    box(c, -45, -78, 90, 156, 12); c.fillStyle = '#c9f5e6'; c.fill();
    line(c, [[-22, 52], [-22, 18], [18, 6], [18, -36]], 9, '#2fbf9b');
    dot(c, 18, -42, 15); c.fillStyle = '#ff4a3a'; c.fill();
    c.restore();
  },
  food: (c, [x, y], t, seed) => {
    c.save(); c.translate(x - 12, y - 36); c.rotate(-0.35 + 0.12 * Math.sin(t * 4.4 + seed));
    c.beginPath(); c.arc(0, 0, 82, -0.12, Math.PI + 0.12); c.quadraticCurveTo(0, -52, 82, -10); c.closePath(); ink(c, '#e8a94e', 14);
    for (let i = 1; i < 8; i++) { const a = (i / 8) * Math.PI; line(c, [[Math.cos(a) * 62, Math.sin(a) * 62], [Math.cos(a) * 77, Math.sin(a) * 77]], 7, '#a8662a'); }
    c.restore();
  },
  coffee: (c, [x, y]) => { c.beginPath(); c.moveTo(x - 38, y - 84); c.lineTo(x + 38, y - 84); c.lineTo(x + 28, y + 26); c.lineTo(x - 28, y + 26); c.closePath(); ink(c, '#fff', 13); box(c, x - 34, y - 48, 68, 40, 6); ink(c, '#c98050', 8); box(c, x - 46, y - 104, 92, 24, 10); ink(c, '#2a1838', 10); },
  suitcase: (c, [x, y]) => { c.save(); c.translate(x, y + 90); box(c, -34, -104, 68, 40, 14); c.lineWidth = 14; c.strokeStyle = INK; c.stroke(); box(c, -78, -70, 156, 190, 26); ink(c, '#ffb400', 14); for (const q of [-34, 34]) line(c, [[q, -60], [q, 108]], 9, '#c98a00'); c.restore(); },
  box: (c) => { box(c, -100, 98, 200, 156, 14); ink(c, '#d9a05a', 14); line(c, [[-96, 146], [96, 146]], 9, '#a8703a'); line(c, [[0, 102], [0, 144]], 22, '#f0d08a'); },
  bag: (c, [x, y]) => { c.beginPath(); c.moveTo(x - 58, y + 10); c.lineTo(x + 58, y + 10); c.lineTo(x + 70, y + 150); c.lineTo(x - 70, y + 150); c.closePath(); ink(c, '#ff8f5a', 14); c.beginPath(); c.arc(x, y + 14, 30, Math.PI, 0); c.lineWidth = 11; c.strokeStyle = INK; c.stroke(); },
  keys: (c, [x, y]) => { c.save(); c.translate(x, y - 26); dot(c, 0, -26, 28); c.lineWidth = 15; c.strokeStyle = INK; c.stroke(); c.lineWidth = 6; c.strokeStyle = '#ffc20e'; c.stroke(); box(c, -14, 0, 28, 74, 8); ink(c, '#ffc20e', 9); c.restore(); },
  money: (c, [x, y]) => { for (const r of [-0.35, 0, 0.35]) { c.save(); c.translate(x, y + 20); c.rotate(r); box(c, -36, -116, 72, 108, 8); ink(c, '#8fdc9a', 11); dot(c, 0, -62, 17); ink(c, '#3fae5a', 0); c.restore(); } },
  float: (c) => { c.save(); c.translate(0, 236); for (const [w, k] of [[84, INK], [58, '#ff8fb8']]) { c.lineWidth = w; c.strokeStyle = k; c.beginPath(); c.ellipse(0, 0, 150, 46, 0, 0, Math.PI); c.stroke(); } for (let i = 0; i < 4; i++) { const a = 0.35 + i * 0.8; line(c, [[150 * Math.cos(a) - 14, 46 * Math.sin(a) - 24], [150 * Math.cos(a) + 14, 46 * Math.sin(a) + 24]], 17, '#fff'); } c.restore(); }
};

const wheel = (c, turn, y = 262) => {
  c.save(); c.translate(0, y); c.scale(1, 0.72); c.rotate(turn);
  for (const [w, k] of [[50, INK], [28, '#5a4470']]) { c.lineWidth = w; c.strokeStyle = k; dot(c, 0, 0, 128); c.stroke(); line(c, [[-116, 0], [116, 0]], w * 0.8, k); line(c, [[0, 0], [0, 116]], w * 0.8, k); }
  dot(c, 0, 0, 34); ink(c, '#7d63a0', 12);
  c.restore();
};

/** Junta el ánimo con los ajustes propios de ese momento. */
export const poseOf = (state, look) => ({ arms: 'rest', ...(MOODS[state.mood] || MOODS.happy), ...(look.headphones && !state.arms ? { arms: 'headphones' } : {}), ...(state.prop === 'food' ? { arms: 'eat' } : state.prop === 'phone' ? { arms: 'phone' } : state.prop === 'box' ? { arms: 'carry' } : state.prop ? { arms: 'wave' } : {}), ...(state.arms ? { arms: state.arms } : {}) });

/** Dibuja un monito completo. feet = [x, y, x, y] si está de pie; steer = gira el volante si maneja. */
export const drawPerson = (c, look, state, t, { seed = 0, feet = null, steer = null, lean = 1, open = null } = {}) => {
  const pose = poseOf(state, look);
  const bob = 4 * Math.sin(t * 6.5 + seed);
  const shake = pose.shake ? pose.shake * Math.sin(t * 42 + seed) : 0;
  const tilt = (pose.tilt || 0) * lean + 0.02 * Math.sin(t * 2.2 + seed);
  const [left, right] = steer === null ? hands(pose.arms, t, seed) : hands('wheel', t, seed);
  const sleeve = tone(look.shirt, 0.72);
  c.save();
  if (feet) {
    const [a, b, d, e] = feet;
    for (const [x0, x, y, q] of [[-46, a, b, -1], [46, d, e, 1]]) {
      const pts = [[x0, 340], [(x0 + x) / 2 + q * 6, (340 + y) / 2], [x, y]];
      line(c, pts, 40);
      line(c, pts, 21, look.pants || '#2b2f7a');
      box(c, x - 34 + q * 14, y - 12, 74, 34, 16);
      ink(c, '#fff', 12);
    }
  }
  const head = () => { c.save(); c.translate(shake + 150 * tilt, 4 + bob + 60 * Math.abs(tilt)); c.rotate(tilt); c.translate(0, -138); };
  const shade = (hex, x0, x1, at0) => { const g = c.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, tone(hex, 1.05)); g.addColorStop(at0, hex); g.addColorStop(at0 + 0.01, tone(hex, 0.85)); g.addColorStop(1, tone(hex, 0.85)); return g; };
  head(); hair(c, look, true); c.restore();
  c.beginPath();
  c.moveTo(0, -34);
  c.bezierCurveTo(112, -34, 128, 120, 126, 232);
  c.bezierCurveTo(120, 392, -120, 392, -126, 232);
  c.bezierCurveTo(-128, 120, -112, -34, 0, -34);
  ink(c, shade(look.shirt, -120, 130, 0.62), 18);
  for (let i = 0; i < 4; i++) { dot(c, 0, 66 + i * 66, 9); ink(c, tone(look.shirt, 0.8), 5); }
  head();
  c.beginPath(); c.ellipse(0, 0, 152, 140, 0, 0, 7); ink(c, shade(look.skin, -150, 150, 0.7), 18);
  if (look.glasses === 'sun') { hair(c, look, false); face(c, look, pose, t, seed, open); } else { face(c, look, pose, t, seed, open); hair(c, look, false); }
  if (look.headphones) headphones(c, look.headphones);
  c.restore();
  if (steer !== null) wheel(c, steer);
  const prop = PROP[state.prop];
  const hand = state.prop === 'phone' ? left : right;
  if (prop && ['box', 'float'].includes(state.prop)) prop(c, hand, t, seed);
  arm(c, -1, left, sleeve);
  if (prop && !['box', 'float'].includes(state.prop)) prop(c, hand, t, seed);
  arm(c, 1, right, sleeve);
  c.restore();
};
