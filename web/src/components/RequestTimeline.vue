<template>
  <!-- Lo que hizo un pedido, en orden: comandos, capturas, archivos y consumo. Se puede devolver todo como estaba. -->
  <section class="mt-2.5 w-full max-w-full rounded-xl border border-border bg-surface/60 text-xs whitespace-normal" aria-label="Línea de tiempo del pedido">
    <button type="button" class="w-full flex items-center gap-2 min-h-11 px-3 bg-transparent border-0 text-left text-muted-foreground hover:text-foreground cursor-pointer" :aria-expanded="open" @click="open = !open">
      <ListTree class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate font-medium">{{ heading }}</span>
      <span v-if="item?.undone" class="shrink-0 px-1.5 py-0.5 rounded bg-soft text-primary text-2xs font-semibold">Deshecho</span>
      <ChevronDown class="size-3.5 shrink-0 transition-transform" :class="open && 'rotate-180'" aria-hidden="true" />
    </button>

    <div v-if="open" class="px-3 pb-3 flex flex-col gap-3">
      <p v-if="error" class="m-0 text-muted-foreground">{{ error }}</p>
      <template v-if="item">
        <ol ref="listEl" class="m-0 p-0 list-none pr-3 max-h-72 overflow-y-auto overscroll-contain flex flex-col">
          <li v-for="(s, i) in item.steps" :key="i" class="relative flex gap-2.5 pb-2.5 last:pb-0">
            <span v-if="i < item.steps.length - 1 || item.now" class="absolute left-[9px] top-5 bottom-0 w-px bg-border" aria-hidden="true"></span>
            <span class="relative z-10 grid place-items-center size-[19px] shrink-0 rounded-full bg-surface-2 border border-border text-primary"><component :is="kind(s).icon" class="size-2.5" aria-hidden="true" /></span>
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2">
                <span class="font-medium text-foreground">{{ kind(s).label }}<template v-if="s.count > 1"> ×{{ s.count }}</template></span>
                <span class="ml-auto shrink-0 tabular-nums text-2xs text-muted-foreground">{{ offset(s.t) }}</span>
              </div>
              <button v-if="s.type === 'screenshot' && s.path && !broken.has(s.path)" type="button" class="mt-1 block p-0 border border-border rounded-md overflow-hidden bg-transparent cursor-pointer" :aria-label="`Ver ${baseName(s.path)}`" @click="openFileViewer(s.path)">
                <img :src="inlineHref(s.path)" alt="" loading="lazy" class="block max-h-28 max-w-full" @error="broken.add(s.path)">
              </button>
              <div v-else-if="s.path" class="break-all text-muted-foreground" :title="s.path">{{ baseName(s.path) }}</div>
              <div v-else-if="s.text" class="break-all text-muted-foreground line-clamp-3" :class="MONO.has(s.type) && 'font-mono text-2xs'" :title="s.text">{{ s.text }}</div>
            </div>
          </li>
          <li v-if="item.now" class="flex items-center gap-2.5 pt-1">
            <span class="grid place-items-center size-[19px] shrink-0"><span class="size-2 rounded-full bg-primary motion-safe:animate-pulse"></span></span>
            <span class="min-w-0 truncate text-foreground">{{ item.now.status === 'queued' ? 'En cola' : [item.now.step || 'Pensando', item.now.detail].filter(Boolean).join(': ') }}</span>
          </li>
        </ol>
        <p v-if="!item.steps.length && !item.now" class="m-0 text-muted-foreground">Respondió sin usar herramientas.</p>

        <div v-if="item.changes.length" class="flex flex-col gap-1.5 pt-2.5 border-t border-border">
          <div class="font-medium text-foreground">{{ item.changes.length }} archivo{{ item.changes.length > 1 ? 's' : '' }} cambiado{{ item.changes.length > 1 ? 's' : '' }}</div>
          <ul class="m-0 p-0 list-none flex flex-col gap-1 max-h-32 overflow-y-auto">
            <li v-for="c in item.changes" :key="c.path" class="flex gap-2 text-muted-foreground" :title="c.path"><span class="shrink-0 w-16 text-2xs leading-5" :class="STATUS[c.status]?.tone">{{ STATUS[c.status]?.label || c.status }}</span><span class="min-w-0 break-all">{{ c.name }}</span></li>
          </ul>
          <p v-if="item.partial" class="m-0 text-2xs text-muted-foreground">Algunos cambios podrían no devolverse: archivos muy pesados o hechos antes de terminar la copia.</p>
          <p v-if="conflicts.length" class="m-0 text-2xs text-bad" role="alert">No toqué {{ conflicts.length }} porque cambiaron después: {{ conflicts.map(baseName).join(', ') }}.</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span class="min-w-0 flex-1 basis-40 text-2xs text-muted-foreground tabular-nums">{{ cost }}</span>
          <button v-if="conflicts.length" type="button" :class="[BTN, 'border-bad text-bad']" :disabled="busy" @click="restore(true)">Cambiarlos igual</button>
          <button v-if="item.changes.length && item.status !== 'running'" type="button" :class="[BTN, 'border-border-strong text-foreground']" :disabled="busy" @click="restore(false)">
            <component :is="item.undone ? Redo2 : Undo2" class="size-3.5" aria-hidden="true" />{{ busy ? 'Restaurando…' : item.undone ? 'Rehacer' : 'Deshacer este pedido' }}
          </button>
          <button v-if="item.now" type="button" :class="[BTN, confirming ? 'border-bad bg-bad text-background' : 'border-border-strong text-bad']" :disabled="busy" @click="stop"><Square class="size-2.5 fill-current" aria-hidden="true" />{{ confirming ? '¿Detener?' : 'Detener' }}</button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue';
