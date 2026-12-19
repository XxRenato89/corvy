<template>
  <section class="flex flex-col gap-4" aria-labelledby="llm-title">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h3 id="llm-title" class="m-0 font-display text-xl font-medium tracking-[-0.02em]">Proveedores de modelos</h3>
        <p class="m-0 mt-1 max-w-2xl text-xs text-muted-foreground">
          Modelos de respaldo (Groq, Google y gratuitos). Corvy los usa para delegar y de respaldo cuando se acaba la cuota de Gemini.
          Las claves quedan solo en este PC y no se vuelven a mostrar.
        </p>
      </div>
      <button
        type="button"
        class="min-h-9 px-3.5 rounded-md border border-border bg-surface-2 text-ui font-medium cursor-pointer hover:border-border-strong"
        :disabled="loading"
        @click="load(true)"
      >{{ loading ? 'Actualizando…' : 'Actualizar modelos' }}</button>
    </div>

    <!-- Una tarjeta por proveedor: estado arriba, conectar o el menú de tres puntos -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
      <div v-for="(p, i) in providers" :key="p.id" class="flex flex-col gap-3 p-4 rounded-xl border border-border bg-surface-2 min-w-0">
        <div class="flex items-start gap-3">
          <span class="grid place-items-center w-10 h-10 shrink-0 rounded-lg text-sm font-bold" :class="TONES[i % TONES.length]">{{ p.label.charAt(0) }}</span>
          <div class="min-w-0 flex-1">
            <div class="text-sm font-semibold text-foreground truncate">{{ p.label }}</div>
            <span class="inline-flex items-center gap-1.5 mt-0.5 text-2xs" :class="p.connected ? 'text-ok' : 'text-muted-foreground'">
              <span class="w-1.5 h-1.5 rounded-full" :class="p.connected ? 'bg-ok' : 'bg-border-strong'" aria-hidden="true"></span>
              {{ p.connected ? 'Conectado' : 'Sin clave' }}
            </span>
          </div>
          <KebabMenu :label="`Opciones de ${p.label}`">
            <template #default="{ close }">
              <button type="button" role="menuitem" :class="ITEM" @click="editing = p.id; close()">
                <KeyRound class="size-4" aria-hidden="true" /> {{ p.connected ? 'Reemplazar clave' : 'Pegar clave' }}
              </button>
              <a v-if="p.keyUrl" :href="p.keyUrl" target="_blank" rel="noopener noreferrer" role="menuitem" :class="ITEM + ' no-underline'" @click="close()">
                <ExternalLink class="size-4" aria-hidden="true" /> Crear clave en su sitio
              </a>
              <button v-if="p.connected" type="button" role="menuitem" :class="ITEM + ' text-bad'" :disabled="busy === p.id" @click="removeKey(p); close()">
                <Trash2 class="size-4" aria-hidden="true" /> Quitar clave
              </button>
            </template>
          </KebabMenu>
        </div>
        <p class="m-0 text-xs text-muted-foreground line-clamp-2">{{ p.free }}</p>

        <form v-if="editing === p.id" class="flex items-center gap-2" @submit.prevent="saveKey(p.id)">
          <label class="sr-only" :for="`key-${p.id}`">Clave de {{ p.label }}</label>
          <input
            :id="`key-${p.id}`"
            v-model="keys[p.id]"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="Pega la clave"
            class="flex-1 min-w-0 min-h-9 px-3 rounded-md border border-border bg-field text-ui font-mono outline-none focus:border-primary"
            @keydown.esc="editing = ''"
          />
          <button type="submit" class="min-h-9 px-3.5 rounded-md bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50" :disabled="!keys[p.id] || busy === p.id">Guardar</button>
        </form>
        <button
          v-else-if="!p.connected"
          type="button"
          class="mt-auto inline-flex items-center justify-center gap-2 min-h-9 px-3.5 rounded-md border border-border bg-transparent text-ui font-medium text-foreground cursor-pointer hover:border-primary"
          @click="editing = p.id"
        ><Plus class="size-4" aria-hidden="true" /> Conectar</button>
      </div>

      <!-- Cualquier otro proveedor del catálogo models.dev -->
      <form class="flex flex-col gap-3 p-4 rounded-xl border border-dashed border-border-strong bg-transparent min-w-0" @submit.prevent="saveOther">
        <div class="flex items-center gap-3">
          <span class="grid place-items-center w-10 h-10 shrink-0 rounded-lg bg-muted text-muted-foreground"><Plus class="size-5" aria-hidden="true" /></span>
          <div class="min-w-0">
            <div class="text-sm font-semibold text-foreground">Otro proveedor</div>
            <a href="https://models.dev" target="_blank" rel="noopener noreferrer" class="text-2xs text-cool underline">Ver ids en models.dev</a>
          </div>
        </div>
        <label class="sr-only" for="other-id">Id del proveedor</label>
        <input id="other-id" v-model.trim="other.id" placeholder="id (ej. chutes, scaleway)" class="min-h-9 px-3 rounded-md border border-border bg-field text-ui font-mono outline-none focus:border-primary" />
        <div class="flex items-center gap-2">
          <label class="sr-only" for="other-key">Clave del proveedor</label>
          <input id="other-key" v-model="other.key" type="password" autocomplete="off" placeholder="Clave" class="flex-1 min-w-0 min-h-9 px-3 rounded-md border border-border bg-field text-ui font-mono outline-none focus:border-primary" />
          <button type="submit" class="min-h-9 px-3.5 rounded-md bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50" :disabled="!other.id || !other.key || busy === 'other'">Agregar</button>
        </div>
      </form>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <!-- Orden de respaldo: misma escalera arrastrable -->
      <div class="flex flex-col gap-3 p-4 md:p-5 rounded-xl border border-border bg-surface-2 min-w-0">
        <div>
          <h4 class="m-0 text-sm font-semibold">Orden de respaldo</h4>
          <p class="m-0 mt-1 text-xs text-muted-foreground">
            Si Gemini se queda sin cuota, Corvy prueba estos en orden hasta que uno responda. Arrastra para ordenar; se guarda solo.
          </p>
        </div>
        <ol class="m-0 p-0 list-none flex flex-col gap-1.5">
          <li
            v-for="(m, i) in fallback"
            :key="m"
            v-bind="handlers(i)"
            class="group flex items-center gap-2.5 py-1.5 pl-2.5 pr-1 rounded-lg border bg-surface cursor-grab active:cursor-grabbing transition-[border-color,opacity]"
            :class="[dragOver === i && dragFrom !== i ? 'border-primary' : 'border-border', dragFrom === i ? 'opacity-40' : '']"
          >
            <GripVertical class="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
            <span class="grid place-items-center w-6 h-6 shrink-0 rounded-full bg-muted text-2xs font-semibold tabular-nums">{{ i + 1 }}</span>
            <span class="flex-1 min-w-0 font-mono text-xs truncate" :title="m">{{ m }}</span>
            <span v-if="tests[m]" class="text-2xs shrink-0" :class="tests[m].works ? 'text-ok' : 'text-muted-foreground'">{{ testLabel(m) }}</span>
            <KebabMenu :label="`Opciones de ${m}`">
              <template #default="{ close }">
                <button type="button" role="menuitem" :class="ITEM" :disabled="tests[m]?.pending" @click="test(m); close()"><Zap class="size-4" aria-hidden="true" /> Probar si responde</button>
                <button type="button" role="menuitem" :class="ITEM" :disabled="i === 0" @click="reorder(i, i - 1); close()"><ArrowUp class="size-4" aria-hidden="true" /> Subir</button>
                <button type="button" role="menuitem" :class="ITEM" :disabled="i === fallback.length - 1" @click="reorder(i, i + 1); close()"><ArrowDown class="size-4" aria-hidden="true" /> Bajar</button>
                <button type="button" role="menuitem" :class="ITEM + ' text-bad'" @click="removeFallback(i); close()"><Trash2 class="size-4" aria-hidden="true" /> Quitar del respaldo</button>
              </template>
            </KebabMenu>
          </li>
        </ol>
        <p v-if="!fallback.length" class="m-0 text-xs text-muted-foreground">Sin modelos de respaldo. Agrégalos desde la lista de al lado.</p>
        <button type="button" class="self-start min-h-8 px-3 rounded-md border border-border bg-transparent text-xs text-subtle cursor-pointer hover:border-border-strong" @click="restoreDefaults">Restaurar gratuitos</button>
      </div>

      <!-- Modelos disponibles -->
      <div class="flex flex-col gap-3 p-4 md:p-5 rounded-xl border border-border bg-surface-2 min-w-0">
        <div class="flex items-center justify-between gap-2">
          <h4 class="m-0 text-sm font-semibold">Modelos disponibles <span class="ml-1 px-2 py-0.5 rounded-full bg-muted text-2xs font-normal tabular-nums text-muted-foreground">{{ models.length }}</span></h4>
        </div>
        <label class="flex items-center gap-2 min-h-9 px-3 rounded-md border border-border bg-field text-muted-foreground focus-within:border-primary">
          <Search class="size-4 shrink-0" aria-hidden="true" />
          <span class="sr-only">Filtrar modelos</span>
          <input v-model.trim="filter" placeholder="Filtrar (ej. free, llama)" class="w-full bg-transparent border-0 outline-none text-ui text-foreground" />
        </label>
        <p v-if="modelsError" class="m-0 text-xs text-muted-foreground">{{ modelsError }}</p>
        <ul class="m-0 p-0 list-none flex flex-col max-h-96 overflow-y-auto">
          <li v-for="m in shownModels" :key="m" class="flex items-center justify-between gap-2 py-1.5 pl-1 border-t border-border first:border-t-0">
            <span class="font-mono text-xs truncate" :title="m">{{ m }}</span>
            <span class="flex items-center gap-1 shrink-0">
              <span v-if="tests[m]" class="text-2xs" :class="tests[m].works ? 'text-ok' : 'text-muted-foreground'">{{ testLabel(m) }}</span>
              <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer" :disabled="tests[m]?.pending" :aria-label="`Probar ${m}`" title="Probar si responde" @click="test(m)"><Zap class="size-4" aria-hidden="true" /></button>
              <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-primary cursor-pointer disabled:opacity-30" :disabled="fallback.includes(m)" :aria-label="`Agregar ${m} al respaldo`" title="Agregar al respaldo" @click="addFallback(m)"><Plus class="size-4" aria-hidden="true" /></button>
            </span>
          </li>
        </ul>
        <p v-if="shownModels.length < filteredCount" class="m-0 text-xs text-muted-foreground">
          Mostrando {{ shownModels.length }} de {{ filteredCount }}. Filtra para ver más.
        </p>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ArrowDown, ArrowUp, ExternalLink, GripVertical, KeyRound, Plus, Search, Trash2, Zap } from 'lucide-vue-next';
