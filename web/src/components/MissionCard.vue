<template>
  <div v-if="m" class="mt-1 mb-2.5 rounded-xl border border-border/90 bg-surface/95 overflow-hidden whitespace-normal">
    <!-- Cabecera compacta estilo checklist de Antigravity -->
    <button
      type="button"
      class="w-full px-3.5 py-2.5 bg-transparent border-0 flex items-center justify-between gap-2.5 text-left cursor-pointer hover:bg-surface-2/50 transition-colors"
      @click="collapsed = !collapsed"
    >
      <div class="min-w-0 flex items-center gap-2 flex-1">
        <span class="shrink-0 w-4 h-4 grid place-items-center rounded-full" :class="headerIconTone">
          <Check v-if="m.status === 'done'" class="size-3" aria-hidden="true" />
          <span v-else-if="m.status === 'running'" class="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin"></span>
          <span v-else-if="m.status === 'paused'" class="text-[9px] leading-none font-bold">⏸</span>
          <span v-else-if="m.status === 'failed'" class="text-[10px] leading-none font-bold">!</span>
          <ListChecks v-else class="size-3" aria-hidden="true" />
        </span>
        <span class="min-w-0 truncate text-xs font-semibold text-foreground">{{ m.title }}</span>
        <span class="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium" :class="statusTone">{{ statusText }}</span>
      </div>
      <div class="shrink-0 flex items-center gap-2 text-muted-foreground">
        <span class="font-mono text-[11px] tabular-nums">{{ doneCount }}/{{ m.steps.length }}</span>
        <ChevronDown class="size-3.5 transition-transform duration-200" :class="collapsed ? '-rotate-90' : ''" aria-hidden="true" />
      </div>
    </button>

    <!-- Barra de progreso sutil de 2px -->
    <div class="w-full h-0.5 bg-muted/80 overflow-hidden">
      <div class="h-full transition-all duration-300" :class="progressTone" :style="{ width: `${progressPct}%` }"></div>
    </div>

    <div v-show="!collapsed" class="flex flex-col">
      <!-- Motivo de pausa / recuperación -->
      <div v-if="m.status === 'paused' && m.pauseReason" class="mx-3 mt-2.5 px-2.5 py-2 rounded-lg border border-warn/40 bg-warn/10 text-xs text-foreground leading-snug">
        <span class="font-semibold">En pausa:</span> {{ m.pauseReason }}
      </div>

      <!-- Informe de entrega: Hecho / Cómo probarlo / Falta / Siguiente paso (o Bloqueo / Qué necesito de ti) -->
      <div v-if="m.summary && m.status !== 'running'" class="mx-3 mt-2.5 px-2.5 py-2 rounded-lg border border-border/70 bg-surface-2/40 text-xs text-foreground leading-relaxed whitespace-pre-wrap break-words" data-testid="mission-report">
        <template v-for="(line, i) in reportLines" :key="i">
          <div><b v-if="line.label">{{ line.label }}</b>{{ line.text }}</div>
        </template>
      </div>
      <div v-if="metricsText" class="mx-3 mt-1.5 text-[10px] text-muted-foreground font-mono tabular-nums">{{ metricsText }}</div>

      <button
        type="button"
        class="mx-3 mt-1.5 self-start p-0 bg-transparent border-0 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer flex items-center gap-1"
        :aria-expanded="showSteps"
        @click="stepsOpen = !stepsOpen"
      >
        <ChevronDown class="size-3 transition-transform duration-150" :class="showSteps ? '' : '-rotate-90'" aria-hidden="true" />
        {{ showSteps ? 'Ocultar detalle por paso' : `Ver detalle por paso (${m.steps.length})` }}
      </button>

      <!-- Lista plana de pasos (estilo checklist limpio) -->
      <div v-show="showSteps" class="divide-y divide-border/50 px-1.5 py-1">
        <div v-for="(s, i) in m.steps" :key="s.id" class="px-2 py-2 rounded-lg transition-colors" :class="stepRowBg(s)">
          <div class="flex items-start gap-2.5">
            <span class="w-4 h-4 mt-0.5 shrink-0 grid place-items-center rounded-full text-[10px] font-mono font-semibold" :class="stepIconTone(s)">
              <Check v-if="s.status === 'done'" class="size-2.5" aria-hidden="true" />
              <span v-else-if="s.status === 'running'" class="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin"></span>
              <span v-else-if="s.status === 'skipped'">↷</span>
              <span v-else-if="s.status === 'paused'">⏸</span>
              <span v-else-if="s.status === 'failed'">!</span>
              <span v-else class="w-1.5 h-1.5 rounded-full bg-current opacity-40"></span>
            </span>

            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs leading-snug break-words" :class="stepTitleTone(s)">
                  {{ s.title }}
                </span>
                <div class="shrink-0 flex items-center gap-1.5">
                  <span v-if="s.owner && s.owner !== 'corvy'" class="px-1.5 py-0.5 rounded bg-surface-2 border border-border/70 text-[10px] text-muted-foreground font-mono">
                    {{ ownerLabel(s.owner) }}
                  </span>
                  <span v-if="s.role && s.role !== 'code'" class="px-1.5 py-0.5 rounded bg-surface-2 border border-border/70 text-[10px] text-muted-foreground" :title="`Rol del paso: ${roleLabel(s.role)}`">
                    {{ roleLabel(s.role) }}
                  </span>
                  <span v-if="s.attempts > 1" class="px-1.5 py-0.5 rounded bg-muted text-[10px] text-muted-foreground font-mono">
                    #{{ s.attempts }}
                  </span>
                  <span v-if="s.ms > 0" class="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {{ formatMs(s.ms) }}
                  </span>
                  <button
                    v-if="s.output && s.status !== 'pending'"
                    type="button"
                    class="p-0.5 bg-transparent border-0 text-muted-foreground hover:text-foreground cursor-pointer"
                    :aria-label="isStepOpen(s) ? 'Ocultar resultado' : 'Ver resultado'"
                    @click="toggleStep(s.id)"
                  >
                    <ChevronDown class="size-3.5 transition-transform duration-150" :class="isStepOpen(s) ? '' : '-rotate-90'" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div v-if="s.output && s.status !== 'pending' && isStepOpen(s)" class="mt-1.5 text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap break-words pl-0.5">
                {{ s.output }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Calificación de la misión: 👍 guarda el plan como plantilla; 👎 queda en feedback para medir -->
      <div v-if="m.status === 'done' || m.status === 'failed' || m.status === 'cancelled'" class="flex items-center justify-end gap-1.5 px-3 py-2 border-t border-border/60">
        <span class="text-[11px] text-muted-foreground mr-auto">{{ m.rating ? (m.rating === 'up' ? 'Te sirvió: guardé el plan como plantilla.' : 'Anotado: no te sirvió.') : '¿Te sirvió?' }}</span>
        <button
          type="button"
          :disabled="busy"
          class="min-h-7 px-2 rounded-lg border text-xs cursor-pointer disabled:opacity-50"
          :class="m.rating === 'up' ? 'border-primary bg-primary/15' : 'border-border bg-surface hover:border-border-strong'"
          aria-label="Me sirvió"
          @click="rate('up')"
        >👍</button>
        <button
          type="button"
          :disabled="busy"
          class="min-h-7 px-2 rounded-lg border text-xs cursor-pointer disabled:opacity-50"
          :class="m.rating === 'down' ? 'border-bad bg-bad/15' : 'border-border bg-surface hover:border-border-strong'"
          aria-label="No me sirvió"
          @click="rate('down')"
        >👎</button>
      </div>

      <!-- Controles cuando corre, espera aprobación, está pausado o falló un paso -->
      <div v-if="m.status === 'running' || m.status === 'waiting_approval' || m.status === 'paused' || m.status === 'failed'" class="flex flex-wrap items-center justify-end gap-1.5 px-3 py-2 border-t border-border/60 bg-surface-2/30">
        <button
          v-if="m.status === 'running'"
          type="button"
          :disabled="busy"
          class="min-h-7 px-2.5 rounded-lg border border-border bg-surface text-foreground text-2xs font-medium cursor-pointer hover:border-border-strong disabled:opacity-50"
          @click="act('pause')"
        >Pausar</button>
        <button
          v-if="m.status === 'waiting_approval'"
          type="button"
          :disabled="busy"
          class="min-h-7 px-3 rounded-lg border-0 bg-primary text-primary-foreground text-2xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
          @click="act('approve')"
        >Aprobar y continuar</button>
        <button
          v-if="m.status === 'paused'"
          type="button"
          :disabled="busy"
          class="min-h-7 px-3 rounded-lg border-0 bg-primary text-primary-foreground text-2xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
          @click="act('resume')"
        >Reanudar</button>
        <button
          v-if="m.status === 'failed'"
          type="button"
          :disabled="busy"
          class="min-h-7 px-3 rounded-lg border-0 bg-primary text-primary-foreground text-2xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
          @click="act('retry')"
        >Reintentar</button>
        <button
          v-if="m.status !== 'running'"
          type="button"
          :disabled="busy"
          class="min-h-7 px-2.5 rounded-lg border border-border bg-surface text-foreground text-2xs font-medium cursor-pointer hover:border-border-strong disabled:opacity-50"
          @click="act('skip')"
        >Saltar</button>
        <button
          type="button"
          :disabled="busy"
          class="min-h-7 px-2.5 rounded-lg border border-border bg-transparent text-muted-foreground text-2xs cursor-pointer hover:text-foreground disabled:opacity-50"
          @click="act('cancel')"
        >Cancelar</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api, toast } from '@/store';
