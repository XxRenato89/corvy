<template>
  <!--
    Selector de PC: cada PC tiene su propio Corvy (memoria y cuentas propias). Aquí se salta de uno a otro.
    En el navegador la lista sale de este Corvy (/api/pcs); en la app del teléfono sale del teléfono, que
    recuerda todos los PC vinculados: así se puede volver al PC personal desde el del trabajo, aunque el del
    trabajo no tenga acceso al personal (el acceso es en un sentido).
  -->
  <div class="relative min-w-0">
    <button
      type="button"
      class="flex items-center gap-1.5 min-w-0 max-w-full text-left cursor-pointer bg-transparent border-0 p-0 text-foreground"
      :aria-expanded="open"
      aria-haspopup="dialog"
      @click="toggle"
    >
      <span class="font-display text-lg font-semibold tracking-title">Corvy</span>
      <span class="truncate text-xs text-muted-foreground">· {{ currentName }}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" class="shrink-0 text-muted-foreground">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>

    <div
      v-if="open"
      role="dialog"
      aria-label="Elegir PC"
      class="absolute left-0 top-full mt-2 z-50 w-72 p-3 rounded-lg border border-border-strong bg-surface shadow-xl flex flex-col gap-2"
    >
      <div class="text-xs text-muted-foreground">PC con Corvy</div>
      <ul class="m-0 p-0 list-none flex flex-col gap-1">
        <li v-for="pc in entries" :key="pc.key" class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 rounded-sm border text-ui text-left cursor-pointer"
            :class="pc.active ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-background text-foreground hover:border-border-strong'"
            :disabled="pc.active"
            @click="go(pc)"
          >
            <span class="w-2 h-2 rounded-full shrink-0" :class="pc.active ? 'bg-primary' : 'bg-border-strong'" aria-hidden="true" />
            <span class="truncate">{{ pc.name }}</span>
            <span v-if="pc.active" class="ml-auto text-2xs text-muted-foreground">actual</span>
          </button>
          <button
            v-if="pc.removable"
            type="button"
            class="w-8 h-8 shrink-0 rounded-sm border border-border text-muted-foreground cursor-pointer hover:text-bad"
            :aria-label="`Quitar ${pc.name}`"
            @click="remove(pc)"
          >×</button>
        </li>
      </ul>

      <details class="border-t border-border pt-2">
        <summary class="text-ui cursor-pointer select-none">Agregar PC</summary>
        <form class="flex flex-col gap-2 mt-2" @submit.prevent="add">
          <input v-model="form.name" class="w-full bg-background border border-input rounded-sm px-2.5 py-1.5 text-ui" placeholder="Nombre (ej. Trabajo)" maxlength="40" />
          <input v-model="form.link" class="w-full bg-background border border-input rounded-sm px-2.5 py-1.5 text-ui" placeholder="Enlace de vinculación del otro PC" type="password" autocomplete="off" />
          <p class="m-0 text-2xs text-muted-foreground">En el otro PC: este mismo menú > "Copiar enlace de este PC". Se guarda solo en este PC.</p>
          <button type="submit" class="min-h-9 rounded-sm bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50" :disabled="busy">Agregar</button>
        </form>
      </details>

      <div class="border-t border-border pt-2 flex flex-col gap-1">
        <button
          type="button"
          class="min-h-9 rounded-sm border border-border text-ui cursor-pointer disabled:opacity-50"
          :disabled="!pairLink"
          @click="copyPairLink"
        >Copiar enlace de este PC</button>
        <p class="m-0 text-2xs text-muted-foreground">
          {{ pairLink ? 'Pégalo solo en tus equipos: quien lo tenga puede usar este Corvy.' : 'Necesita Tailscale encendido en este PC.' }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { api, inApp, nativeSend, store, toast } from '@/store';

const open = ref(false);
const busy = ref(false);
const server = ref({ self: { name: '' }, pcs: [], pairLink: null });
const form = reactive({ name: '', link: '' });

const pairLink = computed(() => server.value.pairLink);
const currentName = computed(() => server.value.self?.name || 'este PC');

// En la app, la lista es la del teléfono (store.nativePcs); en el navegador, la de este Corvy.
const entries = computed(() => {
  if (inApp && store.nativePcs) {
    return store.nativePcs.map((p) => ({ key: p.id, id: p.id, name: p.name, active: p.active, removable: !p.active }));
  }
  return [
    { key: 'self', name: currentName.value, active: true, removable: false },
    ...server.value.pcs.map((p) => ({ key: p.id, ...p, active: false, removable: true })),
  ];
});

async function load() {
  try {
    server.value = await api('/api/pcs');
  } catch {
    return;
  }
  // El teléfono se entera de los PC que conoce este Corvy (con su acceso) y responde con su lista completa.
  if (inApp) nativeSend({ type: 'sync_pcs', selfName: server.value.self?.name, pcs: server.value.pcs.map(({ name, url, token }) => ({ name, url, token })) });
}

function toggle() {
  open.value = !open.value;
  if (open.value) load();
}

function go(pc) {
  open.value = false;
  if (inApp) return nativeSend({ type: 'switch_pc', id: pc.id });
  window.location.href = `${pc.url}/?token=${encodeURIComponent(pc.token)}`;
}

async function add() {
  busy.value = true;
  try {
    const r = await api('/api/pcs', 'POST', { action: 'add', name: form.name, link: form.link });
    server.value.pcs = r.pcs;
    form.name = '';
    form.link = '';
    toast(`Agregado: ${r.pc.name}`);
    if (inApp) load();
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}

async function remove(pc) {
  if (inApp) return nativeSend({ type: 'remove_pc', id: pc.id });
  try {
    server.value.pcs = (await api('/api/pcs', 'POST', { action: 'remove', id: pc.id })).pcs;
    toast(`Quitado: ${pc.name}`);
  } catch (e) {
    toast(e.message);
  }
}

async function copyPairLink() {
  try {
    await navigator.clipboard.writeText(pairLink.value);
    toast('Enlace copiado');
  } catch {
    toast('No pude copiar el enlace');
  }
}

const onKey = (e) => { if (e.key === 'Escape') open.value = false; };
onMounted(() => { load(); window.addEventListener('keydown', onKey); });
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>
