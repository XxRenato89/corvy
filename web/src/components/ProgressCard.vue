<template>
  <section class="mt-2 mb-2 w-full max-w-md rounded-lg border border-border bg-surface p-3" :aria-label="`Avance: ${progress.title}`">
    <div class="flex items-baseline gap-3">
      <p class="m-0 min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{{ progress.title }}</p>
      <span class="shrink-0 font-mono text-lg font-semibold tabular-nums text-primary">{{ progress.pct }}%</span>
    </div>
    <div class="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progress.pct" :aria-label="`Avance de ${progress.title}`">
      <div class="progress-fill h-full rounded-full bg-primary" :style="{ width: `${Math.max(2, progress.pct)}%` }"></div>
    </div>
    <ol class="m-0 mt-3 flex list-none gap-1 p-0">
      <li v-for="s in progress.stages" :key="s.name" class="min-w-0 flex-1 text-center" :aria-current="s.state === 'now' ? 'step' : undefined">
        <span class="mx-auto flex size-5 items-center justify-center rounded-full border" :class="s.state === 'done' ? 'border-primary bg-primary text-background' : s.state === 'now' ? 'border-primary text-primary' : 'border-border text-muted-foreground'" aria-hidden="true">
          <Check v-if="s.state === 'done'" class="size-3" />
          <span v-else class="size-1.5 rounded-full bg-current" :class="s.state === 'now' && 'motion-safe:animate-pulse'"></span>
        </span>
        <span class="mt-1 block truncate text-2xs" :class="s.state === 'now' ? 'font-semibold text-foreground' : 'text-muted-foreground'">{{ s.name }}</span>
      </li>
    </ol>
    <p class="m-0 mt-2 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
      <span>{{ progress.detail }}</span>
      <span v-if="left" class="tabular-nums">{{ left }}</span>
    </p>
  </section>
</template>

<script setup>
/** Avance de un trabajo largo dentro del chat: etapas, porcentaje y cuánto falta. */
import { computed } from 'vue';
import { Check } from 'lucide-vue-next';

const props = defineProps({ progress: { type: Object, required: true } });
const left = computed(() => {
  const s = props.progress.eta;
  if (s === null || s === undefined) return '';
  return s < 50 ? 'falta menos de 1 min' : `faltan unos ${Math.max(1, Math.round(s / 60))} min`;
});
</script>

<style scoped>
.progress-fill { transition: width 0.8s ease-out; }
@media (prefers-reduced-motion: reduce) { .progress-fill { transition: none; } }
</style>
