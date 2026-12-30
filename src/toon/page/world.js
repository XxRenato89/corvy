/** Corvy — El mundo 3D de las caricaturas: sombreado plano, borde de tinta, auto, calle, casas, árboles y cielo con rayos. */
import * as THREE from 'three';
import { W, H, INK, rnd, makeCanvas } from './ease.js';
import { drawPerson } from './people.js';
import { createSteady } from './steady.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** cielo arriba, cielo abajo, pasto, calle, hojas, luz */
export const SKIES = {
  day: ['#2f8fe8', '#bfe9ff', '#7ccf5a', '#7b6f96', '#3fae5a', '#ffffff'], sunset: ['#ff7a4d', '#ffd98a', '#c9a23c', '#8a5d7a', '#d9722e', '#ffe0b8'],
  lilac: ['#5b3fc4', '#e9a6ff', '#7a68c9', '#54407f', '#8a5be0', '#e8d4ff'], pink: ['#ff3f8e', '#ffc2dc', '#e86aa6', '#7a3f74', '#ff7fb8', '#ffe2f0'],
  red: ['#e8402e', '#ffb27a', '#c9573a', '#6f3a50', '#e0752e', '#ffd9c0'], aqua: ['#0fa39a', '#c4fff0', '#46bf8a', '#4f6d86', '#1f9a78', '#ecfffa'],
  gold: ['#ffb400', '#fff0a8', '#e0b02e', '#86687a', '#7cb342', '#fff6da'], night: ['#0d1245', '#3f3a98', '#1f3a5c', '#2a2548', '#1f5a5c', '#8a92ff']
};
const KM = 0.00187; // metros por punto del dibujo de un monito
const SHARP = 1.3;

const outline = new Map();
const hull = (w) => {
  if (!outline.has(w)) {
    const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
    m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normal * ${w.toFixed(4)};`); };
    m.customProgramCacheKey = () => `hull${w}`;
    outline.set(w, m);
  }
  return outline.get(w);
};
const softened = new Map();
/** Copia con normales promediadas: así el borde de tinta no se abre en las esquinas. */
const soften = (g) => {
  if (softened.has(g)) return softened.get(g);
  const n = g.index ? g.toNonIndexed() : g.clone();
  n.computeVertexNormals();
  const p = n.attributes.position;
  const q = n.attributes.normal;
  const sum = new Map();
  const key = (i) => `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i); const a = sum.get(k) || [0, 0, 0]; a[0] += q.getX(i); a[1] += q.getY(i); a[2] += q.getZ(i); sum.set(k, a); }
  for (let i = 0; i < p.count; i++) { const a = sum.get(key(i)); const l = Math.hypot(...a) || 1; q.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); }
  softened.set(g, n);
  return n;
};
const roundedShape = (w, h, r) => {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
};
/** Caja de cantos redondos: ancho, alto, radio, fondo y bisel. */
export const block = (w, h, r, d, b = 0.04) => {
  const g = new THREE.ExtrudeGeometry(roundedShape(w - 2 * b, h - 2 * b, Math.max(0.005, Math.min(r, w / 2 - b, h / 2 - b))), { depth: Math.max(0.001, d - 2 * b), bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 8 });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g;
};

