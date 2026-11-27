<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Subnavegación móvil (.m-subnav de v1.html) -->
    <div class="md:hidden flex gap-1.5 overflow-x-auto pb-0.5">
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'hub'"
      >Hub</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-primary bg-soft text-primary text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'cuota'"
      >Uso de IA</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'consola'"
      >Consola</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="openMobileModal()"
      >Conexión</button>
    </div>

    <!-- Cabecera escritorio (.screen-head de v1.html) -->
    <div class="hidden md:flex flex-wrap items-center justify-between gap-3">
      <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
        Uso y cuotas de IA
      </h2>
      <div class="flex items-center gap-2.5">
        <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ activeLabel }}</span>
        <button
          type="button"
          class="min-h-9 px-3.5 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium cursor-pointer hover:border-border-strong"
          :disabled="quotaLoading"
          @click="loadQuota(true)"
        >
          {{ quotaLoading ? 'Actualizando…' : 'Actualizar cuota' }}
        </button>
      </div>
    </div>

    <!-- Resumen superior Console (Móvil: .phone-card con .m-hero-stat + .m-kpi-row · Escritorio: .grid-2) -->
    <div class="md:hidden p-3.5 bg-surface text-foreground border border-border rounded-lg">
      <div class="flex items-baseline justify-between gap-3 mb-2.5">
        <div>
          <div class="text-xs text-muted-foreground">
            {{ lowestBucket ? `Cuota más baja · ${lowestBucket.label}` : 'Cuota disponible' }}
          </div>
          <div class="font-display text-hero font-medium leading-none tabular-nums mt-0.5">
            {{ lowestBucket ? `${lowestBucket.pct}%` : '—' }}
          </div>
        </div>
        <button
          type="button"
          class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface-2 text-xs font-mono tabular-nums text-cool cursor-pointer"
          :disabled="quotaLoading"
          @click="loadQuota(true)"
        >{{ quotaLoading ? 'Leyendo…' : 'Actualizar' }}</button>
      </div>
      <div class="grid grid-cols-3 gap-2 pt-2.5 border-t border-border">
        <div class="flex flex-col gap-0.5 min-w-0">
          <span class="text-xs text-muted-foreground">Modelo</span>
          <span class="text-ui font-semibold truncate">{{ activeLabel }}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          <span class="text-xs text-muted-foreground">Sesiones tibias</span>
          <span class="text-sm font-semibold tabular-nums">{{ warmSet.size }}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          <span class="text-xs text-muted-foreground">Pedidos hoy</span>
          <span class="text-sm font-semibold tabular-nums">{{ todayStats.calls }} · {{ fmtTok(todayStats.tokens) }}</span>
        </div>
      </div>
    </div>

    <div class="hidden md:grid grid-cols-2 gap-4">
      <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h3 class="m-0 text-base font-semibold">Cuota más baja en ventana actual</h3>
          <span
            class="tabular-nums text-ui"
            :style="{ color: lowestBucket ? ringColor(lowestBucket.pct) : 'var(--ok)' }"
          >{{ lowestBucket ? (lowestBucket.pct <= 15 ? 'Crítica' : lowestBucket.pct <= 35 ? 'Atención' : 'Saludable') : 'agy /usage' }}</span>
        </div>
        <div class="font-display tabular-nums text-h1 font-semibold tracking-heading leading-heading">
          {{ lowestBucket ? `${lowestBucket.pct}%` : (quotaLoading ? '…' : '—') }}
        </div>
        <div class="mt-1 text-ui text-muted-foreground">
          {{ lowestBucket ? `${groupLabel(lowestBucket.group)} · ${bucketLabel(lowestBucket.label)}${lowestBucket.resetIn ? ` (vuelve en ${lowestBucket.resetIn})` : ''}` : 'Consultando cuotas · 0 tokens' }}
        </div>
      </div>

      <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h3 class="m-0 text-base font-semibold">Modelo activo y actividad de hoy</h3>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">
            {{ warmSet.size }} {{ warmSet.size === 1 ? 'sesión tibia' : 'sesiones tibias' }}
          </span>
        </div>
        <div class="font-display tabular-nums text-2xl font-semibold tracking-title leading-[1.15] truncate">
          {{ activeLabel }}
        </div>
        <div class="mt-1 text-ui text-muted-foreground tabular-nums">
          Hoy: {{ todayStats.calls }} pedidos · {{ fmtTok(todayStats.tokens) }} tokens · {{ brain.routines.length }} rutinas
        </div>
      </div>
    </div>

    <!-- CUOTAS REALES POR GRUPO Y BUCKET (Antigravity y Claude) -->
    <section
      class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg"
      aria-label="Uso restante por modelo"
    >
      <div class="flex items-center justify-between gap-3 mb-3">
        <div>
          <h3 class="m-0 text-sm md:text-base font-semibold">Cuotas por familia de modelos</h3>
          <div class="text-xs text-muted-foreground tabular-nums">
            {{ quotaLoading ? 'Consultando cuotas…' : (quota?.updatedAt ? `${quota.groups?.some((g) => g.name === 'Claude Code') ? 'agy + claude' : 'agy'} /usage · 0 tokens` : (quota?.error || 'Sin datos')) }}
          </div>
        </div>
        <div class="hidden sm:flex items-center gap-3 text-xs text-muted-foreground">
          <span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-xs bg-meter-ok"></span>Sobra</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-xs bg-meter-warn"></span>≤ 35%</span>
          <span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-xs bg-meter-bad"></span>≤ 15%</span>
        </div>
      </div>

      <div v-if="quota?.groups?.length" class="flex flex-col">
        <div
          v-for="(g, gi) in quota.groups"
          :key="g.name"
          class="flex flex-col gap-2.5 py-3.5"
          :class="{ 'border-t border-border': gi > 0 }"
        >
          <div class="min-w-0">
            <div class="text-sm md:text-md font-semibold">{{ groupLabel(g.name) }}</div>
            <div class="text-xs text-muted-foreground truncate" :title="g.description">{{ shortModels(g.description) }}</div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
            <div
              v-for="b in g.buckets"
              :key="b.id"
              class="flex items-center justify-between gap-3 px-3 py-2.5 rounded-md bg-surface-2 md:bg-background border border-border"
            >
              <div class="min-w-0">
                <div class="text-ui md:text-sm font-medium text-foreground">{{ bucketLabel(b.label) }}</div>
                <div class="text-xs text-muted-foreground tabular-nums mt-0.5">
                  {{ resetLabel(b) }}
                </div>
              </div>
              <div class="inline-flex items-center gap-3 shrink-0">
                <span class="flex flex-col items-end leading-none">
                  <span class="font-display tabular-nums text-lg font-semibold">{{ b.pct }}%</span>
                  <span class="text-2xs text-muted-foreground mt-0.5">queda</span>
                </span>
                <svg class="w-9 h-9 -rotate-90" viewBox="0 0 20 20" role="img" :aria-label="`${bucketLabel(b.label)}: ${b.pct}% restante`">
                  <circle fill="none" stroke="var(--border-subtle)" stroke-width="2.6" cx="10" cy="10" r="8" />
                  <circle
                    fill="none"
                    stroke-width="2.6"
                    stroke-linecap="round"
                    cx="10"
                    cy="10"
                    r="8"
                    :stroke="ringColor(b.pct)"
                    :stroke-dasharray="`${(C * b.pct / 100).toFixed(2)} ${C.toFixed(2)}`"
                  />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="text-ui text-muted-foreground py-3">
        {{ quotaLoading ? 'Cargando cuotas…' : 'No se pudo leer la cuota ahora.' }}
      </div>
    </section>

    <!-- Botón desplegable de Orquestador y Modelos -->
    <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex items-center justify-between gap-3 flex-wrap">
      <div class="min-w-0">
        <div class="text-xs text-muted-foreground">Motor y enrutamiento</div>
        <div class="text-md font-semibold truncate">{{ activeLabel }}</div>
      </div>
      <button
        type="button"
        class="min-h-10 px-4 rounded-sm border border-primary bg-soft text-foreground text-ui font-semibold cursor-pointer"
        :aria-expanded="showConfig"
        @click="showConfig = !showConfig"
      >
        {{ showConfig ? 'Ocultar ajustes' : 'Orquestador, modelos y memoria' }}
      </button>
    </div>

    <!-- AJUSTES DESPLEGABLES COMPLETOS (Modelos, Orquestador, Rutinas, Memoria e Instrucciones) -->
    <div v-if="showConfig" class="grid grid-cols-1 md:grid-cols-12 gap-3.5 md:gap-4">
      <!-- Selector de Modelo de Corvy -->
      <div class="md:col-span-12 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg">
        <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div>
            <div class="text-xs text-muted-foreground font-mono tabular-nums">agy models</div>
            <h3 class="m-0 text-base font-semibold">Modelo de Corvy</h3>
          </div>
          <div class="flex gap-2">
            <button
              v-if="store.status?.queued > 0"
              type="button"
              class="min-h-9 px-3 rounded-sm border border-bad bg-bad/15 text-bad text-xs font-semibold cursor-pointer"
              @click="clearQueue"
            >Vaciar cola</button>
            <button
              type="button"
              class="min-h-9 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer"
              @click="loadModels(true)"
            >Buscar modelos nuevos</button>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div
            v-for="[family, list] in families"
            :key="family"
            class="p-3 rounded-md border"
            :class="[
              !usableOf(list).length ? 'opacity-50' : '',
              usableOf(list).some((m) => m.id === curModel)
                ? 'border-primary bg-soft/50'
                : 'border-border bg-surface-2 md:bg-background'
            ]"
          >
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-ui md:text-sm font-semibold">{{ family }}</span>
              <span
                v-if="usableOf(list).some((m) => m.id === curModel)"
                class="text-2xs font-mono tabular-nums px-2 py-0.5 rounded-xs bg-primary text-primary-foreground font-semibold"
              >En uso</span>
              <span v-else-if="!usableOf(list).length" class="text-2xs text-muted-foreground">No disponible</span>
            </div>
            <div v-if="usableOf(list).length" class="flex flex-wrap gap-1.5">
              <button
                v-for="m in usableOf(list)"
                :key="m.id"
                type="button"
                class="min-h-9 px-3 rounded-sm text-ui font-medium border cursor-pointer transition-colors"
                :class="m.id === curModel
                  ? 'bg-primary text-primary-foreground border-primary font-semibold'
                  : 'bg-surface border-border text-foreground hover:border-border-strong'"
                @click="setEngine(m.id)"
              >
                <span
                  v-if="warmSet.has(m.id)"
                  class="inline-block w-1.5 h-1.5 rounded-full bg-ok mr-1.5 align-middle"
                  title="Sesión tibia lista"
                ></span>{{ m.effort || 'Usar' }}
              </button>
            </div>
          </div>

          <div v-if="store.models?.extras?.length" class="p-3 rounded-md border border-border bg-surface-2 md:bg-background">
            <div class="text-ui md:text-sm font-semibold mb-2">Fuera de Antigravity</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="m in store.models.extras"
                :key="m.id"
                type="button"
                class="min-h-9 px-3 rounded-sm text-ui font-medium border cursor-pointer"
                :class="m.id === curModel
                  ? 'bg-primary text-primary-foreground border-primary font-semibold'
                  : 'bg-surface border-border text-foreground'"
                @click="setEngine(m.id)"
              >{{ m.label }}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Orquestador por tipo de tarea -->
      <div v-if="routerData" class="md:col-span-12 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg">
        <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div>
            <div class="text-xs text-muted-foreground">Clasificar no gasta tokens</div>
            <h3 class="m-0 text-base font-semibold">Orquestador</h3>
          </div>
          <div class="inline-flex p-0.5 gap-1 rounded-sm bg-surface-2 md:bg-background border border-border">
            <button
              type="button"
              class="min-h-8 px-3 rounded-xs text-ui cursor-pointer"
              :class="routerData.auto ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground'"
              @click="setRouterMode(true)"
            >Auto</button>
            <button
              type="button"
              class="min-h-8 px-3 rounded-xs text-ui cursor-pointer"
              :class="!routerData.auto ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground'"
              @click="setRouterMode(false)"
            >Modelo fijo</button>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div
            v-for="t in routerData.tasks"
            :key="t.id"
            class="flex items-center justify-between flex-wrap gap-2.5 px-3 py-2.5 rounded-md bg-surface-2 md:bg-background border border-border"
          >
            <div class="min-w-37.5 flex-1">
              <div class="text-ui md:text-sm font-medium">{{ t.label }}</div>
              <div class="text-xs text-muted-foreground tabular-nums">
                hoy: {{ t.today.calls }} pedidos · {{ fmtTok(t.today.tokens) }}
              </div>
            </div>
            <select
              v-model="t.model"
              class="min-h-9 min-w-45 px-2.5 rounded-sm border border-border bg-surface text-foreground text-ui focus:border-primary outline-none"
            >
              <optgroup v-for="[fam, ms] in availableFamilies" :key="fam" :label="fam">
                <option v-for="m in ms" :key="m.id" :value="m.id">{{ m.label }}</option>
              </optgroup>
              <optgroup label="Otros">
                <option v-for="m in store.models?.extras || []" :key="m.id" :value="m.id">{{ m.label }}</option>
              </optgroup>
            </select>
          </div>
        </div>

        <div class="flex items-center justify-between flex-wrap gap-2 mt-3 pt-3 border-t border-border">
          <label class="text-ui text-muted-foreground flex items-center gap-2">
            Turnos por sesión
            <input
              v-model.number="routerData.sessionMaxTurns"
              type="number"
              min="2"
              max="60"
              class="w-16 min-h-8.5 px-2 rounded-sm border border-border bg-background text-foreground font-mono tabular-nums text-center text-ui"
            >
          </label>
          <button
            type="button"
            class="min-h-9.5 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
            @click="saveRouter"
          >Guardar orquestador</button>
        </div>
      </div>

      <!-- Rutinas automáticas -->
      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg flex flex-col gap-3">
        <h3 class="m-0 text-base font-semibold">Rutinas</h3>
        <div class="flex flex-col">
          <div
            v-for="(r, i) in brain.routines"
            :key="i"
            class="flex items-center justify-between gap-2.5 py-2.5 border-b border-border first:pt-0 last:border-b-0"
          >
            <div class="text-ui min-w-0">
              <span class="font-mono tabular-nums font-semibold text-primary">{{ r.time }}</span> · {{ r.prompt }}
            </div>
            <button
              type="button"
              class="min-h-7 px-2.5 rounded-sm border border-bad/40 bg-transparent text-bad text-xs cursor-pointer shrink-0"
              @click="deleteRoutine(i)"
            >Borrar</button>
          </div>
          <div v-if="!brain.routines.length" class="text-ui text-muted-foreground">Sin rutinas automáticas.</div>
        </div>
        <div class="flex gap-2 mt-auto">
          <input
            v-model="newRoutineTime"
            type="time"
            class="w-28 shrink-0 min-h-9.5 px-2.5 rounded-sm border border-border bg-background text-foreground font-mono tabular-nums text-ui"
          >
          <input
            v-model="newRoutinePrompt"
            type="text"
            placeholder="Descripción de rutina"
            class="flex-1 min-w-0 min-h-9.5 px-3 rounded-sm border border-border bg-background text-foreground text-ui"
          >
          <button
            type="button"
            class="min-h-9.5 px-3.5 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
            @click="addRoutine"
          >Añadir</button>
        </div>
      </div>

      <!-- Memoria e Instrucciones -->
      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg flex flex-col gap-2.5">
        <div class="flex items-center justify-between">
          <h3 class="m-0 text-base font-semibold">Memoria e Instrucciones</h3>
          <button
            type="button"
            class="min-h-8.5 px-3.5 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
            @click="saveBrainTexts"
          >Guardar</button>
        </div>
        <textarea
          v-model="brain.memory"
          rows="3"
          placeholder="Memoria duradera..."
          class="w-full p-2.5 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none resize-y"
        ></textarea>
        <textarea
          v-model="brain.instructions"
          rows="3"
          placeholder="Instrucciones personalizadas..."
          class="w-full p-2.5 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none resize-y"
        ></textarea>
      </div>
    </div>

    <ModelLadder />
    <LlmProviders />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import LlmProviders from './LlmProviders.vue';
