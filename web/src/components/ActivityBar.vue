<template>
  <section v-if="items.length" class="relative z-20 shrink-0 bg-surface-2 border-b border-border" aria-label="Actividad de Corvy">
    <button
      type="button"
      class="w-full min-h-11 flex items-center gap-2 md:gap-3 px-3 md:px-6 py-1 bg-transparent border-0 text-left text-foreground cursor-pointer"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="w-2 h-2 rounded-full shrink-0" :class="dotClass(main)" aria-hidden="true"></span>
      <span class="min-w-0 flex-1 truncate text-sm">
        <span class="font-semibold">{{ main.step }}</span>
        <span class="text-muted-foreground"> · {{ stateText(main) }}</span>
      </span>
      <span v-if="main.pct !== null" class="font-mono tabular-nums text-sm font-semibold text-primary shrink-0">{{ main.pct }}%</span>
      <span class="hidden sm:inline font-mono tabular-nums text-xs text-muted-foreground shrink-0">{{ clock(main.elapsedSec) }}</span>
      <span v-if="extraCount" class="text-xs text-muted-foreground shrink-0">+{{ extraCount }}</span>
      <ChevronDown class="size-4 shrink-0 text-primary transition-transform" :class="open && 'rotate-180'" aria-hidden="true" />
    </button>

    <Bar :item="main" :label="`Avance de ${main.title}`" />

    <!-- Flota sobre el contenido para no empujar el chat al abrirse -->
    <ul v-if="open" class="absolute inset-x-0 top-full m-0 list-none px-3 md:px-6 py-2 flex flex-col gap-2 max-h-[45dvh] overflow-y-auto overscroll-contain bg-surface-2 border-b border-border shadow-2xl">
      <li v-for="it in items" :key="it.id" class="rounded-sm bg-surface border border-border overflow-hidden">
        <div class="px-3 py-2 flex flex-wrap items-start gap-2">
          <div class="min-w-0 flex-1 basis-36">
            <p class="m-0 text-sm font-semibold truncate text-foreground">{{ it.title }}</p>
            <p v-if="it.status === 'running'" class="m-0 mt-0.5 text-xs truncate text-muted-foreground">
              {{ it.step }}<template v-if="it.detail">: {{ it.detail }}</template>
            </p>
            <p class="m-0 mt-0.5 text-xs" :class="it.state === 'stalled' ? 'text-bad' : 'text-muted-foreground'">
              {{ stateText(it) }}<template v-if="it.status === 'running'"> · lleva {{ clock(it.elapsedSec) }}</template>
            </p>
          </div>
          <div class="shrink-0 flex items-center gap-1.5">
            <button v-if="hasSteps(it)" type="button" class="min-h-9 px-2.5 rounded-sm border border-border bg-transparent text-xs text-foreground cursor-pointer" :aria-expanded="shown === it.id" @click="shown = shown === it.id ? '' : it.id">Pasos</button>
            <button v-if="it.chatId" type="button" class="min-h-9 px-2.5 rounded-sm border border-border bg-transparent text-xs text-foreground cursor-pointer" @click="openChat(it.chatId)">Abrir</button>
            <button
              v-if="it.canStop"
              type="button"
              class="min-h-9 px-2.5 rounded-sm border text-xs font-medium cursor-pointer"
              :class="confirming === it.id ? 'bg-bad border-bad text-[oklch(18%_0.03_25)]' : 'bg-transparent border-border-strong text-bad'"
              :disabled="stopping === it.id"
              @click="stop(it)"
            >{{ stopLabel(it) }}</button>
          </div>
        </div>
        <div v-if="shown === it.id" class="px-3 pb-3"><RequestTimeline :id="it.id" live start-open /></div>
        <Bar v-if="it.status === 'running'" :item="it" :label="`Avance de ${it.title}`" />
      </li>
    </ul>
  </section>
</template>

<script setup>
import { computed, h, onUnmounted, ref } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { api, store, toast } from '@/store';
import RequestTimeline from '@/components/RequestTimeline.vue';

