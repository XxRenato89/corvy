<template>
  <!-- Entrega de archivos en el chat: uno solo con botones grandes; varios, en una lista compacta. -->
  <section class="mt-3 w-full max-w-110 overflow-hidden rounded-2xl border border-border bg-surface-2/60 text-left whitespace-normal" :aria-label="files.length > 1 ? `${files.length} archivos` : 'Archivo'">
    <div v-if="files.length > 1" class="border-b border-border px-3.5 py-2 text-xs font-medium text-muted-foreground">{{ files.length }} archivos</div>
    <ul class="m-0 list-none p-0 divide-y divide-border">
      <li v-for="c in cards" :key="c.path" class="min-w-0">
        <div class="flex min-w-0 items-center gap-3 p-3">
          <span class="grid size-11 shrink-0 place-items-center rounded-xl font-mono text-2xs font-semibold" :class="c.tone" aria-hidden="true">{{ c.badge }}</span>
          <span class="min-w-0 flex-1">
            <span class="line-clamp-2 text-sm font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{{ c.name }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">{{ c.detail }}</span>
          </span>
          <template v-if="files.length > 1">
            <button v-if="c.preview" type="button" :class="ICON" :aria-label="`Ver ${c.name}`" title="Ver" @click="$emit('open', c.path)"><Eye class="size-4.5" aria-hidden="true" /></button>
            <button v-if="inApp" type="button" :class="ICON" :aria-label="`Guardar o compartir ${c.name}`" title="Guardar o compartir" @click="$emit('share', c.path)"><Share2 class="size-4.5" aria-hidden="true" /></button>
            <a v-else :href="downloadHref(c.path)" :download="c.name" :class="ICON" :aria-label="`Descargar ${c.name}`" title="Descargar"><Download class="size-4.5" aria-hidden="true" /></a>
          </template>
        </div>
        <div v-if="files.length === 1" class="flex gap-2 px-3 pb-3">
          <button v-if="c.preview" type="button" :class="[BTN, MAIN]" @click="$emit('open', c.path)"><Eye class="size-4" aria-hidden="true" />Ver</button>
          <button v-if="inApp" type="button" :class="[BTN, c.preview ? SECOND : MAIN]" @click="$emit('share', c.path)"><Share2 class="size-4" aria-hidden="true" />{{ c.preview ? 'Guardar' : 'Guardar o compartir' }}</button>
          <a v-else :href="downloadHref(c.path)" :download="c.name" :class="[BTN, c.preview ? SECOND : MAIN]"><Download class="size-4" aria-hidden="true" />Descargar</a>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { computed, watch } from 'vue';
import { Download, Eye, Share2 } from 'lucide-vue-next';
import { baseName, downloadHref, fileCardMeta, fileSizes, fmtSize, isPreviewableFile, loadFileSizes } from '@/lib/fileViewer';
import { inApp } from '@/store';

const props = defineProps({ files: { type: Array, required: true } });
defineEmits(['open', 'share']);

const ICON = 'grid size-11 shrink-0 place-items-center rounded-xl border-0 bg-transparent text-subtle no-underline cursor-pointer hover:bg-surface-2 hover:text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring';
const BTN = 'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold no-underline cursor-pointer transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const MAIN = 'border-0 bg-primary text-primary-foreground hover:brightness-110';
const SECOND = 'border border-border-strong bg-transparent text-foreground hover:bg-surface-2';

const cards = computed(() => props.files.map((path) => {
  const meta = fileCardMeta(path);
  return { path, ...meta, name: baseName(path), preview: isPreviewableFile(path), detail: [meta.label, fmtSize(fileSizes[path])].filter(Boolean).join(' · ') };
}));

watch(() => props.files.join('\n'), () => loadFileSizes(props.files), { immediate: true });
</script>
