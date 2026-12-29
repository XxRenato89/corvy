<template>
  <!-- El PC en la mano: la imagen de sus monitores, y cada toque es un clic allá. -->
  <div class="flex flex-col gap-2 min-h-0" :class="full ? 'fixed inset-0 z-50 bg-background p-1.5 pt-[max(6px,var(--safe-top,0px))] pb-[max(6px,env(safe-area-inset-bottom))]' : 'flex-1'">
    <div class="shrink-0 flex items-center gap-1.5 overflow-x-auto" role="group" aria-label="Monitor">
      <button v-for="m in choices" :key="m.value" type="button" :class="[CHIP, monitor === m.value ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-transparent text-subtle']" :aria-pressed="monitor === m.value" @click="pick(m.value)">{{ m.label }}</button>
      <span class="ml-auto shrink-0 flex items-center gap-1.5">
        <button v-if="view.scale > 1" type="button" :class="[CHIP, 'border-border text-foreground']" @click="resetZoom">{{ Math.round(view.scale * 100) }}%</button>
        <button type="button" :class="ICON" aria-label="Acercar" title="Acercar" @click="zoom(1.6)"><ZoomIn class="size-4.5" aria-hidden="true" /></button>
        <button type="button" :class="ICON" :aria-label="full ? 'Salir de pantalla completa' : 'Pantalla completa'" :aria-pressed="full" @click="full = !full"><component :is="full ? Minimize2 : Maximize2" class="size-4.5" aria-hidden="true" /></button>
      </span>
    </div>

    <div ref="stage" class="relative flex-1 min-h-40 overflow-hidden rounded-lg border bg-black grid place-items-center touch-none select-none" :class="view.holding ? 'border-primary' : 'border-border'" v-on="on">
      <img v-show="src" ref="image" :src="src" :alt="`Pantalla del PC, ${currentLabel}`" draggable="false" class="max-w-full max-h-full pointer-events-none [-webkit-touch-callout:none]" :style="{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }">
      <p v-if="!src" class="m-0 px-6 text-center text-sm text-muted-foreground">{{ error || 'Conectando con la pantalla…' }}</p>
      <span v-if="view.ripple" :key="view.ripple.key" class="remote-ripple" :class="view.ripple.right && 'remote-ripple-right'" :style="rippleStyle" aria-hidden="true"></span>
      <span v-if="src && error" class="absolute left-2 bottom-2 px-2 py-1 rounded-md bg-black/75 text-xs text-bad" role="alert">{{ error }}</span>
    </div>

    <p v-if="sameDevice" class="shrink-0 m-0 text-xs text-muted-foreground">Estás en el mismo PC: aquí se ve, pero los toques solo funcionan desde el celular u otro equipo.</p>
    <template v-else>
      <form class="shrink-0 flex gap-1.5" @submit.prevent="sendText(true)">
        <input v-model="text" type="text" enterkeyhint="send" autocomplete="off" autocapitalize="off" placeholder="Escribir en el PC" aria-label="Texto para escribir en el PC" class="min-w-0 flex-1 min-h-11 px-3 rounded-lg border border-border bg-field text-foreground text-base outline-none focus:border-primary">
        <button type="button" :class="[CHIP, 'border-border text-foreground']" :disabled="!text" @click="sendText(false)">Escribir</button>
        <button type="submit" :class="[CHIP, 'border-primary bg-primary text-primary-foreground font-semibold']">+ Enter</button>
      </form>
      <div class="shrink-0 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Teclas">
        <button v-for="k in KEYS" :key="k.keys" type="button" :class="[KEY]" :aria-label="k.aria || k.label" @click="press(k.keys)">{{ k.label }}</button>
      </div>
      <div class="shrink-0 flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Acciones rápidas">
        <button v-for="q in QUICK" :key="q.label" type="button" :class="[CHIP, 'border-border bg-surface-2 text-foreground']" @click="quick(q)"><component :is="q.icon" class="size-4 text-primary" aria-hidden="true" />{{ q.label }}</button>
        <button v-for="(a, i) in actions" :key="`p${i}`" type="button" :class="[CHIP, editing ? 'border-bad text-bad' : 'border-primary/50 bg-soft text-foreground']" :aria-label="editing ? `Quitar ${a.label}` : a.label" @click="editing ? removeAction(i) : runAction(a)"><X v-if="editing" class="size-4" aria-hidden="true" /><Zap v-else class="size-4 text-primary" aria-hidden="true" />{{ a.label }}</button>
        <button type="button" :class="[CHIP, 'border-dashed border-border-strong text-muted-foreground']" @click="adding = !adding; editing = false"><Plus class="size-4" aria-hidden="true" />Mía</button>
        <button v-if="actions.length" type="button" :class="[CHIP, 'border-transparent text-muted-foreground']" :aria-pressed="editing" @click="editing = !editing">{{ editing ? 'Listo' : 'Editar' }}</button>
      </div>
      <form v-if="adding" class="shrink-0 flex flex-wrap gap-1.5 p-2 rounded-lg border border-border bg-surface-2" @submit.prevent="addAction">
        <input v-model="draft.label" required maxlength="24" placeholder="Nombre corto" aria-label="Nombre de la acción" class="min-w-0 flex-1 basis-28 min-h-11 px-3 rounded-lg border border-border bg-field text-foreground text-base outline-none focus:border-primary">
        <input v-model="draft.text" required maxlength="300" placeholder="Qué le pides a Corvy" aria-label="Pedido a Corvy" class="min-w-0 flex-[2] basis-48 min-h-11 px-3 rounded-lg border border-border bg-field text-foreground text-base outline-none focus:border-primary">
        <button type="submit" :class="[CHIP, 'border-primary bg-primary text-primary-foreground font-semibold']">Guardar</button>
      </form>
    </template>
  </div>
