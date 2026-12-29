<template>
  <!-- Pantalla "Herramientas" del diseño Corvi: cada tarjeta abre un chat nuevo con el pedido listo para completar. -->
  <div class="flex flex-col gap-5 md:gap-6">
    <div class="flex items-start justify-between gap-6">
      <div class="min-w-0">
        <span class="eyebrow">Tu espacio de trabajo</span>
        <h2 class="m-0 mt-4 font-display headline text-[32px] md:text-[42px] text-foreground">Una caja de herramientas.<br><em>Sin techo para tus ideas.</em></h2>
        <p class="m-0 mt-3 text-sm md:text-[15px] text-muted-foreground">Un pequeño empujón para cada cosa que quieres hacer.</p>
      </div>
      <span class="hidden md:grid place-items-center w-16 h-16 shrink-0 rounded-2xl bg-soft text-primary -rotate-6"><LayoutGrid class="size-8" aria-hidden="true" /></span>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar herramientas">
        <button
          v-for="f in FILTERS"
          :key="f"
          type="button"
          :aria-pressed="filter === f"
          class="min-h-11 px-3 rounded-full border text-sm font-medium cursor-pointer transition-colors"
          :class="filter === f ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-transparent text-subtle hover:text-foreground'"
          @click="filter = f"
        >{{ f }}</button>
      </div>
      <span class="text-xs text-muted-foreground">Un aliado para cada idea</span>
    </div>

    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3.5">
      <button
        v-for="t in shown"
        :key="t.name"
        type="button"
        class="group flex flex-col gap-3 p-5 md:p-6 rounded-xl border border-border bg-surface-2 text-left cursor-pointer hover:border-border-strong hover:bg-surface transition-colors"
        @click="useTool(t)"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="grid place-items-center w-11 h-11 rounded-lg" :class="t.tone"><component :is="t.icon" class="size-5.5" aria-hidden="true" /></span>
          <span class="px-2.5 py-1 rounded-full border border-border text-2xs text-muted-foreground">{{ t.category }}</span>
        </div>
        <h3 class="m-0 mt-2 font-display text-lg font-semibold tracking-[-0.02em] text-foreground">{{ t.name }}</h3>
        <p class="m-0 text-ui text-muted-foreground">{{ t.description }}</p>
        <span class="mt-auto pt-2 inline-flex items-center gap-1.5 text-ui font-medium text-primary">
          Vamos a crear <ArrowUpRight class="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
        </span>
      </button>
    </div>

    <TeachCard />

    <!-- Estudio rápido de Imagen y Voz (sin API key usando agy / Windows Speech, o Gemini API directo si hay clave) -->
    <div class="rounded-xl border border-border bg-surface-2 p-5 md:p-6 flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="grid place-items-center w-9 h-9 rounded-lg bg-soft text-primary"><Image class="size-4.5" aria-hidden="true" /></span>
          <div>
            <h3 class="m-0 font-display text-base font-semibold text-foreground">Estudio rápido: Imagen y Voz</h3>
            <p class="m-0 text-xs text-muted-foreground">Genera imágenes o audio WAV directo desde el panel.</p>
          </div>
        </div>
        <span v-if="studioBackend" class="px-2.5 py-1 rounded-full border border-border text-2xs text-muted-foreground">Motor: {{ studioBackend }}</span>
      </div>

      <div class="grid grid-cols-1 @2xl/panel:grid-cols-2 gap-4">
        <form class="flex flex-col gap-2.5" @submit.prevent="runImage">
          <label for="tool-image" class="text-sm font-medium text-muted-foreground">Generar imagen</label>
          <div class="flex gap-2">
            <input
              id="tool-image"
              v-model="imgPrompt"
              type="text"
              placeholder="Ej: Un cuervo minimalista estilo neón"
              class="flex-1 min-w-0 h-10 px-3 rounded-lg border border-border bg-surface text-ui text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
            />
            <button
              type="submit"
              :disabled="imgBusy || !imgPrompt.trim()"
              class="h-10 px-4 rounded-lg bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50"
            >{{ imgBusy ? 'Creando…' : 'Crear' }}</button>
          </div>
          <div v-if="imgUrl" class="mt-1 flex flex-col gap-2">
            <img :src="imgUrl" alt="Imagen generada" class="max-h-56 w-auto rounded-lg border border-border object-contain bg-surface" />
            <a :href="imgUrl" download class="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
              <Download class="size-3.5" aria-hidden="true" /> Descargar imagen
            </a>
          </div>
        </form>

        <form class="flex flex-col gap-2.5" @submit.prevent="runTts">
          <label for="tool-tts" class="text-sm font-medium text-muted-foreground">Texto a voz (WAV)</label>
          <div class="flex gap-2">
            <input
              id="tool-tts"
              v-model="ttsText"
              type="text"
              placeholder="Ej: Buenos días, aquí tienes tu resumen."
              class="flex-1 min-w-0 h-10 px-3 rounded-lg border border-border bg-surface text-ui text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
            />
            <button
              type="submit"
              :disabled="ttsBusy || !ttsText.trim()"
              class="h-10 px-4 rounded-lg border border-border bg-surface text-foreground text-ui font-semibold cursor-pointer hover:border-primary disabled:opacity-50"
            >{{ ttsBusy ? 'Generando…' : 'Hablar' }}</button>
          </div>
          <audio v-if="ttsUrl" :src="ttsUrl" controls class="w-full h-10 mt-1" />
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import TeachCard from '@/components/TeachCard.vue';
import { computed, onMounted, ref } from 'vue';
import { ArrowUpRight, Code2, Download, FileText, Globe, Image, LayoutGrid, PenLine, Sparkles } from 'lucide-vue-next';
import { api, store, toast } from '@/store';