import { Check, ChevronDown, ListChecks } from 'lucide-vue-next';

const props = defineProps({
  mission: { type: Object, default: null },
  missionId: { type: String, default: '' }
});

const localMission = ref(props.mission || null);
const collapsed = ref(false);
const stepsOpen = ref(null);
const openSteps = ref({});
const busy = ref(false);
let timer = null;

watch(() => props.mission, (v) => { if (v) localMission.value = v; });
watch(() => props.missionId, (id) => { if (id && localMission.value?.id !== id) fetchMission(); });

const m = computed(() => localMission.value);
const doneCount = computed(() => (m.value?.steps || []).filter((s) => s.status === 'done' || s.status === 'skipped').length);
const progressPct = computed(() => {
  const tot = m.value?.steps?.length || 1;
  return Math.round((doneCount.value / tot) * 100);
});

// Con informe, el detalle por paso queda plegado; mientras corre (o sin informe) se ve la lista.
const showSteps = computed(() => (stepsOpen.value === null ? !(m.value?.summary && m.value?.status !== 'running') : stepsOpen.value));

const reportLines = computed(() => String(m.value?.summary || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => {
  const mm = l.match(/^\s*\*\*([^*]+)\*\*\s*(.*)$/);
  return mm ? { label: `${mm[1].trim()} `, text: mm[2] } : { label: '', text: l };
}));

