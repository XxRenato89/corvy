<template>
  <div v-if="m" class="mt-1 mb-2.5 p-3.5 sm:p-4 rounded-xl border border-border bg-surface flex flex-col gap-3 whitespace-normal">
    <div class="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-border/70">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="eyebrow">Plan de ejecución</span>
          <span class="px-2 py-0.5 rounded-md text-2xs font-semibold" :class="statusTone">{{ statusText }}</span>
        </div>
        <h4 class="m-0 mt-1 text-sm font-semibold text-foreground leading-snug break-words">{{ m.title }}</h4>
      </div>
      <span class="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{{ doneCount }}/{{ m.steps.length }} pasos</span>
    </div>

    <!-- Barra de progreso -->
    <div class="w-full h-1.5 rounded bg-muted overflow-hidden">
      <div class="h-full bg-primary transition-all duration-300" :style="{ width: `${progressPct}%` }"></div>
    </div>

    <!-- Lista de pasos -->
    <div class="flex flex-col gap-1.5">
      <div
        v-for="(s, i) in m.steps"
        :key="s.id"
        class="p-2.5 rounded-lg border transition-colors"
        :class="stepBorder(s)"
      >
        <div class="flex items-start gap-2.5">
          <span class="w-5 h-5 mt-0.5 shrink-0 grid place-items-center rounded text-2xs font-mono font-semibold" :class="stepIconTone(s)">
            <Check v-if="s.status === 'done'" class="size-3.5" aria-hidden="true" />
            <span v-else-if="s.status === 'running'" class="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin"></span>
            <span v-else-if="s.status === 'skipped'">↷</span>
            <span v-else-if="s.status === 'failed'">!</span>
            <span v-else>{{ i + 1 }}</span>
          </span>
          <div class="flex-1 min-w-0 flex flex-col gap-1">
            <span class="text-xs font-medium text-foreground leading-snug break-words">{{ s.title }}</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-surface-2 border border-border text-2xs text-muted-foreground font-mono">
                {{ ownerLabel(s.owner) }}
              </span>
              <span v-if="s.model && s.model !== ownerLabel(s.owner)" class="max-w-full truncate px-2 py-0.5 rounded bg-soft/60 border border-border text-2xs text-primary font-mono">
                {{ s.model }}
              </span>
            </div>
          </div>
        </div>
        <p v-if="s.output && s.status !== 'pending'" class="m-0 mt-1.5 pl-0 sm:pl-7 text-2xs text-muted-foreground line-clamp-3 whitespace-pre-wrap break-words">{{ s.output }}</p>
      </div>
    </div>

    <!-- Controles cuando espera aprobación o falló un paso -->
    <div v-if="m.status === 'waiting_approval' || m.status === 'failed'" class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border/70">
      <button
        v-if="m.status === 'waiting_approval'"
        type="button"
        :disabled="busy"
        class="min-h-8 px-3.5 rounded-lg border-0 bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
        @click="act('approve')"
      >Aprobar y continuar</button>
      <button
        v-if="m.status === 'failed'"
        type="button"
        :disabled="busy"
        class="min-h-8 px-3.5 rounded-lg border-0 bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
        @click="act('retry')"
      >Reintentar paso</button>
      <button
        type="button"
        :disabled="busy"
        class="min-h-8 px-3 rounded-lg border border-border bg-surface-2 text-foreground text-xs font-medium cursor-pointer hover:border-border-strong disabled:opacity-50"
        @click="act('skip')"
      >Saltar paso</button>
      <button
        type="button"
        :disabled="busy"
        class="min-h-8 px-3 rounded-lg border border-border bg-transparent text-muted-foreground text-xs cursor-pointer hover:text-foreground disabled:opacity-50"
        @click="act('cancel')"
      >Cancelar</button>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api, toast } from '@/store';
import { Check } from 'lucide-vue-next';

const props = defineProps({
  mission: { type: Object, default: null },
  missionId: { type: String, default: '' }
});

const localMission = ref(props.mission || null);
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

const statusText = computed(() => ({
  pending: 'En cola',
  running: 'Ejecutando',
  waiting_approval: 'Esperando aprobación',
  done: 'Completado',
  failed: 'Paso fallido',
  cancelled: 'Cancelado'
}[m.value?.status] || m.value?.status || ''));

const statusTone = computed(() => {
  const st = m.value?.status;
  if (st === 'done') return 'bg-muted text-foreground';
  if (st === 'waiting_approval' || st === 'running') return 'bg-soft text-primary';
  if (st === 'failed') return 'bg-bad/15 text-bad';
  return 'bg-muted text-muted-foreground';
});

function ownerLabel(o) {
  return ({
    secret: 'Secret Corvy', inspector: 'Inspector Corvy', archi: 'Archi Corvy',
    hunter: 'Hunter Corvy', office: 'Office Corvy', pixel: 'Pixel Corvy',
    watch: 'Watch Corvy', ask: 'Modelo rápido', corvy: 'Corvy'
  })[o] || o;
}

function stepBorder(s) {
  if (s.status === 'running' || s.status === 'waiting_approval') return 'border-primary/60 bg-soft/40';
  if (s.status === 'failed') return 'border-bad/50 bg-bad/5';
  return 'border-border bg-surface-2/40';
}

function stepIconTone(s) {
  if (s.status === 'done') return 'bg-primary text-primary-foreground';
  if (s.status === 'running' || s.status === 'waiting_approval') return 'bg-soft text-primary';
  if (s.status === 'failed') return 'bg-bad/15 text-bad';
  return 'bg-muted text-muted-foreground';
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
    if (action === 'approve' || action === 'retry' || action === 'skip') startPolling();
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
