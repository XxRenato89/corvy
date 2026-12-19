<template>
  <div class="flex flex-col gap-5 md:gap-6">
    <!-- Cabecera del diseño -->
    <div class="flex flex-wrap items-start justify-between gap-6">
      <div class="min-w-0">
        <span class="eyebrow">Tu espacio de trabajo</span>
        <h2 class="m-0 mt-4 font-display headline text-[32px] md:text-[42px] text-foreground">Lo que sé de ti.<br><em>Siempre en tu PC.</em></h2>
        <p class="m-0 mt-3 max-w-2xl text-sm md:text-[15px] text-muted-foreground">Si algo no es así, corrígelo o bórralo: lo uso desde tu próximo mensaje.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a class="inline-flex items-center gap-2 min-h-10 px-4 rounded-md border border-border bg-surface-2 text-ui font-medium text-foreground no-underline hover:border-border-strong" href="/api/profile/export" download><Download class="size-4" aria-hidden="true" /> Exportar perfil</a>
        <button type="button" class="inline-flex items-center gap-2 min-h-10 px-4 rounded-md border border-border bg-surface-2 text-ui font-medium text-foreground cursor-pointer hover:border-border-strong" @click="fileInput?.click()"><Upload class="size-4" aria-hidden="true" /> Importar perfil</button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="sr-only" aria-label="Elegir un perfil de Corvy para importar" @change="importFile">
      </div>
    </div>

    <p v-if="!p" class="text-ui text-muted-foreground">Cargando…</p>
    <template v-else>
      <!-- Cifras rápidas -->
      <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-2 @lg/panel:gap-3">
        <div v-for="s in stats" :key="s.label" class="min-w-0 p-3 @lg/panel:p-5 rounded-xl border border-border bg-surface-2">
          <div class="font-display text-[28px] md:text-[32px] leading-none font-semibold tabular-nums">{{ s.value }}</div>
          <div class="mt-1.5 text-xs text-muted-foreground">{{ s.label }}</div>
        </div>
      </div>

      <!-- Ideas detectadas -->
      <section v-if="p.ideas?.length" class="p-5 rounded-xl border border-primary/50 bg-soft" aria-labelledby="pf-ideas">
        <h3 id="pf-ideas" class="m-0 flex items-center gap-2 text-sm font-semibold"><Sparkles class="size-4 text-primary" aria-hidden="true" /> Detecté esto en lo que me pides</h3>
        <ul class="m-0 mt-3 p-0 list-none flex flex-col gap-2">
          <li v-for="i in p.ideas" :key="i.id" class="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-surface-2 border border-border">
            <span class="flex-1 basis-48 min-w-0 text-sm">{{ i.text }}</span>
            <Button size="sm" @click="idea('accept_idea', i.id)">Sí, guárdalo</Button>
            <Button size="sm" variant="ghost" @click="idea('dismiss_idea', i.id)">No</Button>
          </li>
        </ul>
      </section>

      <div class="grid grid-cols-1 gap-4 @min-[52rem]/panel:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
        <!-- Columna izquierda: identidad, funciones, atajos y rutinas -->
        <div class="flex flex-col gap-5">
          <section class="p-5 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-who">
            <div class="flex items-center gap-3.5">
              <span class="grid place-items-center w-14 h-14 shrink-0 rounded-full bg-soft text-primary text-lg font-semibold">{{ initials }}</span>
              <div class="min-w-0">
                <h3 id="pf-who" class="m-0 font-display text-lg font-semibold truncate">{{ who.name || 'Tu nombre' }}</h3>
                <span class="text-xs text-muted-foreground">Cómo te llamo y para qué me usas</span>
              </div>
            </div>
            <label for="pf-name" class="block mt-5 mb-1.5 text-xs text-muted-foreground">Nombre o alias</label>
            <input id="pf-name" v-model="who.name" maxlength="40" required class="w-full min-h-10 px-3 rounded-md border border-border bg-field text-foreground outline-none focus:border-primary">
            <fieldset class="m-0 mt-4 p-0 border-0">
              <legend class="block mb-2 text-xs text-muted-foreground">Me usas para</legend>
              <div class="flex flex-wrap gap-2">
                <button v-for="u in p.usesCatalog" :key="u.id" type="button" :aria-pressed="who.uses.includes(u.id)" :title="u.hint"
                  class="min-h-8 px-3.5 rounded-full border text-[13px] cursor-pointer transition-colors"
                  :class="who.uses.includes(u.id) ? 'bg-soft border-primary text-foreground font-semibold' : 'bg-transparent border-border text-subtle hover:border-border-strong'"
                  @click="toggleUse(u.id)">{{ u.label }}</button>
              </div>
            </fieldset>
            <div class="mt-5 flex justify-end">
              <Button :disabled="!who.name.trim() || !whoChanged || busy" @click="saveWho">Guardar</Button>
            </div>
          </section>

          <VoiceCard />

          <section class="p-5 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-feat">
            <h3 id="pf-feat" class="m-0 text-sm font-semibold">Funciones</h3>
            <p class="m-0 mt-1 text-xs text-muted-foreground">Lo que apagas se oculta del panel y no se lo explico al modelo: gasto menos tokens.</p>
            <div class="mt-3 flex flex-col">
              <div v-for="f in p.featuresCatalog" :key="f.id" class="flex items-center justify-between gap-3 py-3 border-t border-border first:border-t-0">
                <span class="min-w-0">
                  <span class="block text-ui font-medium">{{ f.label }}</span>
                  <span class="block text-xs text-muted-foreground">{{ f.hint }}</span>
                </span>
                <Switch :model-value="!!p.features[f.id]" :aria-label="f.label" :class="busy ? 'pointer-events-none opacity-60' : ''" @update:model-value="toggleFeature(f.id, $event)" />
              </div>
            </div>
          </section>

          <section class="p-5 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-short">
            <h3 id="pf-short" class="m-0 flex items-center gap-2 text-sm font-semibold"><Zap class="size-4 text-primary" aria-hidden="true" /> Atajos</h3>
            <p v-if="!p.shortcuts.length" class="m-0 mt-2 text-ui text-muted-foreground">Ninguno. Enséñame con: cuando diga "X" haz Y.</p>
            <ul v-else class="m-0 mt-2 p-0 list-none flex flex-col">
              <li v-for="s in p.shortcuts" :key="s.trigger" class="group flex items-center gap-3 py-2 border-t border-border first:border-t-0">
                <span class="flex-1 min-w-0 text-ui"><b class="font-semibold">"{{ s.trigger }}"</b> <span class="text-muted-foreground">→ {{ s.prompt }}</span></span>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-bad cursor-pointer" :aria-label="`Borrar el atajo ${s.trigger}`" title="Borrar" @click="post({ action: 'delete_shortcut', trigger: s.trigger })"><Trash2 class="size-4" aria-hidden="true" /></button>
              </li>
            </ul>
          </section>

          <section class="p-5 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-rout">
            <h3 id="pf-rout" class="m-0 flex items-center gap-2 text-sm font-semibold"><Clock class="size-4 text-primary" aria-hidden="true" /> Rutinas</h3>
            <p v-if="!p.routines.length" class="m-0 mt-2 text-ui text-muted-foreground">Ninguna. Las propongo cuando veo que pides algo a la misma hora.</p>
            <ul v-else class="m-0 mt-2 p-0 list-none flex flex-col">
              <li v-for="(r, i) in p.routines" :key="i" class="flex items-center gap-3 py-2 border-t border-border first:border-t-0">
                <span class="px-2 py-0.5 rounded-md bg-soft text-primary font-mono text-xs tabular-nums">{{ r.time }}</span>
                <span class="flex-1 min-w-0 text-ui truncate" :title="r.prompt">{{ r.prompt }}</span>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-bad cursor-pointer" :aria-label="`Borrar la rutina de las ${r.time}`" title="Borrar" @click="post({ action: 'delete_routine', index: i })"><Trash2 class="size-4" aria-hidden="true" /></button>
              </li>
            </ul>
          </section>
        </div>

        <!-- Columna derecha: lo que recuerdo y mis reglas -->
        <div class="flex flex-col gap-5 min-w-0">
          <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-mem">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id="pf-mem" class="m-0 font-display text-lg font-medium tracking-[-0.02em]">Lo que recuerdo</h3>
              <span class="text-xs text-muted-foreground">{{ factCount }} {{ factCount === 1 ? 'dato' : 'datos' }}</span>
            </div>
            <form class="mt-3 flex gap-2" @submit.prevent="addFact">
              <label for="pf-add" class="sr-only">Algo que debo recordar</label>
              <input id="pf-add" v-model="newFact" maxlength="400" class="flex-1 min-w-0 min-h-10 px-3 rounded-md border border-border bg-field text-foreground outline-none focus:border-primary" placeholder="Algo que debo recordar, por ejemplo: prefiero respuestas cortas">
              <Button type="submit" :disabled="!newFact.trim() || busy">Recordar</Button>
            </form>
            <p v-if="!p.memory.length" class="mt-4 text-ui text-muted-foreground">Todavía no sé nada de ti. Voy aprendiendo mientras me usas, o dime "recuerda que…".</p>
            <div v-for="s in p.memory" :key="s.section" class="mt-5">
              <h4 class="m-0 mb-1 px-3 text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">{{ s.section }}</h4>
              <ul class="m-0 p-0 list-none flex flex-col">
                <LearnedItem v-for="it in s.items" :key="it.line + it.text" :item="it" kind="memory" :busy="busy" @save="edit" />
              </ul>
            </div>
          </section>

          <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2" aria-labelledby="pf-rules">
            <h3 id="pf-rules" class="m-0 font-display text-lg font-medium tracking-[-0.02em]">Reglas que sigo contigo</h3>
            <p class="m-0 mt-1 text-xs text-muted-foreground">Correcciones tuyas que aplico siempre.</p>
            <p v-if="!p.rules.length" class="mt-3 text-ui text-muted-foreground">Sin reglas todavía. Cuando me corrijas algo, aparecerá aquí.</p>
            <ul v-else class="m-0 mt-2 p-0 list-none flex flex-col">
              <LearnedItem v-for="it in p.rules" :key="it.line + it.text" :item="it" kind="rules" :busy="busy" @save="edit" />
            </ul>
          </section>

          <!-- Olvidar todo -->
          <section class="p-5 rounded-xl border border-bad/40" aria-labelledby="pf-reset">
            <h3 id="pf-reset" class="m-0 text-sm font-semibold text-bad">Empezar de cero</h3>
            <p class="m-0 mt-1 text-ui text-muted-foreground">Borra memoria, reglas, atajos y rutinas. Antes guardo un respaldo en <span class="font-mono text-xs">data/memory-backups</span>. Tu nombre y tus motores de IA se mantienen.</p>
            <form class="mt-3 flex flex-wrap gap-2" @submit.prevent="reset">
              <label for="pf-confirm" class="sr-only">Escribe olvidar para confirmar</label>
              <input id="pf-confirm" v-model="confirm" autocomplete="off" class="min-h-10 px-3 rounded-md border border-border bg-field text-foreground outline-none focus:border-bad" placeholder='Escribe "olvidar"'>
              <Button type="submit" variant="destructive" :disabled="confirm.trim().toLowerCase() !== 'olvidar' || busy">Olvidar todo</Button>
            </form>
          </section>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onActivated, onMounted, reactive, ref } from 'vue';
