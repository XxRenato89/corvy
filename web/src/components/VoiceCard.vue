<template>
  <section v-if="v" id="voz" class="p-5 rounded-xl border border-border bg-surface-2" aria-labelledby="vz-title">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 id="vz-title" class="m-0 flex items-center gap-2 text-sm font-semibold"><AudioLines class="size-4 text-primary" aria-hidden="true" /> Voz en el PC</h3>
        <p class="m-0 mt-1 text-xs text-muted-foreground" role="status">{{ summary }}</p>
      </div>
      <Switch v-if="v.installed" :model-value="v.config.enabled" aria-label="Escuchar Oye Corvy" @update:model-value="save({ enabled: $event })" />
    </div>

    <p v-if="v.installing.error || v.error" class="m-0 mt-3 text-xs text-bad">{{ v.installing.error || v.error }}</p>

    <div v-if="v.installing.running" class="mt-4">
      <div class="h-1.5 rounded-full bg-field overflow-hidden"><div class="h-full bg-primary transition-[width]" :style="{ width: `${v.installing.pct}%` }"></div></div>
      <p class="m-0 mt-2 text-xs text-muted-foreground">{{ v.installing.step }} · {{ v.installing.pct }} %</p>
    </div>
    <div v-else-if="!v.installed" class="mt-4">
      <Button @click="install('')">Instalar voz local ({{ v.sizeMb }} MB)</Button>
      <p class="m-0 mt-2 text-xs text-muted-foreground">Se instala una vez y funciona sin internet. El audio no sale de este PC.</p>
    </div>

    <template v-if="v.installed">
      <h4 class="m-0 mt-5 mb-2 text-xs font-medium text-muted-foreground">Voz de las respuestas</h4>
      <ul class="m-0 p-0 list-none flex flex-col" role="radiogroup" aria-label="Voz de las respuestas">
        <li v-for="x in v.voices" :key="x.id" class="flex items-center gap-2 border-t border-border first:border-t-0">
          <button type="button" role="radio" :aria-checked="v.config.voice === x.id" :disabled="!x.installed"
            class="flex-1 min-w-0 min-h-11 py-1.5 flex items-center gap-3 border-0 bg-transparent text-left text-foreground cursor-pointer disabled:cursor-default" @click="save({ voice: x.id })">
            <span class="size-4 shrink-0 rounded-full border-2 grid place-items-center" :class="v.config.voice === x.id ? 'border-primary' : 'border-border-strong'"><span v-if="v.config.voice === x.id" class="size-2 rounded-full bg-primary"></span></span>
            <span class="min-w-0"><span class="block text-ui font-medium">{{ x.name }}</span><span class="block text-xs text-muted-foreground truncate">{{ x.hint }}</span></span>
          </button>
          <button v-if="x.installed" type="button" class="size-9 grid place-items-center rounded-md border border-border bg-transparent text-foreground cursor-pointer hover:border-border-strong" :aria-label="playing === x.id ? `Detener a ${x.name}` : `Oír a ${x.name}`" @click="preview(x.id)">
            <LoaderCircle v-if="loading === x.id" class="size-4 animate-spin" aria-hidden="true" /><component :is="playing === x.id ? Square : Play" v-else class="size-4" aria-hidden="true" />
          </button>
          <Button v-else size="sm" variant="ghost" :disabled="v.installing.running" @click="install(x.id)">Descargar ({{ x.mb }} MB)</Button>
        </li>
      </ul>

      <label for="vz-speed" class="block mt-4 text-xs text-muted-foreground">Velocidad: {{ speedName }}</label>
      <input id="vz-speed" type="range" min="0.8" max="1.4" step="0.1" :value="v.config.speed" class="w-full accent-primary" @change="save({ speed: Number($event.target.value) })">

      <label for="vz-mic" class="block mt-3 mb-1.5 text-xs text-muted-foreground">Micrófono</label>
      <select id="vz-mic" :value="v.config.mic" class="w-full min-h-10 px-3 rounded-md border border-border bg-field text-foreground outline-none focus:border-primary" @focus="loadMics" @change="save({ mic: $event.target.value })">
        <option value="">El predeterminado de Windows</option>
        <option v-if="v.config.mic && !mics.some((m) => m.id === v.config.mic)" :value="v.config.mic">{{ v.config.mic }}</option>
        <option v-for="m in mics" :key="m.id" :value="m.id">{{ m.name }}</option>
      </select>

      <div class="mt-4 flex flex-col">
        <div v-for="o in options" :key="o.id" class="flex items-center justify-between gap-3 py-2.5 border-t border-border">
          <span class="min-w-0"><span class="block text-ui font-medium">{{ o.label }}</span><span class="block text-xs text-muted-foreground">{{ o.hint }}</span></span>
          <Switch :model-value="v.config[o.id]" :aria-label="o.label" @update:model-value="save({ [o.id]: $event })" />
        </div>
      </div>

      <div class="pt-3 border-t border-border">
        <div class="flex items-center justify-between gap-3">
          <span class="min-w-0"><span class="block text-ui font-medium">Responder solo a mi voz</span><span class="block text-xs text-muted-foreground">Ignora a otras personas, la TV y los videos. No es una contraseña.</span></span>
          <Switch v-if="v.owner" :model-value="v.config.voiceId" aria-label="Responder solo a mi voz" @update:model-value="save({ voiceId: $event })" />
        </div>
        <div v-if="training" class="mt-3 p-3 rounded-lg bg-soft" role="status">
          <p class="m-0 text-ui">{{ trainingText }}</p>
          <p v-if="training === 'voz'" class="m-0 mt-1.5 text-sm font-medium">«{{ phrases[Math.min(count, phrases.length - 1)] }}»</p>
          <Button size="sm" variant="ghost" class="mt-2" @click="train(training, false)">Cancelar</Button>
        </div>
        <div v-else class="mt-2.5 flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" :disabled="!v.listening" @click="train('voz')">{{ v.owner ? 'Grabar mi voz de nuevo' : 'Grabar mi voz' }}</Button>
          <Button size="sm" variant="ghost" :disabled="!v.listening" @click="train('palabra')">Practicar «Oye Corvy»</Button>
          <Button v-if="v.owner" size="sm" variant="ghost" @click="forget">Borrar mi voz</Button>
        </div>
        <p v-if="!v.listening && !training" class="m-0 mt-1.5 text-xs text-muted-foreground">Para grabar, primero enciende la escucha.</p>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api, store, toast } from '@/store';