import ModelLadder from './ModelLadder.vue';
import { api, fmtTok, groupFamilies, loadModels, loadStatus, openMobileModal, store, toast } from '@/store';
import { bucketLabel, groupLabel, resetLabel } from '@/lib/quota';

const C = 2 * Math.PI * 8;
const quota = ref(null);
const quotaLoading = ref(false);
const showConfig = ref(false);
const routerData = ref(null);
const brain = reactive({ routines: [], memory: '', instructions: '' });
const newRoutineTime = ref('08:30');
const newRoutinePrompt = ref('');

const curModel = computed(() => store.models?.current || store.status?.model || 'auto');
const activeLabel = computed(() => {
  const cur = curModel.value;
  if (cur === 'auto') return 'Auto (Orquestador)';
  const found = [...(store.models?.agy || []), ...(store.models?.extras || [])].find((m) => m.id === cur);
  return found?.label || cur;
});

const lowestBucket = computed(() => {
  let low = null;
  for (const g of quota.value?.groups || []) {
    for (const b of g.buckets || []) {
      if (!low || b.pct < low.pct) low = { group: g.name, label: b.label, pct: b.pct, resetIn: b.resetIn };
    }
  }
  return low;
});

const todayStats = computed(() => {
  let calls = 0;
  let tokens = 0;
  for (const t of routerData.value?.tasks || []) {
    calls += Number(t.today?.calls) || 0;
    tokens += Number(t.today?.tokens) || 0;
  }
  return { calls, tokens };
});

