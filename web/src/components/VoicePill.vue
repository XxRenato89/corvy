<template>
  <button v-if="v?.config?.enabled" type="button" class="inline-flex items-center gap-2 min-h-8 px-2.5 rounded-full border border-border bg-transparent text-xs text-muted-foreground cursor-pointer hover:text-foreground"
    :title="speaking ? 'Detener la voz' : 'Ajustes de voz'" @click="act">
    <span class="size-2 rounded-full" :class="[color, busy ? 'animate-pulse motion-reduce:animate-none' : '']" aria-hidden="true"></span>
    <span role="status">{{ label }}</span>
  </button>
</template>

<script setup>
import { computed } from 'vue';
import { api, store } from '@/store';

const v = computed(() => store.voice);
const LABELS = { off: 'Voz en pausa', idle: 'Oye Corvy', listening: 'Escuchando', thinking: 'Pensando', executing: 'Ejecutando', speaking: 'Hablando' };
// Mismos colores que el orbe del escritorio (rust-daemon/src/orb.rs).
const COLORS = { off: 'bg-border-strong', idle: 'bg-muted-foreground', listening: 'bg-cyan-400', thinking: 'bg-indigo-400', executing: 'bg-amber-400', speaking: 'bg-emerald-400' };
const label = computed(() => LABELS[v.value.state] || LABELS.idle);
const color = computed(() => COLORS[v.value.state] || COLORS.idle);
const busy = computed(() => !['off', 'idle'].includes(v.value.state));
const speaking = computed(() => v.value.state === 'speaking');
function act() {
  if (speaking.value) api('/api/voice/stop', 'POST', {}).catch(() => {});
  else store.tab = 'perfil';
}
</script>
