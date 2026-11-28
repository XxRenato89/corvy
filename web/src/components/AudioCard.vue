<template>
  <!-- Tarjeta de audio del chat: reproducir, onda que avanza, frase donde se menciona, compartir y transcripción. -->
  <div class="mt-2.5 max-w-110 p-3.5 rounded-[20px] whitespace-normal bg-surface border border-border flex flex-col gap-2.5">
    <div class="flex items-center gap-3">
      <button
        type="button"
        class="w-11 h-11 shrink-0 rounded-full flex items-center justify-center bg-primary text-primary-foreground hover:brightness-110 transition-all"
        :aria-label="playing ? `Pausar ${name}` : `Reproducir ${name}`"
        @click="toggle"
      >
        <Play v-if="!playing" class="w-4.5 h-4.5 fill-current ml-0.5" aria-hidden="true" />
        <Pause v-else class="w-4.5 h-4.5 fill-current" aria-hidden="true" />
      </button>
      <!-- Tocar la onda adelanta o retrocede. -->
      <div
        class="flex-1 min-w-0 h-8 flex items-center gap-0.75 cursor-pointer rounded-md"
        role="slider"
        tabindex="0"
        :aria-label="`Posición en ${name}`"
        aria-valuemin="0"
        :aria-valuemax="Math.round(duration) || 0"
        :aria-valuenow="Math.round(current)"
        @click="seek"
        @keydown.right.prevent="skip(5)"
        @keydown.left.prevent="skip(-5)"
      >
        <span
          v-for="(h, i) in bars"
          :key="i"
          :style="{ height: `${h}px` }"
          class="flex-1 max-w-1 rounded-sm transition-colors"
          :class="i / bars.length < progress ? 'bg-primary' : 'bg-border-strong'"
        ></span>
      </div>
      <span class="text-xs text-muted-foreground min-w-9 text-right font-mono tabular-nums">{{ timeLabel }}</span>
    </div>

    <p v-if="quote" class="m-0 text-sm leading-normal">«…{{ quote }}…»</p>
    <span class="text-2xs text-muted-foreground break-all font-mono tabular-nums">{{ name }}</span>

    <div class="flex flex-wrap gap-2">
      <Button v-if="inApp" type="button" variant="chip" size="sm" @click="share">Compartir</Button>
      <Button v-else as="a" variant="chip" size="sm" class="no-underline" :href="href" :download="name">Descargar</Button>
      <Button type="button" variant="chip" size="sm" :aria-expanded="showText" @click="toggleText">
        {{ loadingText ? 'Transcribiendo…' : showText ? 'Ocultar transcripción' : 'Transcripción' }}
      </Button>
    </div>
    <p v-if="showText && transcript != null" class="m-0 text-ui leading-relaxed text-muted-foreground whitespace-pre-wrap pt-2 border-t border-border">
      {{ transcript || '(No se escucha voz en este audio.)' }}
    </p>

    <audio ref="el" :src="inlineHref" preload="metadata" @loadedmetadata="onMeta" @timeupdate="onTime" @play="playing = true" @pause="playing = false" @ended="onEnded"></audio>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { Pause, Play } from 'lucide-vue-next';
import { api, store, toast } from '@/store';
import Button from '@/components/ui/Button.vue';

const props = defineProps({ path: { type: String, required: true }, quote: { type: String, default: '' } });

const name = computed(() => String(props.path).split(/[\\/]/).pop());
const href = computed(() => `/api/download?path=${encodeURIComponent(props.path)}${store.dlToken ? `&dl=${encodeURIComponent(store.dlToken)}` : ''}`);
const inlineHref = computed(() => `${href.value}&inline=1`);
const inApp = typeof window !== 'undefined' && !!window.ReactNativeWebView;

// Onda decorativa estable por archivo (no es la forma real del audio): misma ruta, mismas barras.
const bars = computed(() => {
  let seed = [...props.path].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return Array.from({ length: 28 }, () => { seed = (seed * 1103515245 + 12345) >>> 0; return 6 + (seed % 21); });
});

const el = ref(null);
const playing = ref(false);
const duration = ref(0);
const current = ref(0);
const progress = computed(() => (duration.value ? current.value / duration.value : 0));
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// Mientras suena muestra lo que queda; detenido, el largo total.
const timeLabel = computed(() => (!duration.value || !Number.isFinite(duration.value) ? '--:--' : playing.value || current.value ? fmt(Math.max(0, duration.value - current.value)) : fmt(duration.value)));

function onMeta() { duration.value = el.value.duration; }
function onTime() { current.value = el.value.currentTime; }
function onEnded() { playing.value = false; current.value = 0; }
function toggle() {
  const a = el.value;
  if (!a) return;
  if (a.paused) a.play().catch(() => toast('No pude reproducir este audio aquí'));
  else a.pause();
}
function seek(e) {
  if (!duration.value) return;
  const r = e.currentTarget.getBoundingClientRect();
  el.value.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration.value;
}
function skip(sec) { if (duration.value) el.value.currentTime = Math.max(0, Math.min(duration.value, el.value.currentTime + sec)); }

function share() {
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'share_file', url: new URL(href.value, location.href).href, name: name.value }));
  toast('Preparando para compartir…');
}

const showText = ref(false);
const transcript = ref(null);
const loadingText = ref(false);
async function toggleText() {
  if (showText.value) { showText.value = false; return; }
  if (transcript.value == null) {
    loadingText.value = true;
    try { transcript.value = (await api(`/api/audio/text?path=${encodeURIComponent(props.path)}`)).text || ''; } catch (e) { toast(e.message); loadingText.value = false; return; }
    loadingText.value = false;
  }
  showText.value = true;
}
</script>
