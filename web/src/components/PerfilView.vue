<template>
  <div class="flex flex-col gap-4 md:gap-5 max-w-5xl">
    <!-- Cabecera -->
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">Lo que sé de ti</h2>
        <p class="m-0 mt-1.5 text-ui text-muted-foreground max-w-2xl">Todo lo que aprendí de ti vive solo en este PC. Si algo no es así, corrígelo o bórralo: lo uso desde tu próximo mensaje.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a class="inline-flex items-center min-h-10 px-4 rounded-sm border border-border bg-surface text-ui font-semibold text-foreground no-underline hover:border-border-strong" href="/api/profile/export" download>Exportar perfil</a>
        <Button variant="secondary" @click="fileInput?.click()">Importar perfil</Button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="sr-only" aria-label="Elegir un perfil de Corvy para importar" @change="importFile">
      </div>
    </div>

    <p v-if="!p" class="text-ui text-muted-foreground">Cargando…</p>
    <template v-else>
      <!-- Quién eres -->
      <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-who">
        <h3 id="pf-who" class="m-0 text-base font-semibold">Quién eres</h3>
        <div class="mt-4 grid gap-4 md:grid-cols-[minmax(0,260px)_1fr]">
          <div>
            <label for="pf-name" class="block text-xs text-muted-foreground mb-1.5">Nombre o alias</label>
            <input id="pf-name" v-model="who.name" maxlength="40" required class="w-full min-h-10 px-3 rounded-sm border border-border bg-surface text-foreground">
          </div>
          <fieldset class="m-0 p-0 border-0">
            <legend class="block text-xs text-muted-foreground mb-1.5">Me usas para</legend>
            <div class="flex flex-wrap gap-2">
              <button v-for="u in p.usesCatalog" :key="u.id" type="button" :aria-pressed="who.uses.includes(u.id)" :title="u.hint"
                class="min-h-9 px-3.5 rounded-full border text-ui cursor-pointer transition-colors"
                :class="who.uses.includes(u.id) ? 'bg-soft border-primary text-foreground font-semibold' : 'bg-surface border-border text-subtle hover:border-border-strong'"
                @click="toggleUse(u.id)">{{ u.label }}</button>
            </div>
          </fieldset>
        </div>
        <div class="mt-4 flex justify-end">
          <Button :disabled="!who.name.trim() || !whoChanged || busy" @click="saveWho">Guardar</Button>
        </div>
      </section>

      <!-- Funciones que este usuario usa -->
      <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-feat">
        <h3 id="pf-feat" class="m-0 text-base font-semibold">Funciones</h3>
        <p class="m-0 mt-1 text-xs text-muted-foreground">Apaga lo que no usas: lo oculto del panel y no se lo explico al modelo, así gasto menos tokens.</p>
        <div class="mt-3 flex flex-col gap-2">
          <label v-for="f in p.featuresCatalog" :key="f.id" class="flex items-center justify-between gap-3 p-3 rounded-sm bg-surface border border-border cursor-pointer">
            <span class="min-w-0">
              <span class="block text-ui font-medium">{{ f.label }}</span>
              <span class="block text-xs text-muted-foreground">{{ f.hint }}</span>
            </span>
            <input type="checkbox" class="size-4 accent-primary shrink-0" :checked="p.features[f.id]" :disabled="busy" @change="toggleFeature(f.id, $event.target.checked)">
          </label>
        </div>
      </section>

      <!-- Ideas detectadas -->
      <section v-if="p.ideas?.length" class="p-5 bg-surface-2 border border-primary/40 rounded-lg" aria-labelledby="pf-ideas">
        <h3 id="pf-ideas" class="m-0 text-base font-semibold">Detecté esto en lo que me pides</h3>
        <ul class="m-0 mt-3 p-0 list-none flex flex-col gap-2">
          <li v-for="i in p.ideas" :key="i.id" class="flex flex-wrap items-center gap-3 p-3 rounded-sm bg-surface border border-border">
            <span class="flex-1 min-w-48 text-ui">{{ i.text }}</span>
            <Button size="sm" @click="idea('accept_idea', i.id)">Sí, guárdalo</Button>
            <Button size="sm" variant="ghost" @click="idea('dismiss_idea', i.id)">No</Button>
          </li>
        </ul>
      </section>

      <!-- Memoria -->
      <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-mem">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="pf-mem" class="m-0 text-base font-semibold">Lo que recuerdo</h3>
          <span class="text-xs text-muted-foreground">{{ factCount }} {{ factCount === 1 ? 'dato' : 'datos' }}</span>
        </div>
        <form class="mt-3 flex gap-2" @submit.prevent="addFact">
          <label for="pf-add" class="sr-only">Algo que debo recordar</label>
          <input id="pf-add" v-model="newFact" maxlength="400" class="flex-1 min-w-0 min-h-10 px-3 rounded-sm border border-border bg-surface text-foreground" placeholder="Algo que debo recordar, por ejemplo: prefiero respuestas cortas">
          <Button type="submit" :disabled="!newFact.trim() || busy">Recordar</Button>
        </form>
        <p v-if="!p.memory.length" class="mt-4 text-ui text-muted-foreground">Todavía no sé nada de ti. Voy aprendiendo mientras me usas, o dime "recuerda que…".</p>
        <div v-for="s in p.memory" :key="s.section" class="mt-5">
          <h4 class="m-0 text-xs font-semibold text-muted-foreground">{{ s.section }}</h4>
          <ul class="m-0 mt-1.5 p-0 list-none divide-y divide-border">
            <LearnedItem v-for="it in s.items" :key="it.line + it.text" :item="it" kind="memory" :busy="busy" @save="edit" />
          </ul>
        </div>
      </section>

      <!-- Reglas -->
      <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-rules">
        <h3 id="pf-rules" class="m-0 text-base font-semibold">Reglas que sigo contigo</h3>
        <p class="m-0 mt-1 text-xs text-muted-foreground">Correcciones tuyas que aplico siempre.</p>
        <p v-if="!p.rules.length" class="mt-3 text-ui text-muted-foreground">Sin reglas todavía. Cuando me corrijas algo, aparecerá aquí.</p>
        <ul v-else class="m-0 mt-2 p-0 list-none divide-y divide-border">
          <LearnedItem v-for="it in p.rules" :key="it.line + it.text" :item="it" kind="rules" :busy="busy" @save="edit" />
        </ul>
      </section>

      <div class="grid gap-4 md:gap-5 lg:grid-cols-2">
        <!-- Atajos -->
        <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-short">
          <h3 id="pf-short" class="m-0 text-base font-semibold">Atajos</h3>
          <p v-if="!p.shortcuts.length" class="mt-3 text-ui text-muted-foreground">Ninguno. Enséñame con: cuando diga "X" haz Y.</p>
          <ul v-else class="m-0 mt-2 p-0 list-none divide-y divide-border">
            <li v-for="s in p.shortcuts" :key="s.trigger" class="flex items-center gap-3 py-2.5">
              <span class="flex-1 min-w-0 text-ui"><b>"{{ s.trigger }}"</b> <span class="text-muted-foreground">→ {{ s.prompt }}</span></span>
              <Button size="sm" variant="ghost" :aria-label="`Borrar el atajo ${s.trigger}`" @click="post({ action: 'delete_shortcut', trigger: s.trigger })">Borrar</Button>
            </li>
          </ul>
        </section>
        <!-- Rutinas -->
        <section class="p-5 bg-surface-2 border border-border rounded-lg" aria-labelledby="pf-rout">
          <h3 id="pf-rout" class="m-0 text-base font-semibold">Rutinas</h3>
          <p v-if="!p.routines.length" class="mt-3 text-ui text-muted-foreground">Ninguna. Las propongo cuando veo que pides algo a la misma hora.</p>
          <ul v-else class="m-0 mt-2 p-0 list-none divide-y divide-border">
            <li v-for="(r, i) in p.routines" :key="i" class="flex items-center gap-3 py-2.5">
              <span class="font-display font-semibold tabular-nums">{{ r.time }}</span>
              <span class="flex-1 min-w-0 text-ui truncate" :title="r.prompt">{{ r.prompt }}</span>
              <Button size="sm" variant="ghost" :aria-label="`Borrar la rutina de las ${r.time}`" @click="post({ action: 'delete_routine', index: i })">Borrar</Button>
            </li>
          </ul>
        </section>
      </div>

      <!-- Olvidar todo -->
      <section class="p-5 border border-bad/40 rounded-lg" aria-labelledby="pf-reset">
        <h3 id="pf-reset" class="m-0 text-base font-semibold">Empezar de cero</h3>
        <p class="m-0 mt-1 text-ui text-muted-foreground">Borra memoria, reglas, atajos y rutinas. Antes guardo un respaldo en <span class="font-mono text-xs">data/memory-backups</span>. Tu nombre y tus motores de IA se mantienen.</p>
        <form class="mt-3 flex flex-wrap gap-2" @submit.prevent="reset">
          <label for="pf-confirm" class="sr-only">Escribe olvidar para confirmar</label>
          <input id="pf-confirm" v-model="confirm" autocomplete="off" class="min-h-10 px-3 rounded-sm border border-border bg-surface text-foreground" placeholder='Escribe "olvidar"'>
          <Button type="submit" variant="destructive" :disabled="confirm.trim().toLowerCase() !== 'olvidar' || busy">Olvidar todo</Button>
        </form>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onActivated, onMounted, reactive, ref } from 'vue';
import { api, store, toast } from '@/store';
import Button from '@/components/ui/Button.vue';
import LearnedItem from '@/components/LearnedItem.vue';

const p = ref(null);
const who = reactive({ name: '', uses: [] });
const newFact = ref('');
const confirm = ref('');
const busy = ref(false);
const fileInput = ref(null);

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
