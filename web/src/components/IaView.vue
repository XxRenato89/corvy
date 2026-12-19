<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Subnavegación móvil (.m-subnav de v1.html) -->
    <div class="md:hidden flex gap-1.5 overflow-x-auto pb-0.5">
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'hub'"
      >Mis archivos</button>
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

    <!-- Pantalla "Uso de IA" del diseño Corvi, con las cuotas y el uso reales -->
    <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4 sm:gap-6">
      <div class="min-w-0">
        <span class="eyebrow">Tu espacio de trabajo</span>
        <h2 class="m-0 mt-4 font-display headline text-[32px] md:text-[42px] text-foreground">Grandes ideas.<br><em>Energía para hacerlas.</em></h2>
        <p class="m-0 mt-3 text-sm md:text-[15px] text-muted-foreground">Todos tus modelos, sus cuotas y tu ritmo de trabajo. Sin sorpresas.</p>
      </div>
      <div class="flex sm:flex-col items-center sm:items-end gap-3 shrink-0">
        <span class="hidden md:grid place-items-center w-16 h-16 rounded-2xl bg-soft text-primary -rotate-6"><Activity class="size-8" aria-hidden="true" /></span>
        <button
          type="button"
          class="min-h-9 px-3.5 rounded-md border border-border bg-surface-2 text-foreground text-ui font-medium cursor-pointer hover:border-border-strong"
          :disabled="quotaLoading"
          @click="loadQuota(true)"
        >{{ quotaLoading ? 'Actualizando…' : 'Actualizar cuota' }}</button>
      </div>
    </div>

    <!-- Resumen: cómo vas y la cuota más baja en un anillo -->
    <div class="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-5 sm:gap-6 p-5 md:p-7 rounded-xl border border-border bg-surface-2">
      <div class="min-w-0">
        <span class="inline-flex items-center gap-2 text-[10px] font-semibold tracking-[0.14em] uppercase text-muted-foreground">
          Modelo en uso <span class="px-2 py-0.5 rounded-full bg-soft-cool text-cool tracking-normal normal-case text-2xs font-semibold">{{ activeLabel }}</span>
        </span>
        <h3 class="m-0 mt-3 font-display text-[24px] md:text-[28px] font-medium tracking-[-0.03em] text-foreground">{{ overviewTitle }}</h3>
        <p class="m-0 mt-1.5 text-ui text-muted-foreground">{{ overviewText }}</p>
        <p class="m-0 mt-1 text-ui text-muted-foreground tabular-nums">Hoy: {{ todayStats.calls }} pedidos · {{ fmtTok(todayStats.tokens) }} tokens · {{ warmSet.size }} {{ warmSet.size === 1 ? 'sesión tibia' : 'sesiones tibias' }}</p>
        <button type="button" class="mt-4 inline-flex items-center gap-2 min-h-9 px-4 rounded-md bg-primary text-primary-foreground text-ui font-medium cursor-pointer hover:brightness-110" @click="scrollToSettings">
          Ajustar modelos y rutinas <ArrowDown class="size-4" aria-hidden="true" />
        </button>
      </div>
      <div class="relative shrink-0 self-center sm:self-auto w-24 h-24 sm:w-28 sm:h-28 md:w-32 md:h-32">
        <svg viewBox="0 0 120 120" class="w-full h-full" role="img" :aria-label="lowestBucket ? `${lowestBucket.pct}% disponible en la cuota más baja` : 'Cuota sin datos'">
          <circle cx="60" cy="60" r="51" fill="none" stroke="var(--border-subtle)" stroke-width="8" />
          <circle
            cx="60" cy="60" r="51" fill="none" stroke-width="8" stroke-linecap="round" transform="rotate(-90 60 60)"
            :stroke="lowestBucket ? ringColor(lowestBucket.pct) : 'var(--border-strong)'"
            :stroke-dasharray="`${(320.4 * (lowestBucket?.pct || 0) / 100).toFixed(1)} 320.4`"
          />
        </svg>
        <span class="absolute inset-0 flex flex-col items-center justify-center">
          <strong class="font-display text-[30px] leading-none font-semibold tabular-nums">{{ lowestBucket ? lowestBucket.pct : '—' }}<small v-if="lowestBucket" class="text-sm">%</small></strong>
          <small class="mt-1 text-2xs text-muted-foreground">disponible</small>
        </span>
      </div>
    </div>

    <!-- Una tarjeta por familia: lo que queda en su ventana más ajustada -->
    <div class="flex items-baseline justify-between gap-3 mt-2">
      <h3 class="m-0 font-display text-lg md:text-xl font-medium tracking-[-0.02em]">Un modelo para cada momento</h3>
      <span class="text-xs text-muted-foreground">{{ quotaLoading ? 'Consultando cuotas…' : 'Cuotas por ventana' }}</span>
    </div>
    <div v-if="quota?.groups?.length" class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">
      <div v-for="(g, gi) in quota.groups" :key="g.name" class="p-5 rounded-lg border border-border bg-surface-2 min-w-0">
        <div class="flex items-center gap-3">
          <span class="grid place-items-center w-9 h-9 shrink-0 rounded-md text-sm font-bold" :class="GROUP_TONES[gi % GROUP_TONES.length]">{{ groupLabel(g.name).charAt(0) }}</span>
          <span class="min-w-0 flex flex-col">
            <strong class="text-sm font-semibold truncate">{{ groupLabel(g.name) }}</strong>
            <small class="text-xs text-muted-foreground truncate" :title="g.description">{{ shortModels(g.description) || 'Cuota de la suscripción' }}</small>
          </span>
          <span class="ml-auto w-2 h-2 shrink-0 rounded-full" :style="{ background: ringColor(groupLow(g)) }" aria-hidden="true"></span>
        </div>
        <div class="mt-5 font-display text-[34px] leading-none font-semibold tabular-nums">{{ groupLow(g) }}<span class="ml-1.5 text-ui font-normal text-muted-foreground">% restante</span></div>
        <div class="mt-3 h-1.5 rounded-full bg-muted overflow-hidden">
          <span class="block h-full rounded-full" :style="{ width: `${groupLow(g)}%`, background: ringColor(groupLow(g)) }"></span>
        </div>
        <div class="mt-3 flex flex-col gap-1 text-xs text-muted-foreground tabular-nums">
          <div v-for="b in g.buckets" :key="b.id" class="flex justify-between gap-2">
            <span>{{ bucketLabel(b.label) }} · {{ b.pct }}%</span>
            <span>{{ b.resetIn ? `↻ ${b.resetIn}` : resetLabel(b) }}</span>
          </div>
        </div>
      </div>
    </div>
    <div v-else class="p-5 rounded-lg border border-border bg-surface-2 text-ui text-muted-foreground">
      {{ quotaLoading ? 'Cargando cuotas…' : 'No se pudo leer la cuota ahora.' }}
    </div>

    <!-- Tu ritmo: pedidos a Corvy por día (data/usage.jsonl) -->
    <div class="p-4 @lg/panel:p-6 rounded-xl border border-border bg-surface-2">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 class="m-0 font-display text-lg md:text-xl font-medium tracking-[-0.02em]">Tu ritmo de trabajo</h3>
          <p class="m-0 mt-1 text-xs text-muted-foreground">Cada pedido, un paso más. {{ weekTotal }} pedidos · {{ fmtTok(weekTokens) }} tokens.</p>
        </div>
        <select v-model="period" aria-label="Periodo de actividad" class="min-h-11 max-w-full px-3 rounded-md border border-border bg-field text-sm text-foreground">
          <option value="thisWeek">Esta semana</option>
          <option value="lastWeek">Semana anterior</option>
        </select>
      </div>
      <div class="mt-6 grid grid-cols-[auto_minmax(0,1fr)] gap-2 @lg/panel:gap-3">
        <div class="flex flex-col justify-between h-32 @lg/panel:h-44 text-xs text-muted-foreground tabular-nums text-right">
          <span v-for="t in chartTicks" :key="t">{{ t }}</span>
        </div>
        <div class="grid grid-cols-7 gap-1 @lg/panel:gap-3">
          <div v-for="(d, i) in weekDays" :key="i" class="min-w-0 flex flex-col items-center gap-2">
            <div class="relative w-full h-32 @lg/panel:h-44 flex items-end justify-center border-b border-border">
              <div
                class="w-full max-w-10 rounded-t-md bg-primary/80 hover:bg-primary transition-colors"
                :style="{ height: `${chartMax ? Math.max(d.calls ? 3 : 0, (d.calls / chartMax) * 100) : 0}%` }"
                :title="`${d.calls} pedidos · ${fmtTok(d.tokens)} tokens`"
              ></div>
            </div>
            <span class="text-xs text-muted-foreground">{{ DAY_NAMES[i] }}</span>
          </div>
        </div>
      </div>
    </div>

    <h3 id="ajustes-modelos" class="m-0 mt-4 font-display text-lg md:text-xl font-medium tracking-[-0.02em] scroll-mt-4">Ajustes de modelos y rutinas</h3>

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
    <div v-if="showConfig" class="grid grid-cols-1 @min-[50rem]/panel:grid-cols-12 gap-3.5">
      <!-- Selector de Modelo de Corvy -->
      <div class="col-span-full min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg">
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
      <div v-if="routerData" class="col-span-full min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg">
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
      <div class="@min-[50rem]/panel:col-span-6 min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg flex flex-col gap-3">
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
      <div class="@min-[50rem]/panel:col-span-6 min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 border border-border rounded-lg flex flex-col gap-2.5">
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
import { Activity, ArrowDown } from 'lucide-vue-next';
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