const open = ref(false);
const shown = ref('');
const hasSteps = (it) => it.chatId && it.status === 'running';
const confirming = ref('');
const stopping = ref('');
let confirmTimer = null;

const items = computed(() => store.activity?.items || []);
const main = computed(() => items.value[0]);
const extraCount = computed(() => Math.max(0, items.value.length - 1));

const clock = (sec) => {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

function stateText(it) {
  if (store.activityOffline) return 'sin conexión con Corvy, reconectando';
  if (it.state === 'queued') return it.queuePos ? `en cola, turno ${it.queuePos}` : 'en cola';
  if (it.state === 'stalled') return `puede estar trabado, sin señales hace ${clock(it.idleSec)}`;
  if (it.state === 'quiet') return `sigue en curso, sin novedades hace ${clock(it.idleSec)}`;
  return 'funcionando';
}

const dotClass = (it) => (store.activityOffline || it.state === 'stalled'
  ? 'bg-bad'
  : it.state === 'quiet' ? 'bg-cool' : it.state === 'queued' ? 'bg-muted-foreground' : 'bg-ok activity-pulse');

const stopLabel = (it) => {
  if (stopping.value === it.id) return 'Deteniendo…';
  if (it.status === 'queued') return confirming.value === it.id ? '¿Quitar?' : 'Quitar';
  return confirming.value === it.id ? '¿Detener?' : 'Detener';
};

function openChat(id) {
  store.chatOpenId = id;
  store.tab = 'chat';
  open.value = false;
}

async function stop(it) {
  if (confirming.value !== it.id) {
    confirming.value = it.id;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => { confirming.value = ''; }, 4000);
    return;
  }
  clearTimeout(confirmTimer);
  confirming.value = '';
  stopping.value = it.id;
  try {
    const r = await api('/api/activity/stop', 'POST', { id: it.id });
    toast(r.message);
  } catch (e) {
    toast(e.message);
  } finally {
    stopping.value = '';
  }
}

onUnmounted(() => clearTimeout(confirmTimer));

// Con porcentaje real muestra el avance; sin él, una franja en movimiento (no inventa un número).
const Bar = (props) => {
  const { item, label } = props;
  const known = item.pct !== null && item.pct !== undefined;
  const color = store.activityOffline || item.state === 'stalled' ? 'var(--bad)' : item.state === 'quiet' ? 'var(--cool)' : 'var(--col-2)';
  const moving = !known && item.status === 'running' && item.state !== 'stalled' && !store.activityOffline;
  return h('div', {
    class: 'activity-track',
    role: 'progressbar',
    'aria-label': label,
    'aria-valuemin': known ? 0 : undefined,
    'aria-valuemax': known ? 100 : undefined,
    'aria-valuenow': known ? item.pct : undefined,
    'aria-valuetext': known ? `${item.pct}%` : stateText(item)
  }, [h('div', {
    class: ['activity-fill', moving ? 'activity-sweep' : ''],
    style: { width: known ? `${item.pct}%` : moving ? '32%' : item.status === 'queued' ? '0%' : '100%', background: color }
  })]);
};
Bar.props = ['item', 'label'];
</script>

<!-- Sin scoped: el relleno lo crea el componente funcional Bar, que no recibe el atributo de alcance. -->
<style>
.activity-track {
  position: relative;
  height: 3px;
  overflow: hidden;
  background: var(--border-subtle);
}
.activity-fill {
  height: 100%;
  transition: width 0.6s ease-out, background-color 0.3s;
}
.activity-sweep {
  position: absolute;
  animation: activity-sweep 1.5s ease-in-out infinite;
}
.activity-pulse {
  animation: activity-pulse 1.6s ease-in-out infinite;
}
@keyframes activity-sweep {
  from { left: -32%; }
  to { left: 100%; }
}
@keyframes activity-pulse {
  50% { opacity: 0.35; }
}
@media (prefers-reduced-motion: reduce) {
  .activity-sweep { animation: none; left: 0; width: 100% !important; opacity: 0.6; }
  .activity-pulse { animation: none; }
}
</style>
