<template>
  <!-- Menú de tres puntos: el contenido llega por el slot, que recibe close() para cerrarlo después de una acción. -->
  <div ref="root" class="relative" @keydown.esc.stop="open = false">
    <button
      type="button"
      class="w-9 h-9 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition-colors"
      :class="open ? 'bg-muted text-foreground' : ''"
      :aria-label="label"
      :title="label"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.stop="open = !open"
    >
      <MoreHorizontal class="size-4.5" aria-hidden="true" />
    </button>
    <div
      v-if="open"
      role="menu"
      class="absolute right-0 top-full mt-1.5 z-40 min-w-56 p-1.5 rounded-lg border border-border bg-surface shadow-2xl flex flex-col gap-0.5"
      @click.stop
    >
      <slot :close="() => (open = false)" />
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { MoreHorizontal } from 'lucide-vue-next';

defineProps({ label: { type: String, default: 'Más opciones' } });
const open = ref(false);
const root = ref(null);
const onDoc = (e) => { if (open.value && root.value && !root.value.contains(e.target)) open.value = false; };
onMounted(() => document.addEventListener('click', onDoc));
onBeforeUnmount(() => document.removeEventListener('click', onDoc));
</script>
