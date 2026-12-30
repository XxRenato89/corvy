/**
 * Corvy — Dibujo 3D comprobado. En las tarjetas de la nube el controlador a veces se salta piezas de un cuadro (un
 * personaje, el techo del auto). Se dibuja hasta que dos pasadas seguidas salgan iguales, punto por punto. La
 * comparación la hace la propia tarjeta: al procesador solo llega un resumen chico y, al final, el cuadro bueno.
 */
import * as THREE from 'three';
import { makeCanvas } from './ease.js';

const VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BLOCK = 60;

/** width y height: tamaño de salida. alpha: el dibujo tiene fondo transparente. */
export const createSteady = (renderer, width, height, alpha = false) => {
  const from = renderer.domElement;
  const screen = new THREE.FramebufferTexture(from.width, from.height);
  screen.minFilter = screen.magFilter = THREE.LinearFilter;
  const target = (w, h) => new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  let last = target(width, height);
  let now = target(width, height);
  const cols = Math.ceil(width / BLOCK);
  const rows = Math.ceil(height / BLOCK);
  const verdict = target(cols, rows);
  const report = new Uint8Array(cols * rows * 4);
  const material = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
  // Reduce al tamaño final y lo deja derecho.
  const shrink = material({ a: { value: screen }, size: { value: new THREE.Vector2(width, height) } }, 'uniform sampler2D a; uniform vec2 size; void main() { vec2 p = gl_FragCoord.xy / size; vec2 q = 0.25 / size; p.y = 1.0 - p.y; gl_FragColor = 0.25 * (texture2D(a, p + q) + texture2D(a, p - q) + texture2D(a, p + vec2(q.x, -q.y)) + texture2D(a, p + vec2(-q.x, q.y))); }');
  // Verde = el bloque es idéntico; rojo = hay diferencias. Si esta pasada se pierde, queda negro y no se da por bueno.
  const compare = material({ a: { value: null }, b: { value: null } }, `uniform sampler2D a; uniform sampler2D b; void main() { ivec2 o = ivec2(gl_FragCoord.xy) * ${BLOCK}; ivec2 top = ivec2(${width}, ${height}); float bad = 0.0; for (int y = 0; y < ${BLOCK}; y++) for (int x = 0; x < ${BLOCK}; x++) { ivec2 p = o + ivec2(x, y); if (p.x < top.x && p.y < top.y && any(notEqual(texelFetch(a, p, 0), texelFetch(b, p, 0)))) bad = 1.0; } gl_FragColor = vec4(bad, 1.0 - bad, 0.0, 1.0); }`);
  const camera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shrink);
  quad.frustumCulled = false;
  const flat = new THREE.Scene();
  flat.add(quad);
  const clearColor = new THREE.Color();
  const run = (m, to) => {
    const before = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    quad.material = m;
    renderer.setRenderTarget(to);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(flat, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, before);
  };
  const image = new ImageData(width, height);
  const bytes = new Uint8Array(image.data.buffer);
  const out = makeCanvas(width, height);
  const c = out.getContext('2d', { willReadFrequently: true });
  const stats = (window.steadyStats ||= { frames: 0, redone: 0, most: 0 });
  const take = (draw, to) => { draw(); renderer.copyFramebufferToTexture(screen); run(shrink, to); };
  const same = () => {
    compare.uniforms.a.value = last.texture;
    compare.uniforms.b.value = now.texture;
    run(compare, verdict);
    renderer.readRenderTargetPixels(verdict, 0, 0, cols, rows, report);
    for (let i = 0; i < report.length; i += 4) if (report[i] !== 0 || report[i + 1] !== 255) return false;
    return true;
  };
  /** draw dibuja una pasada completa, con sus láminas vueltas a subir. */
  return (draw) => {
    stats.frames += 1;
    take(draw, last);
    for (let tries = 1; ; tries++) {
      take(draw, now);
      if (same()) break;
      stats.redone += 1;
      stats.most = Math.max(stats.most, tries);
      if (tries > 14) throw new Error('La tarjeta de video no logra dibujar dos veces lo mismo.');
      [last, now] = [now, last];
    }
    renderer.readRenderTargetPixels(now, 0, 0, width, height, bytes);
    // Los bordes transparentes vienen multiplicados por su transparencia: se deshace para que no salgan oscuros.
    const d = image.data;
    if (alpha) for (let i = 3; i < d.length; i += 4) { const a = d[i]; if (a && a < 255) { d[i - 3] = (d[i - 3] * 255) / a; d[i - 2] = (d[i - 2] * 255) / a; d[i - 1] = (d[i - 1] * 255) / a; } }
    c.putImageData(image, 0, 0);
    return out;
  };
};