import { api, store, toast } from '@/store';
import { Clock, Download, Sparkles, Trash2, Upload, Zap } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import Switch from '@/components/ui/Switch.vue';
import LearnedItem from '@/components/LearnedItem.vue';
import VoiceCard from '@/components/VoiceCard.vue';

const p = ref(null);
const who = reactive({ name: '', uses: [] });
const newFact = ref('');
const confirm = ref('');
const busy = ref(false);
const fileInput = ref(null);

const initials = computed(() => (who.name || 'Tú').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''));
const stats = computed(() => [
  { value: factCount.value, label: factCount.value === 1 ? 'dato recordado' : 'datos recordados' },
  { value: p.value?.rules.length || 0, label: (p.value?.rules.length || 0) === 1 ? 'regla' : 'reglas' },
  { value: (p.value?.shortcuts.length || 0) + (p.value?.routines.length || 0), label: 'atajos y rutinas' }
]);
const factCount = computed(() => (p.value?.memory || []).reduce((n, s) => n + s.items.length, 0));
const whoChanged = computed(() => p.value && (who.name.trim() !== p.value.ownerName || [...who.uses].sort().join() !== [...p.value.uses].sort().join()));

async function load() {
  try {
    p.value = await api('/api/profile');
    who.name = p.value.ownerName;
    who.uses = [...p.value.uses];
  } catch (e) { toast(e.message); }
}