import KebabMenu from './ui/KebabMenu.vue';
import { moveItem, useDragSort } from '@/lib/dragsort';
import { api, toast } from '@/store';

const ITEM = 'flex items-center gap-2.5 w-full min-h-9 px-2.5 rounded-md border-0 bg-transparent text-left text-[13px] text-foreground cursor-pointer hover:bg-muted disabled:opacity-40 disabled:cursor-default';
const TONES = ['bg-soft text-primary', 'bg-soft-cool text-cool', 'bg-tertiary text-tertiary-foreground'];

const providers = ref([]);
const models = ref([]);
const modelsError = ref('');
const fallback = ref([]);
const defaults = ref([]);
const keys = reactive({});
const other = reactive({ id: '', key: '' });
const tests = reactive({});
const busy = ref('');
const editing = ref('');
const loading = ref(false);
const filter = ref('');
const LIMIT = 150;

const filtered = computed(() => {
  const q = filter.value.toLowerCase();
  return q ? models.value.filter((m) => m.toLowerCase().includes(q)) : models.value;
});
const filteredCount = computed(() => filtered.value.length);
const shownModels = computed(() => filtered.value.slice(0, LIMIT));
const testLabel = (m) => (tests[m].pending ? 'Probando…' : tests[m].works ? `Responde · ${(tests[m].ms / 1000).toFixed(1)} s` : 'Falla');

