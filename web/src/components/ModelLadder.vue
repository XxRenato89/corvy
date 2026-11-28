<template>
  <section class="flex flex-col gap-4" aria-labelledby="ladder-title">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h3 id="ladder-title" class="m-0 font-display text-xl font-medium tracking-[-0.02em]">Escalera de modelos</h3>
        <p class="m-0 mt-1 max-w-2xl text-xs text-muted-foreground">
          Corvy usa el primer escalón con cuota y, si baja de su mínimo, sigue con el de abajo sin cortar el trabajo.
          Arrastra los escalones para cambiar el orden; los cambios se guardan solos.
        </p>
      </div>
      <button
        type="button"
        class="min-h-9 px-3.5 rounded-md border border-border bg-surface-2 text-ui font-medium cursor-pointer hover:border-border-strong"
        :disabled="loading"
        @click="load"
      >{{ loading ? 'Revisando…' : 'Revisar cuota' }}</button>
    </div>

    <ol class="m-0 p-0 list-none flex flex-col gap-2">
      <li
        v-for="(t, i) in tiers"
        :key="t.id"
        v-bind="handlers(i)"
        class="group flex items-center gap-3 p-3 pr-2 rounded-xl border bg-surface-2 transition-[margin,border-color,opacity] cursor-grab active:cursor-grabbing"
        :class="[
          dragOver === i && dragFrom !== i ? 'border-primary' : 'border-border',
          dragFrom === i ? 'opacity-40' : '',
          t.enabled ? '' : 'opacity-60'
        ]"
        :style="{ marginLeft: `${Math.min(i, 5) * 14}px` }"
      >
        <GripVertical class="size-4.5 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
        <span
          class="grid place-items-center w-8 h-8 shrink-0 rounded-full text-xs font-semibold tabular-nums"
          :class="statusOf(t.id).ready && t.enabled ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'"
        >{{ i + 1 }}</span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="text-sm font-semibold text-foreground">{{ t.label }}</span>
            <span v-if="!t.enabled" class="px-2 py-0.5 rounded-full bg-muted text-2xs text-muted-foreground">Apagado</span>
            <span v-if="t.kind === 'agy' && t.browser" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs"><Globe class="size-3" aria-hidden="true" /> Navegador</span>
            <span v-if="t.minPct" class="px-2 py-0.5 rounded-full border border-border text-2xs text-muted-foreground tabular-nums">Mín. {{ t.minPct.weekly || 0 }}% sem · {{ t.minPct['5h'] || 0 }}% 5 h</span>
          </div>
          <div class="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground truncate">
            <span class="w-1.5 h-1.5 rounded-full shrink-0" :class="statusOf(t.id).ready ? 'bg-ok' : 'bg-border-strong'" aria-hidden="true"></span>
            {{ statusOf(t.id).ready ? `Listo · ${statusOf(t.id).model}` : (statusOf(t.id).block || 'Sin cuota o apagado') }}
          </div>
        </div>
        <span v-if="saving && savingId === t.id" class="text-2xs text-muted-foreground">Guardando…</span>

        <KebabMenu :label="`Opciones de ${t.label}`">
          <template #default="{ close }">
            <button type="button" role="menuitem" :class="ITEM" @click="toggle(t, 'enabled'); close()">
              <Power class="size-4" aria-hidden="true" /> {{ t.enabled ? 'Apagar este escalón' : 'Activar este escalón' }}
            </button>
            <button v-if="t.kind === 'agy'" type="button" role="menuitem" :class="ITEM" @click="toggle(t, 'browser'); close()">
              <Globe class="size-4" aria-hidden="true" /> {{ t.browser ? 'No usar navegador' : 'Usar navegador y PC' }}
            </button>
            <div v-if="t.minPct" class="px-2.5 py-2 flex flex-col gap-2 border-y border-border my-1">
              <span class="text-2xs font-semibold tracking-[0.12em] uppercase text-muted-foreground">Mínimo de cuota</span>
              <label class="flex items-center justify-between gap-3 text-[13px]">
                Semanal
                <span class="inline-flex items-center gap-1"><input v-model.number="t.minPct.weekly" type="number" min="0" max="100" class="w-16 min-h-8 px-2 rounded-md border border-border bg-field text-right tabular-nums" @change="saveSoon(t)" /> %</span>
              </label>
              <label class="flex items-center justify-between gap-3 text-[13px]">
                Cada 5 horas
                <span class="inline-flex items-center gap-1"><input v-model.number="t.minPct['5h']" type="number" min="0" max="100" class="w-16 min-h-8 px-2 rounded-md border border-border bg-field text-right tabular-nums" @change="saveSoon(t)" /> %</span>
              </label>
            </div>
            <button type="button" role="menuitem" :class="ITEM" :disabled="i === 0" @click="reorder(i, i - 1); close()">
              <ArrowUp class="size-4" aria-hidden="true" /> Subir un escalón
            </button>
            <button type="button" role="menuitem" :class="ITEM" :disabled="i === tiers.length - 1" @click="reorder(i, i + 1); close()">
              <ArrowDown class="size-4" aria-hidden="true" /> Bajar un escalón
            </button>
          </template>
        </KebabMenu>
      </li>
    </ol>

    <p v-if="!ollama.length" class="m-0 text-xs text-muted-foreground">
      Ollama no tiene modelos. Para usarlo instala Ollama y descarga uno local (<code>ollama pull qwen3:8b</code>) o, para su nube,
      inicia sesión con <code>ollama signin</code> y agrega un modelo con sufijo <code>-cloud</code>.
    </p>
  </section>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ArrowDown, ArrowUp, Globe, GripVertical, Power } from 'lucide-vue-next';
import KebabMenu from './ui/KebabMenu.vue';
import { moveItem, useDragSort } from '@/lib/dragsort';
import { api, toast } from '@/store';

const ITEM = 'flex items-center gap-2.5 w-full min-h-9 px-2.5 rounded-md border-0 bg-transparent text-left text-[13px] text-foreground cursor-pointer hover:bg-muted disabled:opacity-40 disabled:cursor-default';

const tiers = ref([]);
const status = ref([]);
const ollama = ref([]);
const loading = ref(false);
const saving = ref(false);
const savingId = ref('');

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

// Cada cambio se guarda al tiro (orden, activar, navegador); los mínimos esperan a que termines de escribir.
async function save(id = '') {
  saving.value = true;
  savingId.value = id;
  try {
    const d = await api('/api/ladder', 'POST', { tiers: tiers.value });
    toast(d.message || 'Escalera guardada');
    await load();
  } catch (e) {
    toast(e.message);
    await load();
  } finally {
    saving.value = false;
    savingId.value = '';
  }
}
let timer = null;
function saveSoon(t) { clearTimeout(timer); timer = setTimeout(() => save(t.id), 500); }

function reorder(from, to) {
  tiers.value = moveItem(tiers.value, from, to);
  save(tiers.value[to]?.id);
}
function toggle(t, key) {
  t[key] = !t[key];
  save(t.id);
}
const { dragFrom, dragOver, handlers } = useDragSort(reorder);

onMounted(load);
</script>
