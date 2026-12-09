<template>
  <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-5" aria-label="Modo Juego y juegos añadidos">
    <!-- Cabecera -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3.5 min-w-0">
        <span class="grid place-items-center w-12 h-12 shrink-0 rounded-xl" :class="state.active ? 'bg-soft text-primary' : 'bg-muted text-muted-foreground'">
          <Gamepad2 class="size-6" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="m-0 font-display text-lg font-semibold">Modo Juego</h3>
            <span
              class="px-2 py-0.5 rounded-md text-2xs font-semibold whitespace-nowrap"
              :class="state.active ? 'bg-soft text-primary' : 'bg-muted text-muted-foreground'"
            >{{ state.active ? `En partida · ${state.app}` : 'En espera' }}</span>
          </div>
          <div class="text-xs text-muted-foreground truncate">Detecta tus juegos, ajusta energía{{ gpuOptions.length ? '/GPU' : '' }} y avisa sin robar foco</div>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="steamInstalled"
          type="button"
          class="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-md border border-border bg-surface text-xs font-medium text-foreground cursor-pointer hover:border-border-strong disabled:opacity-50"
          :disabled="busy"
          @click="scanSteam"
        >
          <RefreshCw class="size-3.5" :class="scanning ? 'animate-spin' : ''" aria-hidden="true" /> Buscar en Steam
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-md border border-border bg-surface text-xs font-medium text-foreground cursor-pointer hover:border-border-strong disabled:opacity-50"
          :disabled="busy"
          @click="testToast"
        >
          <Bell class="size-3.5" aria-hidden="true" /> Probar toast
        </button>
        <Switch :model-value="cfg.enabled" aria-label="Activar Modo Juego automático" @update:model-value="updateCfg({ enabled: $event })" />
      </div>
    </div>

    <!-- Ajustes automáticos -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-flow-col xl:auto-cols-fr gap-3">
      <label class="flex items-center justify-between gap-2 p-3 rounded-lg border border-border bg-surface cursor-pointer">
        <div class="min-w-0">
          <div class="text-xs font-medium text-foreground truncate">Plan de energía</div>
          <div class="text-2xs text-muted-foreground truncate">Alto rendimiento al jugar</div>
        </div>
        <Switch :model-value="cfg.powerOnGaming" aria-label="Plan de alto rendimiento al jugar" @update:model-value="updateCfg({ powerOnGaming: $event })" />
      </label>

      <div v-if="gpuOptions.length" class="flex flex-col gap-1.5 p-3 rounded-lg border border-border bg-surface">
        <label class="text-2xs font-medium text-muted-foreground" for="gaming-gpu-xml">Perfil GPU</label>
        <CustomSelect
          id="gaming-gpu-xml"
          compact
          :model-value="cfg.gpuProfile"
          :options="[{ value: '', label: 'Sin cambio' }, ...gpuOptions.map((p) => ({ value: p, label: p }))]"
          aria-label="Perfil GPU"
          @update:model-value="updateCfg({ gpuProfile: $event })"
        />
      </div>

      <label v-if="featureOn('whatsapp')" class="flex items-center justify-between gap-2 p-3 rounded-lg border border-border bg-surface cursor-pointer">
        <div class="min-w-0">
          <div class="text-xs font-medium text-foreground truncate">Toast WhatsApp</div>
          <div class="text-2xs text-muted-foreground truncate">Solo ícono + aviso corto</div>
        </div>
        <Switch :model-value="cfg.waToast" aria-label="Toast discreto de WhatsApp" @update:model-value="updateCfg({ waToast: $event })" />
      </label>

      <div class="flex items-center justify-between gap-3 p-3 rounded-lg border border-border bg-surface">
        <div class="min-w-0">
          <div class="text-xs font-medium text-foreground truncate">Esquina del toast</div>
          <div class="text-2xs text-muted-foreground truncate">{{ cornerLabel }}</div>
        </div>
        <div class="grid grid-cols-2 gap-1 shrink-0 p-1 rounded-md border border-border bg-field" role="radiogroup" aria-label="Esquina del toast">
          <button
            v-for="c in CORNERS"
            :key="c.id"
            type="button"
            :title="c.label"
            :aria-label="c.label"
            class="w-6 h-5 grid place-items-center rounded text-2xs border-0 cursor-pointer transition-colors"
            :class="cfg.toastCorner === c.id ? 'bg-primary text-primary-foreground font-bold' : 'bg-transparent text-muted-foreground hover:bg-muted'"
            @click="updateCfg({ toastCorner: c.id })"
          >{{ c.icon }}</button>
        </div>
      </div>
    </div>

    <!-- Filtro de WhatsApp si el toast está activo -->
    <div v-if="featureOn('whatsapp') && cfg.waToast" class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-border bg-surface">
      <div class="flex items-center gap-2.5 flex-wrap">
        <span class="text-xs font-medium text-muted-foreground">Avisar en toast</span>
        <div class="inline-flex p-0.5 rounded-lg border border-border bg-field" role="radiogroup" aria-label="Filtro de WhatsApp en toast">
          <button
            type="button"
            class="min-h-7 px-3 rounded-md border-0 text-xs cursor-pointer transition-colors"
            :class="cfg.waFilter === 'all' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-transparent text-muted-foreground hover:text-foreground'"
            @click="updateCfg({ waFilter: 'all' })"
          >Todos los chats</button>
          <button
            type="button"
            class="min-h-7 px-3 rounded-md border-0 text-xs cursor-pointer transition-colors"
            :class="cfg.waFilter === 'vip' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-transparent text-muted-foreground hover:text-foreground'"
            @click="updateCfg({ waFilter: 'vip' })"
          >Solo chats clave</button>
        </div>
      </div>
      <input
        v-if="cfg.waFilter === 'vip'"
        v-model="vipInput"
        type="text"
        placeholder="Nombres separados por coma (ej. Familia, Equipo)"
        aria-label="Chats clave de WhatsApp"
        class="flex-1 min-w-52 min-h-8 px-3 rounded-lg border border-border bg-field text-foreground text-xs outline-none focus:border-primary"
        @blur="saveVips"
        @keydown.enter.prevent="saveVips"
      >
    </div>

    <!-- Juegos añadidos (estilo Discord) -->
    <div class="flex flex-col gap-3 pt-1 border-t border-border">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="m-0 text-sm font-semibold text-foreground">Juegos añadidos</h4>
          <span class="text-2xs text-muted-foreground">Activa o desactiva qué juegos disparan el Modo Juego</span>
        </div>
        <span class="px-2.5 py-0.5 rounded-full bg-muted text-2xs font-semibold tabular-nums text-muted-foreground">{{ filteredGames.length }}</span>
      </div>

      <label class="flex items-center gap-2 min-h-9 px-3 rounded-md border border-border bg-field text-muted-foreground focus-within:border-primary">
        <Search class="size-4 shrink-0" aria-hidden="true" />
        <input v-model="search" type="text" class="w-full bg-transparent border-0 outline-none text-xs text-foreground" placeholder="Buscar juego en tu lista…" aria-label="Buscar juego">
        <button v-if="search" type="button" class="size-6 grid place-items-center rounded border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer" aria-label="Limpiar búsqueda" @click="search = ''"><X class="size-3.5" aria-hidden="true" /></button>
      </label>

      <div v-if="filteredGames.length" class="flex flex-col max-h-64 overflow-y-auto divide-y divide-border rounded-lg border border-border bg-surface">
        <div v-for="g in filteredGames" :key="g.id" class="flex items-center gap-3 px-3 py-2.5">
          <span class="grid place-items-center w-8 h-8 shrink-0 rounded-md bg-surface-2 border border-border text-2xs font-semibold text-muted-foreground uppercase">
            {{ g.name.slice(0, 2) }}
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="text-ui font-medium text-foreground truncate">{{ g.name }}</span>
              <span class="px-1.5 py-0.5 rounded bg-muted text-3xs font-medium text-muted-foreground shrink-0">
                {{ g.source === 'steam' ? 'Steam' : g.source === 'preset' ? 'Fijo' : 'Manual' }}
              </span>
            </div>
            <div class="text-2xs font-mono text-muted-foreground truncate">{{ g.process || g.name }}</div>
          </div>
          <button
            v-if="g.source === 'manual'"
            type="button"
            class="w-7 h-7 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-bad cursor-pointer shrink-0"
            :aria-label="`Quitar ${g.name}`"
            title="Quitar juego"
            @click="removeGame(g.id)"
          >
            <Trash2 class="size-3.5" aria-hidden="true" />
          </button>
          <Switch :model-value="g.enabled" :aria-label="`Activar ${g.name}`" @update:model-value="toggleGame(g.id, $event)" />
        </div>
      </div>
      <div v-else class="text-xs text-muted-foreground py-2">No hay juegos que coincidan.</div>

      <!-- Agregar juego manual -->
      <form class="flex flex-wrap items-center gap-2" @submit.prevent="addGame">
        <input
          v-model="newName"
          type="text"
          required
          placeholder="Nombre del juego (ej. Hollow Knight)"
          aria-label="Nombre del juego"
          class="flex-1 min-w-40 min-h-9 px-3 rounded-md border border-border bg-field text-foreground text-xs outline-none focus:border-primary"
        >
        <input
          v-model="newProc"
          type="text"
          placeholder="Proceso .exe (opcional)"
          aria-label="Proceso del juego"
          class="w-52 max-w-full min-h-9 px-3 rounded-md border border-border bg-field text-foreground text-xs font-mono outline-none focus:border-primary"
        >
        <button
          type="submit"
          class="inline-flex items-center gap-1.5 min-h-9 px-3.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50"
          :disabled="busy || !newName.trim()"
        >
          <Plus class="size-3.5" aria-hidden="true" /> Agregar
        </button>
      </form>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { api, featureOn, toast } from '@/store';