import { Bot, Camera, ChevronDown, FilePen, FileText, Globe, ListTree, MousePointerClick, Redo2, Search, Sparkles, Square, Terminal, Undo2, Wrench } from 'lucide-vue-next';
import { baseName, inlineHref, openFileViewer } from '@/lib/fileViewer';
import { api, fmtMs, fmtTok, toast } from '@/store';

const props = defineProps({ id: { type: String, required: true }, live: { type: Boolean, default: false }, count: { type: Number, default: 0 }, startOpen: { type: Boolean, default: false } });

const KINDS = {
  command: { label: 'Comando', icon: Terminal }, browser: { label: 'Navegador', icon: Globe }, pc: { label: 'Control del PC', icon: MousePointerClick }, agent: { label: 'Ayudante', icon: Bot },
  edit: { label: 'Cambió un archivo', icon: FilePen }, read: { label: 'Leyó', icon: FileText }, screenshot: { label: 'Miró una imagen', icon: Camera }, search: { label: 'Buscó', icon: Search },
  model: { label: 'Modelo', icon: Sparkles }, note: { label: 'Nota', icon: FileText }, undo: { label: 'Deshacer', icon: Undo2 }, redo: { label: 'Rehacer', icon: Redo2 }
};
const STATUS = { created: { label: 'Nuevo', tone: 'text-ok' }, edited: { label: 'Editado', tone: 'text-primary' }, deleted: { label: 'Borrado', tone: 'text-bad' } };
const MONO = new Set(['command', 'browser', 'pc', 'agent']);
const BTN = 'inline-flex items-center gap-1.5 min-h-11 px-3 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-60';

const open = ref(props.startOpen);
const item = ref(null);
const error = ref('');
const busy = ref(false);
const conflicts = ref([]);
// Capturas borradas o fuera de las carpetas permitidas: se muestra solo el nombre.
const broken = reactive(new Set());
let lastMode = 'undo';
const confirming = ref(false);
const listEl = ref(null);
let timer = null;
let confirmTimer = null;

const kind = (s) => KINDS[s.type] || { label: s.tool || 'Herramienta', icon: Wrench };
const heading = computed(() => {
  const n = item.value?.steps.length ?? props.count;
  if (props.live) return n ? `Haciendo: ${n} paso${n > 1 ? 's' : ''}` : 'Ver en vivo lo que hace';
  return n ? `Lo que hizo: ${n} paso${n > 1 ? 's' : ''}` : 'Lo que hizo';
});
const offset = (t) => { const s = Math.max(0, Math.round((t - item.value.startedAt) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const cost = computed(() => {
  const u = item.value.usage;
  return [u.models.join(', ') || item.value.engine, u.in + u.out ? `${fmtTok(u.in)} leídos · ${fmtTok(u.out)} escritos` : '', fmtMs(item.value.ms)].filter(Boolean).join(' · ');
});

async function load() {
  try {
    const atEnd = !listEl.value || listEl.value.scrollHeight - listEl.value.scrollTop - listEl.value.clientHeight < 40;
    item.value = (await api(`/api/requests/item?id=${encodeURIComponent(props.id)}`)).item;
    error.value = '';
    if (props.live && atEnd) nextTick(() => listEl.value?.scrollTo({ top: listEl.value.scrollHeight }));
  } catch (e) { if (!item.value) error.value = e.message; }
}
function schedule() {
  clearInterval(timer);
  // Al terminar, la lista de archivos cambiados tarda un poco más que la respuesta.
  if (open.value && (props.live || item.value?.status === 'running')) timer = setInterval(() => { if (!document.hidden) load(); }, 2000);
}
watch([open, () => props.live, () => props.id], () => { if (open.value) load(); schedule(); }, { immediate: true });
watch(() => item.value?.status, schedule);

async function restore(force) {
  busy.value = true;
  try {
    // «Cambiarlos igual» repite lo último sobre los archivos que quedaron sin tocar.
    if (!force) lastMode = item.value.undone ? 'redo' : 'undo';
    const r = await api('/api/requests', 'POST', { action: lastMode, id: props.id, force });
    conflicts.value = r.conflicts || [];
    if (r.item) item.value = r.item;
    toast(r.message);
  } catch (e) { toast(e.message); } finally { busy.value = false; }
}

async function stop() {
  clearTimeout(confirmTimer);
  if (!confirming.value) { confirming.value = true; confirmTimer = setTimeout(() => { confirming.value = false; }, 4000); return; }
  confirming.value = false;
  busy.value = true;
  try { toast((await api('/api/activity/stop', 'POST', { id: props.id })).message); load(); } catch (e) { toast(e.message); } finally { busy.value = false; }
}

onUnmounted(() => { clearInterval(timer); clearTimeout(confirmTimer); });
</script>