const GROUP_TONES = ['bg-soft text-primary', 'bg-soft-cool text-cool', 'bg-tertiary text-tertiary-foreground'];
const groupLow = (g) => Math.min(...(g.buckets || []).map((b) => b.pct), 100);
const overviewTitle = computed(() => {
  const low = lowestBucket.value;
  if (!low) return quotaLoading.value ? 'Revisando tus cuotas…' : 'Sin datos de cuota por ahora.';
  if (low.pct > 35) return 'Te queda mucho por crear.';
  return low.pct > 15 ? `Queda poco en ${groupLabel(low.group)}.` : `Casi sin cuota en ${groupLabel(low.group)}.`;
});
const overviewText = computed(() => {
  const low = lowestBucket.value;
  return low ? `La más ajustada: ${groupLabel(low.group)} · ${bucketLabel(low.label)}${low.resetIn ? `, vuelve en ${low.resetIn}` : ''}.` : 'Toca "Actualizar cuota" para leerla.';
});
const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const period = ref('thisWeek');
const week = ref({ thisWeek: [], lastWeek: [] });
const weekDays = computed(() => week.value[period.value]?.length ? week.value[period.value] : DAY_NAMES.map(() => ({ calls: 0, tokens: 0 })));
const weekTotal = computed(() => weekDays.value.reduce((n, d) => n + d.calls, 0));
const weekTokens = computed(() => weekDays.value.reduce((n, d) => n + d.tokens, 0));
// Escala redonda (múltiplo de 10) para que las marcas del eje sean números que el gráfico alcanza.
const chartMax = computed(() => { const m = Math.max(0, ...weekDays.value.map((d) => d.calls)); return m ? Math.ceil(m / 10) * 10 : 0; });
const chartTicks = computed(() => (chartMax.value ? [1, 2 / 3, 1 / 3, 0].map((f) => Math.round(chartMax.value * f)) : [0]));
async function loadWeek() { try { week.value = await api('/api/usage/week'); } catch {} }
function scrollToSettings() { document.getElementById('ajustes-modelos')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
const ringColor = (p) => (p <= 15 ? 'var(--meter-bad)' : p <= 35 ? 'var(--meter-warn)' : 'var(--meter-ok)');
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
  const r = await api('/api/router', 'POST', { routing, sessionMaxTurns: Number(routerData.value.sessionMaxTurns) || 8 });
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

onMounted(() => { loadQuota(); loadRouter(); loadBrain(); loadWeek(); });
</script>
