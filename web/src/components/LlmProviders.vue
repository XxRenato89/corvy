<template>
  <section class="flex flex-col gap-3.5" aria-labelledby="llm-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 id="llm-title" class="m-0 font-display text-lg font-medium">Proveedores de modelos</h3>
        <p class="m-0 text-xs text-muted-foreground">
          Modelos externos vía opencode. Corvy los usa para delegar y como respaldo cuando se acaba la cuota de Gemini.
        </p>
      </div>
      <button
        type="button"
        class="min-h-9 px-3.5 rounded-sm border border-border bg-surface-2 text-ui font-medium cursor-pointer hover:border-border-strong"
        :disabled="loading"
        @click="load(true)"
      >{{ loading ? 'Actualizando…' : 'Actualizar modelos' }}</button>
    </div>

    <!-- Proveedores y claves -->
    <div class="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2">
      <p class="m-0 text-xs text-muted-foreground">
        La clave se guarda en el archivo de opencode de este PC y no vuelve a mostrarse. Las condiciones gratis son las que
        publica cada proveedor y pueden cambiar.
      </p>
      <div
        v-for="p in providers"
        :key="p.id"
        class="flex flex-col md:flex-row md:items-center gap-2 py-2 border-t border-border first:border-t-0"
      >
        <div class="md:w-64 min-w-0">
          <div class="flex items-center gap-2">
            <span class="text-ui font-medium">{{ p.label }}</span>
            <span
              class="text-[11px] px-1.5 py-0.5 rounded-sm border"
              :class="p.connected ? 'border-primary text-primary' : 'border-border text-muted-foreground'"
            >{{ p.connected ? 'Conectado' : 'Sin clave' }}</span>
          </div>
          <div class="text-xs text-muted-foreground">{{ p.free }}</div>
        </div>
        <div class="flex flex-1 items-center gap-2 min-w-0">
          <label class="sr-only" :for="`key-${p.id}`">Clave de {{ p.label }}</label>
          <input
            :id="`key-${p.id}`"
            v-model="keys[p.id]"
            type="password"
            autocomplete="off"
            spellcheck="false"
            :placeholder="p.connected ? 'Reemplazar clave' : 'Pega la clave'"
            class="flex-1 min-w-0 min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 text-ui font-mono"
          />
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-primary text-primary text-ui font-medium cursor-pointer disabled:opacity-50"
            :disabled="!keys[p.id] || busy === p.id"
            @click="saveKey(p.id)"
          >Guardar</button>
          <button
            v-if="p.connected"
            type="button"
            class="min-h-9 px-3 rounded-sm border border-border text-ui cursor-pointer"
            :disabled="busy === p.id"
            @click="removeKey(p)"
          >Quitar</button>
          <a
            v-if="p.keyUrl"
            :href="p.keyUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="min-h-9 px-2 inline-flex items-center text-xs text-cool underline whitespace-nowrap"
          >Crear clave</a>
        </div>
      </div>

      <!-- Cualquier otro proveedor del catálogo models.dev -->
      <div class="flex flex-col md:flex-row md:items-center gap-2 pt-3 border-t border-border">
        <div class="md:w-64 text-ui font-medium">Otro proveedor</div>
        <div class="flex flex-1 items-center gap-2 min-w-0">
          <label class="sr-only" for="other-id">Id del proveedor</label>
          <input
            id="other-id"
            v-model.trim="other.id"
            placeholder="id (ej. chutes, scaleway)"
            class="w-44 min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 text-ui font-mono"
          />
          <label class="sr-only" for="other-key">Clave del proveedor</label>
          <input
            id="other-key"
            v-model="other.key"
            type="password"
            autocomplete="off"
            placeholder="Clave"
            class="flex-1 min-w-0 min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 text-ui font-mono"
          />
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-primary text-primary text-ui font-medium cursor-pointer disabled:opacity-50"
            :disabled="!other.id || !other.key || busy === 'other'"
            @click="saveOther"
          >Agregar</button>
          <a
            href="https://models.dev"
            target="_blank"
            rel="noopener noreferrer"
            class="min-h-9 px-2 inline-flex items-center text-xs text-cool underline whitespace-nowrap"
          >Ver ids</a>
        </div>
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <!-- Modelos disponibles -->
      <div class="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2 min-w-0">
        <div class="flex items-center justify-between gap-2">
          <h4 class="m-0 text-ui font-medium">Modelos disponibles <span class="font-mono text-muted-foreground">{{ models.length }}</span></h4>
          <label class="sr-only" for="model-filter">Filtrar modelos</label>
          <input
            id="model-filter"
            v-model.trim="filter"
            placeholder="Filtrar (ej. free, llama)"
            class="w-44 min-h-8 px-2 rounded-sm border border-border bg-surface-2 text-xs"
          />
        </div>
        <p v-if="modelsError" class="m-0 text-xs text-muted-foreground">{{ modelsError }}</p>
        <ul class="m-0 p-0 list-none flex flex-col max-h-96 overflow-y-auto">
          <li
            v-for="m in shownModels"
            :key="m"
            class="flex items-center justify-between gap-2 py-1.5 border-t border-border first:border-t-0"
          >
            <span class="font-mono text-xs truncate" :title="m">{{ m }}</span>
            <span class="flex items-center gap-1.5 shrink-0">
              <span v-if="tests[m]" class="text-[11px]" :class="tests[m].works ? 'text-primary' : 'text-muted-foreground'">
                {{ tests[m].pending ? 'Probando…' : tests[m].works ? `Responde (${(tests[m].ms / 1000).toFixed(1)} s)` : 'Falla' }}
              </span>
              <button type="button" class="min-h-7 px-2 rounded-sm border border-border text-xs cursor-pointer" :disabled="tests[m]?.pending" @click="test(m)">Probar</button>
              <button
                type="button"
                class="min-h-7 px-2 rounded-sm border border-border text-xs cursor-pointer disabled:opacity-40"
                :disabled="fallback.includes(m)"
                @click="addFallback(m)"
              >Al respaldo</button>
            </span>
          </li>
        </ul>
        <p v-if="shownModels.length < filteredCount" class="m-0 text-xs text-muted-foreground">
          Mostrando {{ shownModels.length }} de {{ filteredCount }}. Filtra para ver más.
        </p>
      </div>

      <!-- Orden de respaldo -->
      <div class="p-3.5 bg-surface border border-border rounded-lg flex flex-col gap-2 min-w-0">
        <h4 class="m-0 text-ui font-medium">Orden de respaldo</h4>
        <p class="m-0 text-xs text-muted-foreground">
          Si un modelo de Gemini se queda sin cuota, Corvy prueba estos en orden hasta que uno responda. También los usa
          al delegar con la tarea "libre".
        </p>
        <ol class="m-0 p-0 list-none flex flex-col">
          <li
            v-for="(m, i) in fallback"
            :key="m"
            class="flex items-center justify-between gap-2 py-1.5 border-t border-border first:border-t-0"
          >
            <span class="font-mono text-xs truncate" :title="m">{{ i + 1 }}. {{ m }}</span>
            <span class="flex items-center gap-1 shrink-0">
              <button type="button" class="min-h-7 min-w-7 rounded-sm border border-border text-xs cursor-pointer" :disabled="i === 0" :aria-label="`Subir ${m}`" @click="move(i, -1)"><ArrowUp class="size-3.5 mx-auto" aria-hidden="true" /></button>
              <button type="button" class="min-h-7 min-w-7 rounded-sm border border-border text-xs cursor-pointer" :disabled="i === fallback.length - 1" :aria-label="`Bajar ${m}`" @click="move(i, 1)"><ArrowDown class="size-3.5 mx-auto" aria-hidden="true" /></button>
              <button type="button" class="min-h-7 px-2 rounded-sm border border-border text-xs cursor-pointer" :aria-label="`Quitar ${m}`" @click="fallback.splice(i, 1)">Quitar</button>
            </span>
          </li>
        </ol>
        <div class="flex gap-2 pt-1">
          <button
            type="button"
            class="min-h-9 px-3.5 rounded-sm border border-primary text-primary text-ui font-medium cursor-pointer"
            @click="saveFallback"
          >Guardar orden</button>
          <button type="button" class="min-h-9 px-3 rounded-sm border border-border text-ui cursor-pointer" @click="fallback.splice(0, fallback.length, ...defaults)">Restaurar gratuitos</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ArrowDown, ArrowUp } from 'lucide-vue-next';
import { api, toast } from '@/store';

const providers = ref([]);
const models = ref([]);
const modelsError = ref('');
const fallback = ref([]);
const defaults = ref([]);
const keys = reactive({});
const other = reactive({ id: '', key: '' });
const tests = reactive({});
const busy = ref('');
const loading = ref(false);
const filter = ref('');
const LIMIT = 150;

const filtered = computed(() => {
  const q = filter.value.toLowerCase();
  return q ? models.value.filter((m) => m.toLowerCase().includes(q)) : models.value;
});
const filteredCount = computed(() => filtered.value.length);
const shownModels = computed(() => filtered.value.slice(0, LIMIT));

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

function addFallback(m) {
  if (!fallback.value.includes(m)) fallback.value.push(m);
}

function move(i, d) {
  const list = fallback.value;
  [list[i], list[i + d]] = [list[i + d], list[i]];
}

async function saveFallback() {
  try {
    const d = await api('/api/llm/fallback', 'POST', { models: fallback.value });
    fallback.value = [...d.fallback];
    toast(d.message);
  } catch (e) {
    toast(e.message);
  }
}

onMounted(() => load());
</script>
