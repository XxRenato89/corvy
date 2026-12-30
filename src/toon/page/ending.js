/** Corvy — Cierre de marca: la escena se mete en un celular, gira el logo, caen papelitos y aparece el nombre. */
import * as THREE from 'three';
import { W, H, clamp, span, mix, easeOut, smooth, spring, popIn, rnd, makeCanvas, at, box } from './ease.js';
import { createSteady } from './steady.js';
import { inked, pill, fit } from './text.js';

const EDGE = '#0c2f2f';
const YELLOW = '#ffd60a';

const makeLogo = (image, color, letter, careful) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(620, 620, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
  camera.position.set(0, 0, 3.6);
  scene.add(new THREE.HemisphereLight('#ffffff', '#c8c8d8', 2.4));
  const light = new THREE.DirectionalLight('#fff', 1.6);
  light.position.set(-2, 3, 4);
  scene.add(light);
  const cv = makeCanvas(1024, 1024);
  const c = cv.getContext('2d');
  c.fillStyle = color;
  c.fillRect(0, 0, 1024, 1024);
  if (image) { const s = Math.max(1024 / image.width, 1024 / image.height); c.drawImage(image, (1024 - image.width * s) / 2, (1024 - image.height * s) / 2, image.width * s, image.height * s); }
  else inked(c, letter, 512, 540, 760, '#fff', { border: 0.1, edge: 'rgba(0,0,0,.25)' });
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const s = new THREE.Shape();
  const r = 0.24;
  const h = 0.5;
  s.moveTo(-h + r, -h); s.lineTo(h - r, -h); s.quadraticCurveTo(h, -h, h, -h + r); s.lineTo(h, h - r); s.quadraticCurveTo(h, h, h - r, h); s.lineTo(-h + r, h); s.quadraticCurveTo(-h, h, -h, h - r); s.lineTo(-h, -h + r); s.quadraticCurveTo(-h, -h, -h + r, -h);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.03, bevelSegments: 5, curveSegments: 24 });
  g.translate(0, 0, -0.06);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  // Atrás va al derecho, para que el logo no se lea en espejo cuando gira.
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) * (g.attributes.normal.getZ(i) < -0.5 ? -0.955 : 0.955), 0.5 + p.getY(i) * 0.955);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: texture }));
  scene.add(mesh);
  const steady = careful ? createSteady(renderer, 620, 620, true) : null;
  return (turn) => { mesh.rotation.y = turn; if (steady) return steady(() => renderer.render(scene, camera)); renderer.render(scene, camera); return renderer.domElement; };
};

