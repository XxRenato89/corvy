<template>
  <section class="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3.5 md:px-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="model-status-title">
    <div class="flex-1 md:flex-none min-w-0">
      <h3 id="model-status-title" class="m-0 text-3xs font-semibold tracking-[0.1em] uppercase text-muted-foreground">Responde ahora</h3>
      <p v-if="error" class="m-0 text-xs text-muted-foreground">{{ error }}</p>
      <p v-else-if="current" class="m-0 flex items-baseline gap-1.5 min-w-0" :title="current.browser ? 'Usa el navegador' : 'Solo texto y código'">
        <span class="text-md font-semibold">{{ current.label }}</span>
        <span class="font-mono text-xs text-primary truncate">{{ current.model }}</span>
      </p>
      <p v-else-if="loaded" class="m-0 text-ui">Ningún modelo tiene cuota ahora. Conecta un proveedor gratuito en Uso de IA.</p>
      <p v-else class="m-0 text-xs text-muted-foreground">Consultando modelos…</p>
    </div>

    <span class="hidden md:block w-px h-9 bg-border" aria-hidden="true"></span>

    <ul class="m-0 p-0 list-none flex flex-wrap gap-2 flex-1 min-w-0 order-last md:order-none basis-full md:basis-0">
      <li
        v-for="s in status"
        :key="s.id"
        class="inline-flex items-center gap-2 pl-2.5 pr-3 py-1 rounded-full border text-xs"
        :class="s === current ? 'bg-soft border-primary/60' : 'bg-sidebar/60 border-border'"
        :title="s.ready ? s.model : s.block"
      >
        <span
          class="w-1.75 h-1.75 rounded-full shrink-0"
          :class="s === current ? 'bg-primary' : s.ready ? 'bg-ok' : 'bg-border-strong'"
          aria-hidden="true"
        />
        <span class="font-medium" :class="s.ready ? '' : 'text-muted-foreground'">{{ s.label }}</span>
        <span class="text-muted-foreground">{{ s === current ? 'en uso' : s.ready ? 'lista' : shortBlock(s.block) }}</span>
      </li>
    </ul>

    <button
      type="button"
      class="shrink-0 min-h-10 px-4 rounded-sm border border-border bg-surface text-ui font-semibold cursor-pointer hover:border-border-strong transition-colors"
      @click="emitGoIa"
    >Configurar</button>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api, store } from '@/store';

const status = ref([]);
const loaded = ref(false);
const error = ref('');
let timer = null;

// La primera familia lista, en el orden de la escalera, es la que atiende el próximo pedido.
const current = computed(() => status.value.find((s) => s.ready && s.enabled) || null);

// "semanal en 0 % (mínimo 30 %), vuelve en 4d 17h" -> "vuelve en 4d 17h"
function shortBlock(b = '') {
  const m = b.match(/vuelve en (.+)$/);
  if (m) return `vuelve en ${m[1]}`;
  if (/sin modelos/.test(b)) return 'sin modelos';
  if (/sin agy/.test(b)) return 'no instalado';
  return b ? 'sin cuota' : 'apagada';
}

async function load() {
  try {
    const d = await api('/api/ladder');
    status.value = d.status;
    error.value = '';
  } catch (e) {
    error.value = `No pude revisar los modelos: ${e.message}`;
  } finally {
    loaded.value = true;
  }
}

function emitGoIa() {
  store.tab = 'cuota';
}

onMounted(() => {
  load();
  timer = setInterval(load, 5 * 60 * 1000);
});
onUnmounted(() => clearInterval(timer));
</script>