async function post(body, after = load) {
  busy.value = true;
  try {
    const r = await api('/api/profile', 'POST', body);
    if (r.message) toast(r.message);
    await after();
    return true;
  } catch (e) { toast(e.message); await load(); return false; } finally { busy.value = false; }
}

const toggleUse = (id) => { who.uses = who.uses.includes(id) ? who.uses.filter((u) => u !== id) : [...who.uses, id]; };
const saveWho = () => post({ action: 'identity', ownerName: who.name, uses: who.uses });
const toggleFeature = (id, on) => post({ action: 'features', features: { ...p.value.features, [id]: on } }, async () => { await load(); if (store.status) store.status.features = { ...p.value.features }; });
const edit = ({ kind, item, text }) => post({ action: 'edit', kind, line: item.line, old: item.text, text });
async function addFact() { if (await post({ action: 'add', text: newFact.value })) newFact.value = ''; }
async function reset() { if (await post({ action: 'reset', confirm: confirm.value.trim().toLowerCase() })) confirm.value = ''; }

async function idea(action, id) {
  try { const r = await api('/api/brain', 'POST', { action, id }); if (r.message) toast(r.message); } catch (e) { toast(e.message); }
  load();
}

async function importFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('Ese archivo no es un perfil de Corvy.'); }
  post({ action: 'import', profile: data });
}

onMounted(load);
onActivated(load);
</script>
