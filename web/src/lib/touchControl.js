/**
 * Gestos del dedo → mouse del PC, sobre una imagen que se puede ampliar.
 *   toque = clic · mantener = clic derecho · mantener y mover = arrastrar · deslizar = rueda (o mover la vista si está ampliada)
 *   dos dedos = ampliar y mover. Con mouse: clic, clic derecho, arrastrar y rueda.
 * send(evento) recibe posiciones de 0 a 1 dentro de la imagen.
 */
import { reactive } from 'vue';

const HOLD_MS = 420;
const SLOP = 10;
const WHEEL_PX = 28;
const DOUBLE_MS = 400;
const MOVE_EVERY = 45;

export function touchControl({ image, send, enabled }) {
  const view = reactive({ scale: 1, x: 0, y: 0, ripple: null, holding: false });
  const fingers = new Map();
  let mode = '';
  let start = null;
  let timer = null;
  let pinch = null;
  let lastTap = null;
  let lastMove = 0;
  let wheel = 0;

  const rect = () => image.value.getBoundingClientRect();
  /** Posición dentro de la imagen, o null si se tocó el borde vacío. */
  function at(p, clamp = false) {
    const r = rect();
    const x = (p.x - r.left) / r.width;
    const y = (p.y - r.top) / r.height;
    if (clamp) return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
  }
  function limit() {
    if (view.scale <= 1.02) { view.scale = 1; view.x = 0; view.y = 0; return; }
    const el = image.value;
    const mx = (el.offsetWidth * (view.scale - 1)) / 2 + 40;
    const my = (el.offsetHeight * (view.scale - 1)) / 2 + 40;
    view.x = Math.min(mx, Math.max(-mx, view.x));
    view.y = Math.min(my, Math.max(-my, view.y));
  }
  function zoom(factor, cx, cy) {
    const r = rect();
    const before = view.scale;
    view.scale = Math.min(6, Math.max(1, before * factor));
    const k = view.scale / before - 1;
    view.x -= ((cx ?? r.left + r.width / 2) - (r.left + r.width / 2)) * k;
    view.y -= ((cy ?? r.top + r.height / 2) - (r.top + r.height / 2)) * k;
    limit();
  }
  function pair() {
    const [a, b] = [...fingers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  function ripple(p, right) {
    view.ripple = { x: p.x, y: p.y, right, key: Date.now() };
  }
  function endDrag(p) {
    if (mode !== 'drag') return;
    send({ type: 'up', button: 'left', ...at(p, true) });
  }
  function reset() { clearTimeout(timer); mode = ''; start = null; view.holding = false; wheel = 0; }

  function down(e) {
    if (e.pointerType === 'mouse' && e.button === 1) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = { x: e.clientX, y: e.clientY };
    fingers.set(e.pointerId, p);
    if (fingers.size === 2) {
      endDrag(p);
      reset();
      mode = 'pinch';
      pinch = pair();
      return;
    }
    if (fingers.size > 2 || !enabled()) return;
    const pos = at(p);
    if (!pos) return;
    start = { ...p, pos, last: p, right: e.button === 2, mouse: e.pointerType === 'mouse' };
    mode = 'press';
    if (!start.mouse) timer = setTimeout(() => { if (mode === 'press') { mode = 'held'; view.holding = true; navigator.vibrate?.(18); } }, HOLD_MS);
  }

  function move(e) {
    if (!fingers.has(e.pointerId)) return;
    const p = { x: e.clientX, y: e.clientY };
    fingers.set(e.pointerId, p);
    if (mode === 'pinch' && fingers.size === 2) {
      const now = pair();
      view.x += now.x - pinch.x;
      view.y += now.y - pinch.y;
      zoom(now.d / pinch.d, now.x, now.y);
      pinch = now;
      return;
    }
    if (!start) return;
    const far = Math.hypot(p.x - start.x, p.y - start.y) > SLOP;
    if (mode === 'press' && far) {
      clearTimeout(timer);
      if (start.mouse) beginDrag(); else mode = view.scale > 1 ? 'pan' : 'scroll';
    } else if (mode === 'held' && far) beginDrag();
    if (mode === 'pan') {
      view.x += p.x - start.last.x;
      view.y += p.y - start.last.y;
      limit();
    } else if (mode === 'scroll') {
      wheel += p.y - start.last.y;
      const steps = Math.trunc(wheel / WHEEL_PX);
      if (steps) { wheel -= steps * WHEEL_PX; send({ type: 'scroll', delta: steps, ...start.pos }); }
    } else if (mode === 'drag' && Date.now() - lastMove > MOVE_EVERY) {
      lastMove = Date.now();
      send({ type: 'move', ...at(p, true) });
    }
    start.last = p;
  }
  function beginDrag() {
    mode = 'drag';
    lastMove = 0;
    send({ type: 'down', button: 'left', ...start.pos });
  }

  function up(e) {
    if (!fingers.has(e.pointerId)) return;
    const p = { x: e.clientX, y: e.clientY };
    fingers.delete(e.pointerId);
    if (mode === 'pinch') { if (!fingers.size) reset(); return; }
    if (!start) return;
    if (mode === 'drag') endDrag(p);
    else if (e.type !== 'pointercancel' && (mode === 'press' || mode === 'held')) {
      const right = start.right || mode === 'held';
      // Segundo toque rápido y cerca: se repite en el mismo punto exacto y Windows lo toma como doble clic.
      const twice = !right && lastTap && Date.now() - lastTap.at < DOUBLE_MS && Math.hypot(p.x - lastTap.px, p.y - lastTap.py) < 28;
      const pos = twice ? lastTap.pos : start.pos;
      lastTap = right ? null : { at: Date.now(), px: p.x, py: p.y, pos };
      ripple(p, right);
      send({ type: 'tap', button: right ? 'right' : 'left', ...pos });
    }
    reset();
  }

  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey) return zoom(e.deltaY < 0 ? 1.15 : 0.87, e.clientX, e.clientY);
    const pos = at({ x: e.clientX, y: e.clientY });
    if (pos && enabled()) send({ type: 'scroll', delta: e.deltaY < 0 ? 1 : -1, ...pos });
  }

  /** Al salir de la pantalla no puede quedar un arrastre a medias. */
  function cancel() {
    if (mode === 'drag') send({ type: 'up', button: 'left' });
    fingers.clear();
    reset();
  }
  return { view, zoom, cancel, resetZoom: () => { view.scale = 1; limit(); }, on: { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, contextmenu: (e) => e.preventDefault(), wheel: onWheel } };
}