const metricsText = computed(() => {
  const mt = m.value?.metrics;
  if (!mt || !m.value || m.value.status === 'running') return '';
  const parts = [];
  if (mt.tokens) parts.push(`${mt.tokensEstimated ? '~' : ''}${Number(mt.tokens).toLocaleString('es-CL')} tokens`);
  if (mt.calls) parts.push(`${mt.calls} llamadas`);
  if (m.value.rounds) parts.push(`${m.value.rounds} ${m.value.rounds === 1 ? 'ronda' : 'rondas'} de revisión`);
  if (mt.ms) parts.push(formatMs(mt.ms));
  return parts.join(' · ');
});

const statusText = computed(() => ({
  pending: 'En cola',
  running: 'En curso',
  paused: 'Pausado',
  waiting_approval: 'Aprobación',
  done: 'Listo',
  failed: 'Error',
  cancelled: 'Cancelado'
}[m.value?.status] || m.value?.status || ''));

const statusTone = computed(() => {
  const st = m.value?.status;
  if (st === 'done') return 'bg-muted/80 text-muted-foreground';
  if (st === 'waiting_approval' || st === 'running') return 'bg-soft text-primary';
  if (st === 'paused') return 'bg-warn/15 text-warn';
  if (st === 'failed') return 'bg-bad/15 text-bad';
  return 'bg-muted text-muted-foreground';
});

