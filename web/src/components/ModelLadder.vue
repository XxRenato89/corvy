<template>
  <section class="flex flex-col gap-3.5" aria-labelledby="ladder-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 id="ladder-title" class="m-0 font-display text-lg font-medium">Escalera de modelos</h3>
        <p class="m-0 text-xs text-muted-foreground">
          Corvy usa la primera familia con cuota. Cuando una baja de su mínimo, pasa a la siguiente sin cortar el trabajo.
          Solo las familias con navegador hacen tareas en páginas web o en el PC.
        </p>
      </div>
      <button
        type="button"
        class="min-h-11 px-3.5 rounded-sm border border-border bg-surface-2 text-ui font-medium cursor-pointer hover:border-border-strong"
        :disabled="loading"
        @click="load"
      >{{ loading ? 'Revisando…' : 'Revisar cuota' }}</button>
    </div>

    <ol class="m-0 p-0 list-none flex flex-col gap-2">
      <li
        v-for="(t, i) in tiers"
        :key="t.id"
        class="p-3 bg-surface border border-border rounded-lg flex flex-col md:flex-row md:items-center gap-3"
      >
        <div class="flex items-center gap-2 md:w-72 min-w-0">
          <span class="w-6 text-center text-xs text-muted-foreground">{{ i + 1 }}</span>
          <span
            class="w-2.5 h-2.5 rounded-full shrink-0"
            :class="statusOf(t.id).ready ? 'bg-primary' : 'bg-border-strong'"
            aria-hidden="true"
          />
          <div class="min-w-0">
            <div class="text-ui font-medium">{{ t.label }}</div>
            <div class="text-xs text-muted-foreground truncate">
              {{ statusOf(t.id).ready ? `Lista · ${statusOf(t.id).model}` : (statusOf(t.id).block || 'Apagada') }}
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3 flex-1 text-ui">
          <label class="inline-flex items-center gap-1.5 min-h-11 cursor-pointer">
            <input v-model="t.enabled" type="checkbox" class="w-4 h-4" />
            Activa
          </label>
          <label v-if="t.kind === 'agy'" class="inline-flex items-center gap-1.5 min-h-11 cursor-pointer">
            <input v-model="t.browser" type="checkbox" class="w-4 h-4" />
            Usa navegador
          </label>
          <template v-if="t.minPct">
            <label class="inline-flex items-center gap-1.5">
              Mín. semanal
              <input v-model.number="t.minPct.weekly" type="number" min="0" max="100" class="w-16 min-h-9 px-2 rounded-sm border border-border bg-surface-2" />
              %
            </label>
            <label class="inline-flex items-center gap-1.5">
              Mín. 5 h
              <input v-model.number="t.minPct['5h']" type="number" min="0" max="100" class="w-16 min-h-9 px-2 rounded-sm border border-border bg-surface-2" />
              %
            </label>
          </template>
        </div>

        <div class="flex gap-1">
          <button type="button" class="w-11 h-11 rounded-sm border border-border cursor-pointer disabled:opacity-40" :disabled="i === 0" :aria-label="`Subir ${t.label}`" @click="move(i, -1)">
            <ArrowUp :size="16" />
          </button>
          <button type="button" class="w-11 h-11 rounded-sm border border-border cursor-pointer disabled:opacity-40" :disabled="i === tiers.length - 1" :aria-label="`Bajar ${t.label}`" @click="move(i, 1)">
            <ArrowDown :size="16" />
          </button>
        </div>
      </li>
    </ol>

    <p v-if="!ollama.length" class="m-0 text-xs text-muted-foreground">
      Ollama no tiene modelos. Para usarlo: instala Ollama y descarga uno local (<code>ollama pull qwen3:8b</code>) o, para su nube,
      inicia sesión con <code>ollama signin</code> y agrega un modelo con sufijo <code>-cloud</code>.
    </p>

    <div>
      <button
        type="button"
        class="min-h-11 px-4 rounded-sm border border-primary text-primary text-ui font-medium cursor-pointer disabled:opacity-50"
        :disabled="saving"
        @click="save"
      >{{ saving ? 'Guardando…' : 'Guardar escalera' }}</button>
    </div>
  </section>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ArrowDown, ArrowUp } from 'lucide-vue-next';
import { api, toast } from '@/store';

const tiers = ref([]);
const status = ref([]);
const ollama = ref([]);
const loading = ref(false);
const saving = ref(false);

const statusOf = (id) => status.value.find((s) => s.id === id) || {};

async function load() {
  loading.value = true;
  try {
    const d = await api('/api/ladder');
    tiers.value = d.tiers.map((t) => ({ ...t, enabled: t.enabled !== false, minPct: t.minPct ? { ...t.minPct } : null }));
    status.value = d.status;
    ollama.value = d.ollamaModels || [];
  } catch (e) {
    toast(`No se pudo cargar la escalera: ${e.message}`);
  } finally {
    loading.value = false;
  }
}

function move(i, d) {
  const list = tiers.value;
  [list[i], list[i + d]] = [list[i + d], list[i]];
}

async function save() {
  saving.value = true;
  try {
    const d = await api('/api/ladder', 'POST', { tiers: tiers.value });
    toast(d.message);
    await load();
  } catch (e) {
    toast(e.message);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>
