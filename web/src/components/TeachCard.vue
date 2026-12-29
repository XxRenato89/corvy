<template>
  <!-- Aprender mirando: el usuario hace la tarea una vez y Corvy la guarda como habilidad repetible. -->
  <section class="rounded-xl border bg-surface-2 p-5 md:p-6 flex flex-col gap-4" :class="recording ? 'border-bad' : 'border-border'" aria-labelledby="teach-title">
    <div class="flex flex-wrap items-center gap-3">
      <span class="grid place-items-center w-9 h-9 rounded-lg bg-soft text-primary"><Eye class="size-4.5" aria-hidden="true" /></span>
      <div class="min-w-0 flex-1 basis-52">
        <h3 id="teach-title" class="m-0 font-display text-base font-semibold text-foreground">Enséñame una tarea</h3>
        <p class="m-0 text-xs text-muted-foreground">Hazla una vez en el PC y la repito cuando me la pidas. No grabo contraseñas.</p>
      </div>
      <button v-if="!recording && !draft" type="button" :class="[BTN, 'border-primary bg-primary text-primary-foreground']" :disabled="busy" @click="act({ action: 'start' })"><Circle class="size-3 fill-current" aria-hidden="true" />Empezar</button>
      <template v-else-if="recording">
        <span class="text-sm tabular-nums text-bad" role="status">Mirando {{ clock }}</span>
        <button type="button" :class="[BTN, 'border-border text-muted-foreground']" :disabled="busy" @click="act({ action: 'stop', discard: true })">Descartar</button>
        <button type="button" :class="[BTN, 'border-bad bg-bad text-background']" :disabled="busy" @click="act({ action: 'stop' })"><Square class="size-3 fill-current" aria-hidden="true" />Terminar</button>
      </template>
    </div>

    <p v-if="recording && state.ended" class="m-0 text-xs text-bad" role="alert">Se cumplieron los 10 minutos: toca «Terminar» para revisar lo que vi.</p>

    <ol v-if="recording && state.steps?.length" class="m-0 pl-5 max-h-40 overflow-y-auto text-xs text-muted-foreground">
      <li v-for="(s, i) in state.steps.slice(-6)" :key="i" :value="Math.max(0, state.steps.length - 6) + i + 1">{{ s.text }} · {{ s.app }}</li>
    </ol>

    <form v-if="draft" class="flex flex-col gap-3" @submit.prevent="save">
      <fieldset class="m-0 p-0 border-0 min-w-0">
        <legend class="mb-2 text-sm font-medium text-foreground">Esto vi. Quita lo que sobre.</legend>
        <div class="max-h-72 overflow-y-auto flex flex-col rounded-lg border border-border bg-surface">
          <label v-for="(s, i) in draft.steps" :key="i" class="flex items-center gap-3 min-h-11 px-3 py-1.5 border-b border-border last:border-0 text-sm cursor-pointer">
            <input v-model="keep" type="checkbox" :value="i" class="size-4 accent-[var(--col-2)]">
            <span class="min-w-0 flex-1" :class="!keep.includes(i) && 'line-through text-muted-foreground'">{{ s.text }}<span class="block text-xs text-muted-foreground">{{ s.app }}<template v-if="s.sensitive"> · te pregunto antes</template></span></span>
          </label>
        </div>
      </fieldset>
      <div class="flex flex-wrap gap-2">
        <input v-model="title" required maxlength="80" placeholder="Nombre, por ejemplo: exportar el informe del mes" aria-label="Nombre de la habilidad" class="min-w-0 flex-1 basis-60 min-h-11 px-3 rounded-lg border border-border bg-field text-foreground text-base md:text-sm outline-none focus:border-primary">
        <button type="button" :class="[BTN, 'border-border text-muted-foreground']" :disabled="busy" @click="act({ action: 'discard' })">Descartar</button>
        <button type="submit" :class="[BTN, 'border-primary bg-primary text-primary-foreground']" :disabled="busy || !keep.length">Guardar</button>
      </div>
    </form>

    <ul v-if="skills.length" class="m-0 p-0 list-none flex flex-col gap-2">
      <li v-for="s in skills" :key="s.name" class="rounded-lg border border-border bg-surface">
        <div class="flex flex-wrap items-center gap-2 p-2 pl-3.5">
          <button type="button" class="min-w-0 flex-1 basis-24 min-h-11 bg-transparent border-0 p-0 text-left text-foreground cursor-pointer" :aria-expanded="open === s.name" @click="open = open === s.name ? '' : s.name">
            <span class="block truncate text-sm font-medium">{{ s.title }}</span>
            <span class="block text-xs text-muted-foreground">{{ playing === s.name ? progress : `${s.steps.length} paso${s.steps.length === 1 ? '' : 's'}` }}</span>
          </button>
          <button v-if="playing === s.name" type="button" :class="[BTN, 'border-border-strong text-bad']" @click="act({ action: 'cancel' })"><Square class="size-3 fill-current" aria-hidden="true" />Detener</button>
          <button v-else type="button" :class="[BTN, 'border-border text-foreground']" :disabled="!!playing || recording" @click="play(s)"><Play class="size-3.5 text-primary" aria-hidden="true" />Repetir</button>
          <button type="button" class="size-11 grid place-items-center rounded-lg border-0 bg-transparent cursor-pointer" :class="removing === s.name ? 'text-bad' : 'text-muted-foreground'" :aria-label="removing === s.name ? `Confirmar: borrar ${s.title}` : `Borrar ${s.title}`" @click="remove(s)"><span v-if="removing === s.name" class="text-xs font-semibold">¿Sí?</span><Trash2 v-else class="size-4" aria-hidden="true" /></button>
        </div>
        <div v-if="stopped?.name === s.name" class="mx-3.5 mb-3 p-3 rounded-lg bg-surface-2 text-sm flex flex-wrap items-center gap-2" role="alert">
          <span class="min-w-0 flex-1 basis-52">{{ stopped.message }}</span>
          <button v-if="stopped.reason === 'confirm'" type="button" :class="[BTN, 'border-primary bg-primary text-primary-foreground']" @click="play(s, stopped.stoppedAt, true)">Sí, hazlo</button>
          <button v-if="stopped.reason === 'error'" type="button" :class="[BTN, 'border-border text-foreground']" @click="play(s, stopped.stoppedAt)">Reintentar</button>
          <button v-if="stopped.reason === 'data' || stopped.reason === 'error'" type="button" :class="[BTN, 'border-border text-foreground']" @click="play(s, stopped.stoppedAt + 1)">Ya lo hice, sigue</button>
        </div>
        <ol v-if="open === s.name" class="m-0 pl-9 pr-3.5 pb-3 text-xs text-muted-foreground flex flex-col gap-1">
          <li v-for="(p, i) in s.steps" :key="i">{{ p.text }} · {{ p.app }}<template v-if="p.sensitive"> · te pregunto antes</template></li>
        </ol>
      </li>
    </ul>
  </section>