</template>

<script setup>
import { computed, onActivated, onDeactivated, onUnmounted, reactive, ref } from 'vue';
import { AppWindow, Lock, Maximize2, Minimize2, MonitorDown, Pause, Plus, SkipForward, Volume1, Volume2, VolumeX, X, Zap, ZoomIn } from 'lucide-vue-next';
import { api, toast } from '@/store';
import { touchControl } from '@/lib/touchControl';

const CHIP = 'shrink-0 inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-lg border text-sm whitespace-nowrap cursor-pointer disabled:opacity-50';
const ICON = 'size-11 shrink-0 grid place-items-center rounded-lg border border-border bg-transparent text-foreground cursor-pointer';
const KEY = 'shrink-0 min-w-11 min-h-11 px-3 rounded-lg border border-border bg-surface-2 text-foreground text-sm font-mono whitespace-nowrap cursor-pointer active:bg-soft';
const KEYS = [
  { label: 'Esc', keys: 'esc' }, { label: '⌫', keys: 'backspace', aria: 'Borrar' }, { label: 'Enter', keys: 'enter' }, { label: 'Tab', keys: 'tab' },
  { label: '←', keys: 'left', aria: 'Izquierda' }, { label: '↑', keys: 'up', aria: 'Arriba' }, { label: '↓', keys: 'down', aria: 'Abajo' }, { label: '→', keys: 'right', aria: 'Derecha' },
  { label: 'Copiar', keys: 'ctrl+c' }, { label: 'Pegar', keys: 'ctrl+v' }, { label: 'Deshacer', keys: 'ctrl+z' }, { label: 'Re Pág', keys: 'pgup', aria: 'Página arriba' }, { label: 'Av Pág', keys: 'pgdn', aria: 'Página abajo' }, { label: 'F5', keys: 'f5' }, { label: 'F11', keys: 'f11' }
];
const QUICK = [
  { label: 'Cambiar ventana', icon: AppWindow, keys: 'alt+tab' }, { label: 'Escritorio', icon: MonitorDown, keys: 'win+d' }, { label: 'Pausa', icon: Pause, keys: 'playpause' }, { label: 'Siguiente', icon: SkipForward, keys: 'nexttrack' },
  { label: 'Bajar', icon: Volume1, keys: 'volumedown' }, { label: 'Subir', icon: Volume2, keys: 'volumeup' }, { label: 'Silencio', icon: VolumeX, keys: 'mute' }, { label: 'Bloquear', icon: Lock, action: 'lock' }
];

const screens = ref([]);
const monitor = ref(0);
const src = ref('');
const error = ref('');
const full = ref(false);
const text = ref('');
const actions = ref([]);
const adding = ref(false);
const editing = ref(false);
const draft = reactive({ label: '', text: '' });
const image = ref(null);
const stage = ref(null);
// Clic en el mismo PC movería el mouse que se está usando.
const sameDevice = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

const choices = computed(() => {
  const list = screens.value.map((s, i) => ({ value: i, label: screens.value.length > 1 ? `Monitor ${i + 1}` : 'Monitor' }));
  return list.length > 1 ? [...list, { value: -1, label: 'Ambos' }] : list;
});
const currentLabel = computed(() => choices.value.find((c) => c.value === monitor.value)?.label || 'monitor');