const headerIconTone = computed(() => {
  const st = m.value?.status;
  if (st === 'done') return 'bg-primary/15 text-primary';
  if (st === 'running' || st === 'waiting_approval') return 'bg-soft text-primary';
  if (st === 'paused') return 'bg-warn/15 text-warn';
  if (st === 'failed') return 'bg-bad/15 text-bad';
  return 'bg-muted text-muted-foreground';
});

const progressTone = computed(() => {
  const st = m.value?.status;
  if (st === 'paused') return 'bg-warn';
  if (st === 'failed') return 'bg-bad';
  return 'bg-primary';
});

function ownerLabel(o) {
  return ({
    secret: 'Secret', inspector: 'Inspector', archi: 'Archi',
    hunter: 'Hunter', office: 'Office', pixel: 'Pixel', modeler: 'Modeler', editor: 'Editor',
    watch: 'Watch', ask: 'Rápido', corvy: 'Corvy'
  })[o] || o;
}

function roleLabel(r) {
  return ({ plan: 'Planificar', architecture: 'Arquitectura', review: 'Revisión', docs: 'Documentos', code: 'Código' })[r] || r;
}

function formatMs(ms) {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m${sec % 60 ? `${sec % 60}s` : ''}`;
}

function stepRowBg(s) {
  if (s.status === 'running') return 'bg-soft/35';
  if (s.status === 'paused') return 'bg-warn/5';
  if (s.status === 'failed') return 'bg-bad/5';
  return '';
}

function stepTitleTone(s) {
  if (s.status === 'running') return 'font-semibold text-foreground';
  if (s.status === 'done') return 'text-foreground/90';
  if (s.status === 'skipped') return 'text-muted-foreground line-through';
  if (s.status === 'failed' || s.status === 'paused') return 'font-medium text-foreground';
  return 'text-muted-foreground';
}

function stepIconTone(s) {
  if (s.status === 'done') return 'bg-primary/15 text-primary';
  if (s.status === 'running' || s.status === 'waiting_approval') return 'bg-soft text-primary';
  if (s.status === 'paused') return 'bg-warn/15 text-warn';
  if (s.status === 'failed') return 'bg-bad/15 text-bad';
  return 'border border-border text-muted-foreground';
}

function isStepOpen(s) {
  if (openSteps.value[s.id] !== undefined) return openSteps.value[s.id];
  return s.status === 'failed' || s.status === 'paused';
}

function toggleStep(id) {
  openSteps.value = { ...openSteps.value, [id]: !openSteps.value[id] };
}

async function fetchMission() {
  const id = props.missionId || localMission.value?.id;
  if (!id) return;
  try {
    const r = await api(`/api/missions?id=${encodeURIComponent(id)}`);
    if (r?.mission) localMission.value = r.mission;
  } catch {}
}

async function act(action) {
  const id = localMission.value?.id || props.missionId;
  if (!id) return;
  busy.value = true;
  try {
    const r = await api('/api/missions', 'POST', { action, id });
    if (r?.mission) localMission.value = r.mission;
    if (action === 'approve' || action === 'resume' || action === 'retry' || action === 'skip') startPolling();
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}

async function rate(rating) {
  const id = localMission.value?.id || props.missionId;
  if (!id) return;
  busy.value = true;
  try {
    const r = await api('/api/missions', 'POST', { action: 'rate', id, rating: localMission.value?.rating === rating ? null : rating });
    if (r?.mission) localMission.value = r.mission;
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}

function startPolling() {
  if (timer) clearInterval(timer);
  timer = setInterval(async () => {
    await fetchMission();
    const st = localMission.value?.status;
    if (st && st !== 'running' && st !== 'pending') {
      clearInterval(timer);
      timer = null;
    }
  }, 2200);
}

onMounted(async () => {
  if (!localMission.value && props.missionId) await fetchMission();
  const st = localMission.value?.status;
  if (st === 'running' || st === 'pending') startPolling();
});
onUnmounted(() => { if (timer) clearInterval(timer); });
</script>