const families = computed(() => groupFamilies(store.models?.agy || []));
const availableFamilies = computed(() => groupFamilies((store.models?.agy || []).filter((m) => m.available)));
const warmSet = computed(() => new Set((store.models?.warm || []).filter((w) => w.alive).map((w) => w.model)));
const effOrder = { neon: 0, argon: 1, low: 0, medium: 1, high: 2, xhigh: 3 };
const usableOf = (list) => list.filter((m) => m.available).sort((a, b) => (effOrder[a.effort?.toLowerCase()] ?? 9) - (effOrder[b.effort?.toLowerCase()] ?? 9));

const ringColor = (p) => (p <= 15 ? '#f87171' : p <= 35 ? '#fbbf24' : '#4ade80');
const shortModels = (desc) => String(desc || '').replace(/^Models within this group:\s*/i, '');

async function loadQuota(force = false) {
  quotaLoading.value = true;
  try { quota.value = await api(`/api/quota${force ? '?refresh=1' : ''}`); }
  catch (e) { toast(e.message); }
  finally { quotaLoading.value = false; }
}
async function loadRouter() { try { routerData.value = await api('/api/router'); } catch {} }
async function loadBrain() {
  try {
    const d = await api('/api/brain');
    brain.routines = d.routines || [];
    brain.memory = d.memory || '';
    brain.instructions = d.instructions || '';
  } catch {}
}
async function setEngine(id) {
  try {
    const r = await api('/api/action', 'POST', { type: 'model', value: id });
    toast(r.message);
    if (store.models) store.models.current = id;
    setTimeout(() => loadModels(), 2500);
  } catch (e) { toast(e.message); }
}
async function clearQueue() { const r = await api('/api/action', 'POST', { type: 'clear_queue' }); toast(r.message); loadStatus(); }
async function setRouterMode(auto) { await api('/api/router', 'POST', { auto }); toast(auto ? 'Orquestador automático activo' : 'Modo de modelo fijo'); await loadRouter(); loadModels(); }
async function saveRouter() {
  const routing = {};
  for (const t of routerData.value.tasks) routing[t.id] = t.model;
  const r = await api('/api/router', 'POST', { routing, sessionMaxTurns: Number(routerData.value.sessionMaxTurns) || 12 });
  toast(r.message);
}
async function addRoutine() {
  if (!newRoutinePrompt.value.trim()) return toast('Describe la rutina primero');
  await api('/api/brain', 'POST', { action: 'add_routine', time: newRoutineTime.value, prompt: newRoutinePrompt.value.trim() });
  newRoutinePrompt.value = '';
  toast('Rutina programada');
  loadBrain();
}
async function deleteRoutine(index) { await api('/api/brain', 'POST', { action: 'delete_routine', index }); toast('Rutina eliminada'); loadBrain(); }
async function saveBrainTexts() {
  await api('/api/brain', 'POST', { action: 'save_memory', memory: brain.memory });
  await api('/api/brain', 'POST', { action: 'save_instructions', instructions: brain.instructions });
  toast('Memoria e instrucciones guardadas');
}

onMounted(() => { loadQuota(); loadRouter(); loadBrain(); });
</script>