export const createWorld = (carColor, careful = false) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1.5);
  renderer.setSize(W, H, false);
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  const steps = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat);
  steps.minFilter = steps.magFilter = THREE.NearestFilter;
  steps.needsUpdate = true;
  const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap: steps });
  const add = (parent, geo, m, x = 0, y = 0, z = 0, w = 0.016) => {
    const o = new THREE.Mesh(geo, typeof m === 'string' ? toon(m) : m);
    o.position.set(x, y, z);
    if (w) o.add(new THREE.Mesh(soften(geo), hull(w)));
    o.castShadow = true;
    parent.add(o);
    return o;
  };
  const bar = (parent, a, b, r, m) => { const o = add(parent, new THREE.CylinderGeometry(r, r, a.distanceTo(b), 14), m); o.position.copy(a).add(b).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()); return o; };

  const skyCanvas = makeCanvas(540, 960);
  const skyTexture = new THREE.CanvasTexture(skyCanvas);
  skyTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = skyTexture;
  scene.fog = new THREE.Fog('#fff', 26, 78);
  const camera = new THREE.PerspectiveCamera(28, W / H, 0.1, 300);
  const hemi = new THREE.HemisphereLight('#fff', '#8a7aa8', 1.5);
  const sun = new THREE.DirectionalLight('#fff', 2.6);
  sun.position.set(-7, 13, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
  sun.shadow.bias = -0.001;
  scene.add(hemi, sun, sun.target);

  // ---------- calle, casas y árboles ----------
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2), toon('#7ccf5a'));
  const road = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 300).rotateX(-Math.PI / 2), toon('#7b6f96'));
  road.position.set(1.7, 0.012, 0);
  grass.receiveShadow = road.receiveShadow = true;
  scene.add(grass, road);
  for (const x of [-2.12, 5.52]) {
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 300).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: INK }));
    edge.position.set(x, 0.02, 0);
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 300).rotateX(-Math.PI / 2), toon('#e8dcc8'));
    walk.position.set(x + (x < 0 ? -0.93 : 0.93), 0.016, 0);
    walk.receiveShadow = true;
    scene.add(edge, walk);
  }
  const dashes = Array.from({ length: 26 }, () => add(scene, new THREE.BoxGeometry(0.16, 0.012, 1.5), '#fff6d8', 1.75, 0.02, 0, 0));
  const leaves = [];
  const items = [];
  const walls = ['#ff9f5a', '#ffd35a', '#7fc8f0', '#f58ab4', '#b79af0', '#8fdc9a'];
  for (let i = 0; i < 34; i++) {
    const side = i % 2 ? 1 : -1;
    const n = Math.floor(i / 2);
    const o = new THREE.Group();
    if (n % 3 === 1) {
      const h = 2.6 + 1.6 * rnd(i, 4);
      add(o, block(3, h, 0.08, 2.6), walls[(i * 5) % 6], 0, h / 2, 0, 0.035);
      const s = new THREE.Shape();
      s.moveTo(-1.85, 0); s.lineTo(1.85, 0); s.lineTo(0, 1.35); s.closePath();
      const roof = new THREE.ExtrudeGeometry(s, { depth: 3, bevelEnabled: false });
      roof.translate(0, 0, -1.5);
      add(o, roof, ['#c8453a', '#3f6ab0', '#7a4ab0'][n % 3], 0, h, 0, 0.035);
      for (const x of [-0.8, 0.8]) add(o, block(0.7, 0.75, 0.05, 0.1, 0.02), '#bfe6ff', x, h * 0.66, 1.36, 0.03);
      add(o, block(0.72, 1.35, 0.1, 0.1, 0.02), '#8a4a2e', 0, 0.68, 1.36, 0.03);
    } else {
      const k = 0.8 + 0.7 * rnd(i, 5);
      const m = toon('#3fae5a');
      leaves.push(m);
      add(o, new THREE.CylinderGeometry(0.16 * k, 0.22 * k, 1.7 * k, 12), '#8a5232', 0, 0.85 * k, 0, 0.03);
      for (const [x, y, z, r] of [[0, 2.5, 0, 1.05], [-0.62, 2.05, 0.15, 0.72], [0.64, 2.1, 0.1, 0.74]]) add(o, new THREE.SphereGeometry(r * k, 26, 18), m, x * k, y * k, z * k, 0.035);
    }
    scene.add(o);
    items.push([o, side < 0 ? -5.6 - 2.2 * rnd(i, 6) : 9 + 2.2 * rnd(i, 6), (n * 80) / 17 + 1.5 * rnd(i, 7)]);
  }
  for (let i = 0; i < 5; i++) add(scene, new THREE.ConeGeometry(9 + 5 * rnd(i, 21), 7 + 4 * rnd(i, 22), 4), '#8fa6c8', -34 + i * 17, 3, -62 - 6 * rnd(i, 23), 0.05);

  // ---------- auto: mira hacia la cámara, con la cabina abierta ----------
  const car = new THREE.Group();
  const paint = toon(carColor);
  const dark = '#3b2c4c';
  const lamps = [];
  const wheels = [];
  {
    const s = new THREE.Shape();
    s.moveTo(-2.05, 0.42); s.lineTo(-2.12, 0.92); s.quadraticCurveTo(-2.1, 1.05, -1.95, 1.05); s.lineTo(0.8, 1.05);
    s.quadraticCurveTo(1.18, 1.03, 1.38, 0.95); s.quadraticCurveTo(1.56, 0.86, 1.56, 0.7); s.lineTo(1.54, 0.42); s.lineTo(1.34, 0.4);
    s.absarc(0.92, 0.4, 0.42, 0, Math.PI, false); s.lineTo(-0.8, 0.4); s.absarc(-1.22, 0.4, 0.42, 0, Math.PI, false); s.closePath();
    const body = new THREE.ExtrudeGeometry(s, { depth: 1.7, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.07, bevelSegments: 3, curveSegments: 18 });
    body.translate(0, 0, -0.85);
    body.rotateY(-Math.PI / 2);
    add(car, body, paint, 0, 0, 0, 0.022);
    add(car, block(1.64, 0.15, 0.07, 1.95), paint, 0, 2.24, -0.55, 0.022);
    for (const q of [-1, 1]) {
      bar(car, V(q * 0.8, 1.06, 0.84), V(q * 0.73, 2.2, 0.34), 0.05, paint);
      bar(car, V(q * 0.82, 1.06, -0.5), V(q * 0.74, 2.2, -0.5), 0.045, paint);
      bar(car, V(q * 0.8, 1.06, -1.86), V(q * 0.72, 2.2, -1.42), 0.055, paint);
      add(car, block(0.24, 0.2, 0.08, 0.1, 0.03), paint, q * 1.05, 1.22, 0.7);
      const lamp = add(car, new THREE.CylinderGeometry(0.185, 0.185, 0.12, 28).rotateX(Math.PI / 2), '#fff3b0', q * 0.6, 0.74, 1.6);
      lamp.material.emissive = new THREE.Color('#6b5a10');
      lamps.push(lamp);
      add(car, block(0.26, 0.16, 0.05, 0.06, 0.02), '#ff4a3a', q * 0.66, 0.8, -2.13, 0.012);
      add(car, block(0.62, 0.98, 0.17, 0.14), '#5a4470', q * 0.42, 1.24, -0.36);
      add(car, block(0.34, 0.22, 0.09, 0.11, 0.03), '#5a4470', q * 0.42, 1.9, -0.36);
      for (const z of [-0.5, 0.62]) add(car, new THREE.BoxGeometry(0.02, 0.5, 0.022), INK, q * 0.925, 0.76, z, 0);
      const wiper = add(car, new THREE.BoxGeometry(0.5, 0.022, 0.022), INK, q * 0.36 - 0.1, 1.17, 0.86, 0);
      wiper.rotation.z = 0.16;
    }
    add(car, block(0.72, 0.17, 0.07, 0.06, 0.02), dark, 0, 0.7, 1.6);
    add(car, block(1.84, 0.2, 0.09, 0.16), '#cfc6dc', 0, 0.42, 1.62);
    add(car, block(1.84, 0.2, 0.09, 0.16), '#cfc6dc', 0, 0.46, -2.12);
    add(car, block(0.46, 0.15, 0.03, 0.03, 0.01), '#ffffff', 0, 0.44, 1.73, 0.01);
    add(car, block(1.5, 0.22, 0.09, 0.3, 0.03), dark, 0, 1.08, 0.6);
    add(car, block(1.4, 0.55, 0.14, 0.2), '#5a4470', 0, 1.15, -1.4);
    add(car, block(0.36, 0.11, 0.05, 0.03, 0.02), '#a9c8e8', 0, 2.08, 0.4, 0.014);
    for (const x of [-0.8, 0.8]) for (const z of [-1.22, 0.92]) {
      const r = new THREE.Group();
      r.position.set(x, 0.36, z);
      add(r, new THREE.CylinderGeometry(0.36, 0.36, 0.26, 30).rotateZ(Math.PI / 2), '#2c2238');
      add(r, new THREE.CylinderGeometry(0.19, 0.19, 0.29, 20).rotateZ(Math.PI / 2), '#e9e2f2', 0, 0, 0, 0.012);
      for (let i = 0; i < 4; i++) add(r, new THREE.BoxGeometry(0.3, 0.03, 0.34), INK, 0, 0, 0, 0).rotation.x = (i * Math.PI) / 4;
      car.add(r);
      wheels.push(r);
    }
  }
  scene.add(car);

  // ---------- láminas donde se dibujan los monitos ----------
  const plates = [];
  // Sentado se ve solo medio cuerpo: con una lámina más chica se dibuja bastante más rápido.
  const SIZES = { seated: [760, 800], standing: [900, 1150] };
  const plate = (n, tall, size) => {
    const i = n * 2 + (size === 'standing' ? 1 : 0);
    const [w, h] = SIZES[size];
    if (!plates[i]) {
      const canvas = makeCanvas(Math.round(w * SHARP), Math.round(h * SHARP));
      // Se suben los puntos ya listos (de arriba abajo): pasar el lienzo directo obligaba al navegador a convertirlo en
      // cada pasada, y era lo más lento de todo el dibujo.
      const texture = new THREE.DataTexture(null, canvas.width, canvas.height);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      const shape = new THREE.PlaneGeometry(w * KM, h * KM);
      for (let k = 0; k < 4; k++) shape.attributes.uv.setY(k, 1 - shape.attributes.uv.getY(k));
      const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, fog: false }));
      scene.add(mesh);
      plates[i] = { canvas, texture, mesh };
    }
    plates[i].mesh.visible = true;
    plates[i].mesh.renderOrder = tall;
    return plates[i];
  };
  /** Pone un monito con el cuello en (x, y, z). k = tamaño. */
  const person = (i, look, state, t, x, y, z, k = 1, opts = {}) => {
    const size = opts.feet ? 'standing' : 'seated';
    const [w, h] = SIZES[size];
    const p = plate(i, Math.round(z * 10), size);
    const c = p.canvas.getContext('2d', { willReadFrequently: true });
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, p.canvas.width, p.canvas.height);
    c.setTransform(SHARP, 0, 0, SHARP, (w / 2) * SHARP, 400 * SHARP);
    drawPerson(c, look, state, t, opts);
    p.texture.image.data = new Uint8Array(c.getImageData(0, 0, p.canvas.width, p.canvas.height).data.buffer);
    p.texture.needsUpdate = true;
    p.mesh.scale.set(k, k, 1);
    p.mesh.position.set(x, y - (h / 2 - 400) * KM * k, z);
    p.mesh.rotation.set(0, Math.atan2(camera.position.x - x, camera.position.z - z), 0);
  };

  const cloud = (c, x, y, k, color) => {
    const parts = [[-70, 0, 36], [-28, -26, 46], [26, -20, 42], [70, 2, 34], [0, 8, 44]];
    const path = () => { c.beginPath(); for (const [a, b, r] of parts) { c.moveTo(x + a * k + r * k, y + b * k); c.arc(x + a * k, y + b * k, r * k, 0, 7); } };
    c.lineWidth = 4.5 * k; c.strokeStyle = INK; path(); c.stroke();
    c.fillStyle = color; path(); c.fill();
  };
  /** Pinta el ambiente. distance = metros recorridos por la calle. */
  const setSky = (name, t, distance) => {
    const p = SKIES[name];
    const night = name === 'night';
    grass.material.color.set(p[2]);
    road.material.color.set(p[3]);
    for (const m of leaves) m.color.set(p[4]);
    hemi.color.set(p[5]);
    sun.color.set(p[5]);
    hemi.intensity = night ? 0.9 : 1.5;
    sun.intensity = night ? 1.2 : 2.6;
    scene.fog.color.set(p[1]);
    items.forEach(([o, x, z0]) => o.position.set(x, 0, ((((z0 + distance) % 80) + 80) % 80) - 70));
    dashes.forEach((d, i) => { d.position.z = ((((i * 3.1 + distance) % 80.6) + 80.6) % 80.6) - 70; });
    const c = skyCanvas.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 640);
    g.addColorStop(0, p[0]);
    g.addColorStop(1, p[1]);
    c.fillStyle = g;
    c.fillRect(0, 0, 540, 960);
    if (night) for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,230,${0.3 + 0.7 * Math.abs(Math.sin(t * 1.5 + i * 2.1))})`; c.beginPath(); c.arc(540 * rnd(i, 8), 460 * rnd(i, 9), 0.8 + 1.4 * rnd(i, 10), 0, 7); c.fill(); }
    else {
      const rays = c.createRadialGradient(432, 92, 20, 432, 92, 760);
      rays.addColorStop(0, 'rgba(255,255,255,.38)');
      rays.addColorStop(1, 'rgba(255,255,255,.16)');
      c.fillStyle = rays;
      for (let i = 0; i < 14; i++) { const a = (i / 14) * 2 * Math.PI + t * 0.05; const w = 0.045 + 0.05 * rnd(i, 11); c.beginPath(); c.moveTo(432, 92); c.lineTo(432 + 1200 * Math.cos(a - w), 92 + 1200 * Math.sin(a - w)); c.lineTo(432 + 1200 * Math.cos(a + w), 92 + 1200 * Math.sin(a + w)); c.closePath(); c.fill(); }
    }
    const color = night ? '#6a5fb8' : '#fffaf0';
    const wrap = (x) => ((((x + 120) % 780) + 780) % 780) - 120;
    cloud(c, wrap(590 - t * 9), 42, 0.62, color);
    cloud(c, wrap(-10 - t * 5), 272, 0.6, color);
    cloud(c, wrap(700 - t * 6.5), 262, 0.68, color);
    skyTexture.needsUpdate = true;
  };
  const aim = (x, y, z, tx, ty, tz, fov = 28, roll = 0) => {
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.position.set(x, y, z);
    camera.up.set(Math.sin(roll), Math.cos(roll), 0);
    camera.lookAt(tx, ty, tz);
    camera.updateMatrixWorld();
  };
  /** De un punto del mundo a la pantalla. */
  const screen = (x, y, z) => { const q = V(x, y, z).project(camera); return [((q.x + 1) / 2) * W, ((1 - q.y) / 2) * H]; };
  const clear = () => { for (const p of plates) if (p) p.mesh.visible = false; };
  const steady = careful ? createSteady(renderer, W, H) : null;
  const pass = () => { skyTexture.needsUpdate = true; for (const p of plates) if (p?.mesh.visible) p.texture.needsUpdate = true; renderer.render(scene, camera); };
  const render = (c) => { if (steady) c.drawImage(steady(pass), 0, 0, W, H); else { renderer.render(scene, camera); c.drawImage(renderer.domElement, 0, 0, W, H); } };
  return { car, wheels, lamps, person, setSky, aim, screen, clear, render, add, scene };
};