async function load(refresh = false) {
  loading.value = true;
  try {
    const d = await api(`/api/llm${refresh ? '?refresh=1' : ''}`);
    providers.value = d.providers;
    models.value = d.models;
    modelsError.value = d.modelsError || '';
    fallback.value = [...d.fallback];
    defaults.value = d.defaults;
  } catch (e) {
    toast(`No se pudieron cargar los proveedores: ${e.message}`);
  } finally {
    loading.value = false;
  }
}

async function saveKey(id) {
  busy.value = id;
  try {
    await api('/api/llm/key', 'POST', { provider: id, key: keys[id] });
    keys[id] = '';
    editing.value = '';
    toast('Clave guardada. Actualizando modelos…');
    await load(true);
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = '';
  }
}

async function removeKey(p) {
  busy.value = p.id;
  try {
    await api('/api/llm/key', 'POST', { provider: p.id, remove: true });
    toast(`Clave de ${p.label} quitada.`);
    await load(true);
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = '';
  }
}

async function saveOther() {
  busy.value = 'other';
  try {
    await api('/api/llm/key', 'POST', { provider: other.id.toLowerCase(), key: other.key });
    other.id = '';
    other.key = '';
    toast('Proveedor agregado. Actualizando modelos…');
    await load(true);
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = '';
  }
}

async function test(m) {
  tests[m] = { pending: true };
  try {
    const r = await api('/api/llm/test', 'POST', { model: m });
    tests[m] = { works: r.works, ms: r.ms };
    if (!r.works) toast(`${m}: ${r.error || 'no respondió'}`);
  } catch (e) {
    tests[m] = { works: false, ms: 0 };
    toast(e.message);
  }
}

// El orden de respaldo se guarda en cada cambio (arrastrar, agregar, quitar, restaurar).
async function saveFallback() {
  try {
    const d = await api('/api/llm/fallback', 'POST', { models: fallback.value });
    fallback.value = [...d.fallback];
    toast(d.message || 'Orden de respaldo guardado');
  } catch (e) {
    toast(e.message);
  }
}
function reorder(from, to) { fallback.value = moveItem(fallback.value, from, to); saveFallback(); }
function addFallback(m) { if (!fallback.value.includes(m)) { fallback.value = [...fallback.value, m]; saveFallback(); } }
function removeFallback(i) { fallback.value = fallback.value.filter((_, j) => j !== i); saveFallback(); }
function restoreDefaults() { fallback.value = [...defaults.value]; saveFallback(); }
const { dragFrom, dragOver, handlers } = useDragSort(reorder);

onMounted(() => load());
</script>