</template>

<script setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue';
import { Circle, Eye, Play, Square, Trash2 } from 'lucide-vue-next';
import { api, toast } from '@/store';

const BTN = 'shrink-0 inline-flex items-center justify-center gap-2 min-h-11 px-3.5 rounded-lg border text-sm font-semibold cursor-pointer disabled:opacity-50';

const state = ref({});
const busy = ref(false);
const keep = ref([]);
const title = ref('');
const open = ref('');
const removing = ref('');
const localPlay = ref('');
const stopped = ref(null);
let timer = null;

const recording = computed(() => !!state.value.recording);
const draft = computed(() => (recording.value ? null : state.value.draft));
const skills = computed(() => state.value.skills || []);
const playing = computed(() => localPlay.value || state.value.playing?.name || '');
const progress = computed(() => { const p = state.value.playing; return p?.step ? `Paso ${p.step} de ${p.total}: ${p.text}` : 'Empezando…'; });
const clock = computed(() => { const s = state.value.seconds || 0; return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; });

function take(r) {
  const before = state.value.draft?.steps?.length;
  state.value = r;
  if (r.draft && r.draft.steps.length !== before) keep.value = r.draft.steps.map((_, i) => i);
}
async function load() {
  try { take(await api('/api/teach')); } catch {}
  clearTimeout(timer);
  timer = setTimeout(load, recording.value || playing.value ? 1000 : 15000);
}
async function act(body) {
  busy.value = true;
  try {
    const r = await api('/api/teach', 'POST', body);
    if (r.message) toast(r.message);
    await load();
    return r;
  } catch (e) { toast(e.message); return null; } finally { busy.value = false; }
}
async function save() { if (await act({ action: 'save', title: title.value, keep: keep.value })) title.value = ''; }
async function remove(s) {
  if (removing.value !== s.name) { removing.value = s.name; setTimeout(() => { removing.value = ''; }, 4000); return; }
  removing.value = '';
  act({ action: 'delete', name: s.name });
}
async function play(s, from = 1, confirm = false) {
  stopped.value = null;
  localPlay.value = s.name;
  setTimeout(load, 500);
  try {
    const { result } = await api('/api/teach', 'POST', { action: 'run', name: s.name, from, confirm });
    if (result.ok) toast(result.message); else stopped.value = { name: s.name, ...result };
  } catch (e) { toast(e.message); } finally { localPlay.value = ''; load(); }
}
const rest = () => clearTimeout(timer);
onMounted(load);
onActivated(load);
onDeactivated(rest);
onUnmounted(rest);
</script>