import { Bell, Gamepad2, Plus, RefreshCw, Search, Trash2, X } from 'lucide-vue-next';
import Switch from '@/components/ui/Switch.vue';
import CustomSelect from '@/components/ui/CustomSelect.vue';

const CORNERS = [
  { id: 'top-left', label: 'Arriba a la izquierda', icon: '↖' },
  { id: 'top-right', label: 'Arriba a la derecha', icon: '↗' },
  { id: 'bottom-left', label: 'Abajo a la izquierda', icon: '↙' },
  { id: 'bottom-right', label: 'Abajo a la derecha', icon: '↘' }
];
const cornerLabel = computed(() => CORNERS.find((c) => c.id === cfg.value.toastCorner)?.label || 'Abajo a la derecha');

const busy = ref(false);
const scanning = ref(false);
const search = ref('');
const newName = ref('');
const newProc = ref('');
const vipInput = ref('');
const state = ref({ active: false, app: '' });
const gpuProfiles = ref([]);
const steamInstalled = ref(false);
const cfg = ref({
  enabled: true,
  powerOnGaming: true,
  gpuProfile: '',
  waToast: true,
  waFilter: 'all',
  waVipChats: [],
  toastCorner: 'bottom-right',
  games: []
});

const gpuOptions = computed(() => gpuProfiles.value.map((p) => p.name));