export const createEnding = (e, logoImage, careful) => {
  const logo = makeLogo(logoImage, e.color, (e.name || 'A')[0].toUpperCase(), careful);
  const copy = makeCanvas(W, H);
  const tiny = makeCanvas(135, 240);
  const half = makeCanvas(540, 960);
  // front: 0 = la mayoría, detrás del logo; 1 = unos pocos delante.
  const confetti = (c, t, a, front) => {
    const u = t - a;
    if (u < 0 || u > 3.4) return;
    for (let i = 0; i < 170; i++) {
      if ((i % 9 === 0) !== Boolean(front)) continue;
      const angle = Math.PI * (1.02 + 0.96 * rnd(i, 1));
      const speed = 420 + 900 * rnd(i, 2);
      const drag = (1 - Math.exp(-2.4 * u)) / 2.4;
      const x = W / 2 + Math.cos(angle) * speed * drag * 1.6 + 26 * Math.sin(u * 4 + i);
      const y = 800 + Math.sin(angle) * speed * drag * 1.5 + 190 * u * u * (0.5 + 0.5 * rnd(i, 3)) + 40 * u;
      c.save();
      c.globalAlpha = clamp((3.4 - u) * 1.6);
      c.translate(x, y);
      c.rotate(i + u * 5 * (rnd(i, 4) - 0.5));
      c.scale(1, Math.cos(u * 8 + i));
      c.fillStyle = ['#ffd23a', '#2fe0b0', '#ffffff', '#ffffff', '#9fe8ee', '#2fbf9b'][i % 6];
      c.fillRect(-15, -11, 30, 22);
      c.restore();
    }
  };
  /** c ya trae la escena dibujada. */
  return (c, t) => {
    const { hookAt: a, logoAt: b } = e;
    const g = copy.getContext('2d', { willReadFrequently: true });
    g.drawImage(c.canvas, 0, 0);
    const u = t - a;
    if (u < 0.28) { // acercamiento antes de entrar al celular
      const z = 1 + 0.26 * easeOut(u / 0.28);
      c.drawImage(copy, (W - W * z) / 2, (H - H * z) * 0.4, W * z, H * z);
      return;
    }
    const small = tiny.getContext('2d', { willReadFrequently: true });
    small.filter = 'blur(4.5px)'; // desenfocar en pequeño da lo mismo y pesa mucho menos
    small.drawImage(copy, -6, -10, 147, 260);
    c.imageSmoothingQuality = 'high';
    // En dos pasos: de una sola vez se notan los cuadritos.
    const middle = half.getContext('2d', { willReadFrequently: true });
    middle.imageSmoothingQuality = 'high';
    middle.filter = 'blur(6px)';
    middle.drawImage(tiny, -10, -18, 560, 996);
    c.drawImage(half, 0, 0, W, H);
    c.fillStyle = 'rgba(6,4,40,.38)';
    c.fillRect(0, 0, W, H);

    const into = smooth(span(u, 0.28, 0.72));
    const down = clamp(spring(t, b - 0.24, 1.6, 0.6), 0, 1.1);
    const k = mix(2.05, 1, into) - 0.08 * down;
    const pw = 560;
    const ph = 968; // misma forma que el video: no le corta los lados
    const lift = 9 * Math.sin(t * 1.6);
    at(c, W / 2, mix(960, 1230, into) + 205 * down + lift, k, () => {
      c.transform(1, 0.012 * into * Math.sin(t * 0.8 + 1), -0.022 * into, 1, 0, 0);
      box(c, -pw / 2 - 5, -ph / 2 - 5, pw + 10, ph + 10, 92); c.fillStyle = '#3d4654'; c.fill();
      box(c, -pw / 2, -ph / 2, pw, ph, 88); c.fillStyle = '#050608'; c.fill();
      c.save();
      box(c, -pw / 2 + 18, -ph / 2 + 18, pw - 36, ph - 36, 72); c.clip();
      const s = (ph - 36) / H;
      c.drawImage(copy, (-W * s) / 2, -ph / 2 + 18, W * s, ph - 36);
      c.restore();
      box(c, -52, -ph / 2 + 34, 104, 31, 16); c.fillStyle = '#050608'; c.fill();
    }, 0.026 * into);

    c.font = '100px "Corvy Fat"';
    const big = Math.min(180, ...e.hook.map((s) => (100 * 850) / c.measureText(s).width));
    e.hook.forEach((s, i) => at(c, W / 2, 317 + i * 177, fit(popIn(t, a + 0.22 + i * 0.36, b - 0.32, 2.6, 0.5), 425 + big * 0.12), () => inked(c, s, 0, 0, big, i === e.hook.length - 1 && i ? YELLOW : '#fff', { border: 0.2, edge: EDGE }), -0.035));

    confetti(c, t, b + 0.35, 0);
    if (t > b - 0.22) {
      const s = clamp(spring(t, b - 0.22, 1.7, 0.5), 0, 1.3);
      const again = e.end - 1.75;
      const turn = 2 * Math.PI * (1 - easeOut(span(t, b - 0.22, b + 0.7))) + 2 * Math.PI * smooth(span(t, again, again + 0.9)) + 0.1 * Math.sin(t * 1.7);
      const size = 720 * 0.86 * s;
      c.drawImage(logo(-turn), W / 2 - size / 2, 790 - size / 2 + lift * 0.6, size, size);
    }
    confetti(c, t, b + 0.35, 1);
    // Frases del cierre: aparecen una al lado de la otra, luego el nombre.
    c.font = '58px "Corvy Plain"';
    const gap = 28;
    const widths = e.lines.map((l) => c.measureText(l.text).width);
    const total = widths.reduce((x, y) => x + y, 0) + gap * (widths.length - 1);
    const shrink = Math.min(1, 880 / total);
    let x = W / 2 - (total * shrink) / 2;
    e.lines.forEach((l, i) => { const w = widths[i] * shrink; at(c, x + w / 2, 234, popIn(t, l.at, 1e9, 2.6, 0.5) * shrink, () => inked(c, l.text, 0, 0, 58, '#fff', { border: 0.2, edge: EDGE, family: 'Corvy Plain' })); x += w + gap * shrink; });
    e.nameLines.forEach((l, i) => { c.font = '114px "Corvy Fat"'; const w = c.measureText(l.text).width; at(c, W / 2, 350 + i * 122, Math.min(1.1, popIn(t, l.at, 1e9, 2.6, 0.5)) * Math.min(1, 850 / w), () => inked(c, l.text, 0, 0, 114, YELLOW, { border: 0.2, edge: EDGE }), -0.03); });
    if (e.cta) pill(c, e.cta, W / 2, 1650, 46, '#fff', '#0f3d3e', { scale: popIn(t, e.end - 2, 1e9) });
    if (e.note) pill(c, e.note, W / 2, 1766, 28, '#0f3d3e', '#fff', { scale: popIn(t, e.end - 1.8, 1e9) });
  };
};