const FILTERS = ['Todas', 'Creatividad', 'Productividad', 'Desarrollo'];
const TOOLS = [
  { icon: PenLine, name: 'Estudio de escritura', category: 'Creatividad', tone: 'bg-soft text-primary', description: 'Encuentra las palabras que tu idea estaba buscando.', prompt: 'Actúa como mi compañero de escritura. Quiero crear un texto con una voz propia.' },
  { icon: Sparkles, name: 'Mesa de ideas', category: 'Creatividad', tone: 'bg-soft text-serif', description: 'Conecta puntos. Rompe patrones. Prueba algo nuevo.', prompt: 'Hagamos una sesión de brainstorming. Pregúntame sobre mi proyecto.' },
  { icon: FileText, name: 'Lectura inteligente', category: 'Productividad', tone: 'bg-soft-cool text-cool', description: 'Menos páginas, más claridad. Ve a lo importante.', prompt: 'Quiero analizar un documento. Indícame cómo compartirlo y qué podemos extraer de él.' },
  { icon: Code2, name: 'Compañero de código', category: 'Desarrollo', tone: 'bg-tertiary text-tertiary-foreground', description: 'De «¿y si…?» a tu primera línea de código.', prompt: 'Sé mi compañero de programación. Ayúdame a planificar y construir un proyecto.' },
  { icon: Globe, name: 'Sin fronteras', category: 'Productividad', tone: 'bg-soft text-primary', description: 'Traduce ideas sin perder lo que las hace tuyas.', prompt: 'Ayúdame a traducir un texto conservando su tono y su intención.' },
  { icon: LayoutGrid, name: 'Del caos al plan', category: 'Productividad', tone: 'bg-soft-cool text-cool', description: 'Ordena tus ideas y encuentra el siguiente paso.', prompt: 'Tengo varias ideas y necesito un plan de acción. Ayúdame a organizarlas.' }
];

const filter = ref('Todas');
const shown = computed(() => TOOLS.filter((t) => filter.value === 'Todas' || t.category === filter.value));

// Abre un chat nuevo con el nombre de la herramienta y el pedido escrito, sin enviarlo: lo completas tú.
function useTool(t) {
  store.chatPrefill = { text: t.prompt, newThread: true, title: t.name, send: false };
  store.tab = 'chat';
}

const studioBackend = ref('');
const imgPrompt = ref('');
const imgBusy = ref(false);
const imgUrl = ref('');
const ttsText = ref('');
const ttsBusy = ref(false);
const ttsUrl = ref('');

onMounted(() => {
  api('/api/gemini/status').then((r) => { studioBackend.value = r?.backend || ''; }).catch(() => {});
});

async function runImage() {
  if (imgBusy.value || !imgPrompt.value.trim()) return;
  imgBusy.value = true;
  try {
    const r = await api('/api/gemini/image', 'POST', { prompt: imgPrompt.value.trim() });
    imgUrl.value = r.downloadUrl || '';
    toast('Imagen lista');
  } catch (e) {
    toast(`Error creando imagen: ${e.message}`);
  } finally {
    imgBusy.value = false;
  }
}

async function runTts() {
  if (ttsBusy.value || !ttsText.value.trim()) return;
  ttsBusy.value = true;
  try {
    const r = await api('/api/gemini/tts', 'POST', { text: ttsText.value.trim() });
    ttsUrl.value = r.downloadUrl || '';
  } catch (e) {
    toast(`Error generando voz: ${e.message}`);
  } finally {
    ttsBusy.value = false;
  }
}
</script>