const filteredGames = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return cfg.value.games || [];
  return (cfg.value.games || []).filter((g) => g.name.toLowerCase().includes(q) || String(g.process || '').toLowerCase().includes(q));
});

async function load() {
  try {
    const res = await api('/api/gaming');
    if (res.ok) {
      state.value = res.state || { active: false };
      cfg.value = res.config || cfg.value;
      gpuProfiles.value = res.gpuProfiles || [];
      steamInstalled.value = Boolean(res.steamInstalled);
      vipInput.value = (cfg.value.waVipChats || []).join(', ');
    }
  } catch {}
}

async function updateCfg(patch) {
  busy.value = true;
  try {
    const res = await api('/api/gaming', 'POST', { action: 'config', config: patch });
    if (res.ok && res.config) cfg.value = res.config;
  } catch (err) {
    toast(`Error: ${err.message}`);
  } finally {
    busy.value = false;
  }
}

function saveVips() {
  const list = vipInput.value.split(',').map((s) => s.trim()).filter(Boolean);
  updateCfg({ waVipChats: list });
}

async function toggleGame(id, enabled) {
  try {
    const res = await api('/api/gaming', 'POST', { action: 'toggle', id, enabled });
    if (res.ok && res.config) cfg.value = res.config;
  } catch (err) {
    toast(`Error: ${err.message}`);
  }
}

async function addGame() {
  if (!newName.value.trim()) return;
  busy.value = true;
  try {
    const res = await api('/api/gaming', 'POST', { action: 'add', name: newName.value, process: newProc.value });
    if (res.ok && res.config) {
      cfg.value = res.config;
      newName.value = '';
      newProc.value = '';
      toast('Juego añadido');
    }
  } catch (err) {
    toast(`Error: ${err.message}`);
  } finally {
    busy.value = false;
  }
}

async function removeGame(id) {
  try {
    const res = await api('/api/gaming', 'POST', { action: 'remove', id });
    if (res.ok && res.config) cfg.value = res.config;
  } catch (err) {
    toast(`Error: ${err.message}`);
  }
}

async function scanSteam() {
  scanning.value = true;
  busy.value = true;
  try {
    const res = await api('/api/gaming', 'POST', { action: 'scan_steam' });
    if (res.config) cfg.value = res.config;
    toast(res.added ? `Steam: ${res.added} juego(s) nuevo(s) añadido(s)` : `Steam revisado (${res.total || 0} juegos)`);
  } catch (err) {
    toast(err.message || 'No pude leer Steam');
  } finally {
    scanning.value = false;
    busy.value = false;
  }
}

async function testToast() {
  try {
    await api('/api/gaming', 'POST', { action: 'test_toast' });
  } catch (err) {
    toast(`Error: ${err.message}`);
  }
}

onMounted(load);
defineExpose({ load });
</script>