// ---- Gestos: van en orden y juntos; si la red se demora, los movimientos viejos se saltan.
let pending = [];
let sending = false;
function send(ev) {
  const last = pending[pending.length - 1];
  if (ev.type === 'move' && last?.type === 'move') pending.pop();
  if (ev.type === 'scroll' && last?.type === 'scroll') { last.delta += ev.delta; } else pending.push({ monitor: monitor.value, ...ev });
  flush();
}
async function flush() {
  if (sending) return;
  sending = true;
  while (pending.length) {
    const events = pending;
    pending = [];
    try { await api('/api/remote/input', 'POST', { events }); } catch (e) { toast(e.message); }
  }
  sending = false;
}
const { view, zoom, resetZoom, cancel, on } = touchControl({ image, send, enabled: () => !sameDevice && !!src.value });
const rippleStyle = computed(() => {
  const r = stage.value.getBoundingClientRect();
  return { left: `${view.ripple.x - r.left}px`, top: `${view.ripple.y - r.top}px` };
});

// ---- Imagen: se pide la siguiente cuando llega la anterior; el servidor espera si nada cambió.
let run = 0;
async function loop() {
  const mine = ++run;
  let since = '';
  let shown = null;
  while (mine === run) {
    if (document.hidden) { await new Promise((r) => setTimeout(r, 400)); continue; }
    const m = monitor.value;
    if (shown !== m) since = '';
    const px = Math.round((stage.value?.clientWidth || 400) * Math.min(3, devicePixelRatio || 1) * Math.min(2, view.scale));
    try {
      const res = await fetch(`/api/remote/frame?monitor=${m}&w=${Math.min(1920, Math.max(640, px))}&q=${view.scale > 1 ? 65 : 50}&since=${since}&wait=900`, { credentials: 'same-origin' });
      if (mine !== run) break;
      if (res.status === 200) {
        const url = URL.createObjectURL(await res.blob());
        if (mine !== run || m !== monitor.value) { URL.revokeObjectURL(url); continue; }
        const old = src.value;
        src.value = url;
        if (old) setTimeout(() => URL.revokeObjectURL(old), 300);
        since = res.headers.get('X-Frame') || '';
        shown = m;
      } else if (res.status !== 204) throw new Error((await res.json().catch(() => ({}))).message || `Error ${res.status}`);
      error.value = '';
    } catch (e) {
      if (mine !== run) break;
      error.value = /fetch|network/i.test(e.message) ? 'Sin conexión con el PC, reintentando…' : e.message;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
function pick(m) { monitor.value = m; resetZoom(); try { localStorage.setItem('corvy_remote_monitor', m); } catch {} }

async function open() {
  try {
    const r = await api('/api/remote/screens');
    screens.value = r.screens;
    actions.value = r.actions;
    let saved = 0;
    try { saved = Number(localStorage.getItem('corvy_remote_monitor')) || 0; } catch {}
    monitor.value = choices.value.some((c) => c.value === saved) ? saved : 0;
  } catch (e) { error.value = e.message; }
  loop();
}
function close() { run++; cancel(); full.value = false; }
onActivated(open);
onDeactivated(close);
onUnmounted(() => { close(); if (src.value) URL.revokeObjectURL(src.value); });

const press = (keys) => { navigator.vibrate?.(8); send({ type: 'keys', keys }); };
function sendText(enter) {
  if (!text.value && !enter) return;
  send({ type: 'text', text: text.value, enter });
  text.value = '';
}
async function quick(q) {
  if (q.keys) return press(q.keys);
  try { toast((await api('/api/action', 'POST', { type: q.action })).message || 'Listo'); } catch (e) { toast(e.message); }
}

// ---- Acciones propias: el mismo pedido que se escribiría en el chat, a un toque.
async function saveActions(list) {
  try { actions.value = (await api('/api/remote/actions', 'POST', { actions: list })).actions; } catch (e) { toast(e.message); }
}
async function addAction() {
  await saveActions([...actions.value, { ...draft }]);
  draft.label = ''; draft.text = ''; adding.value = false;
}
const removeAction = (i) => saveActions(actions.value.filter((_, n) => n !== i));
async function runAction(a) {
  try { await api('/api/chat/send', 'POST', { value: a.text, attachments: [] }); toast(`Pedido enviado: ${a.label}`); } catch (e) { toast(e.message); }
}
</script>

<style scoped>
.remote-ripple { position: absolute; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 999px; border: 2px solid var(--col-2); pointer-events: none; animation: remote-ripple 0.45s ease-out forwards; }
.remote-ripple-right { border-color: var(--cool); border-style: dashed; }
@keyframes remote-ripple { from { transform: scale(0.35); opacity: 1; } to { transform: scale(1.25); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .remote-ripple { animation-duration: 0.01s; } }
</style>