import { AudioLines, LoaderCircle, Play, Square } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Switch from '@/components/ui/Switch.vue';

const v = computed(() => store.voice);
const mics = ref([]);
const playing = ref('');
const loading = ref('');
const training = ref('');
const count = ref(0);
const heard = ref('');
let audio = null;

const STATES = { off: 'Apagada', idle: 'Di «Oye Corvy» y tu orden', listening: 'Te escucho…', thinking: 'Pensando…', executing: 'Ejecutando…', speaking: 'Hablando…' };
const options = [
  { id: 'speak', label: 'Responder en voz alta', hint: 'Si lo apagas, la respuesta queda en el chat.' },
  { id: 'orb', label: 'Orbe en el escritorio', hint: 'Círculo en la esquina que muestra si escucho, pienso o hablo.' },
  { id: 'chime', label: 'Sonido al llamarme', hint: 'Suena cuando dices solo «Corvy» y espero tu orden.' },
  { id: 'pauseInGame', label: 'Pausar mientras juego', hint: 'Suelta el micrófono y la CPU durante una partida.' }
];
const phrases = [
  'Oye Corvy, abre el navegador y busca el clima de mañana.',
  'Oye Corvy, recuérdame llamar a mi mamá en veinte minutos.',
  'Oye Corvy, sube el volumen y pon la siguiente canción.',
  'Oye Corvy, dime qué pendientes tengo para esta semana.',
  'Oye Corvy, cierra todo lo que no estoy usando ahora.'
];

const summary = computed(() => {
  const s = v.value;
  if (!s.installed) return 'Háblale a Corvy sin tocar el teclado.';
  if (s.paused === 'reunion') return 'En pausa: estás grabando una reunión';
  if (s.paused === 'juego') return 'En pausa: estás jugando';
  if (s.config.enabled && !s.listening) return 'Abriendo el micrófono…';
  return STATES[s.state] || STATES.off;
});
const speedName = computed(() => `${Number(v.value.config.speed).toFixed(1)}×`);
const trainingText = computed(() => (training.value === 'voz'
  ? `Lee esta frase en voz alta (${count.value} de 5):`
  : `Di «Oye Corvy» (${count.value} de 4).${heard.value ? ` Entendí: «${heard.value}».` : ''}`));

watch(() => v.value?.training, (t) => {
  if (!t || !training.value) return;
  if (t.count) count.value = t.count;
  heard.value = t.heard || '';
  if (!t.done) return;
  toast(training.value === 'voz' ? (t.ok ? 'Listo, ya reconozco tu voz' : t.message) : 'Listo, aprendí cómo lo dices');
  training.value = '';
});

async function call(act, body = {}) {
  try {
    const r = await api(`/api/voice/${act}`, 'POST', body);
    if (r.config) store.voice = r;
    return r;
  } catch (e) { toast(e.message); return null; }
}
const save = (patch) => call('config', patch);
const install = (voice) => call('install', { voice });
async function loadMics() { const r = await call('devices'); if (r) mics.value = r.mics; }
async function train(kind, on = true) {
  count.value = 0;
  heard.value = '';
  training.value = on ? kind : '';
  if (!(await call('train', { kind, on }))) training.value = '';
}
async function forget() { const r = await call('forget'); if (r) toast(r.message); }

async function preview(id) {
  audio?.pause();
  if (playing.value === id) { playing.value = ''; return; }
  loading.value = id;
  try {
    const r = await fetch('/api/voice/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice: id, text: 'Hola, soy Corvy. Así voy a responderte.' }) });
    if (!r.ok) throw new Error((await r.json()).message);
    audio = new Audio(URL.createObjectURL(await r.blob()));
    audio.onended = () => { playing.value = ''; URL.revokeObjectURL(audio.src); };
    playing.value = id;
    await audio.play();
  } catch (e) { playing.value = ''; toast(`No pude reproducirla: ${e.message}`); } finally { loading.value = ''; }
}

onMounted(() => { if (!store.voice) api('/api/voice/status').then((r) => { store.voice = r; }).catch(() => {}); });
onUnmounted(() => audio?.pause());
</script>
