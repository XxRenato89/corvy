<template>
  <!--
    Selector de PC: cada PC tiene su propio Corvy (memoria y cuentas propias). Aquí se salta de uno a otro.
    En el navegador la lista sale de este Corvy (/api/pcs); en la app del teléfono sale del teléfono, que
    recuerda todos los PC vinculados: así se puede volver al PC personal desde el del trabajo, aunque el del
    trabajo no tenga acceso al personal (el acceso es en un sentido).
  -->
  <div class="relative min-w-0">
    <!-- card: tarjeta "espacio" del menú lateral (diseño Corvi); sin card: texto compacto de la barra móvil -->
    <button
      v-if="card"
      type="button"
      class="flex items-center gap-2.5 w-full min-w-0 p-2.5 rounded-lg border border-border bg-surface text-left cursor-pointer text-foreground hover:border-border-strong transition-colors"
      :aria-expanded="open"
      aria-haspopup="dialog"
      @click="toggle"
    >
      <span class="grid place-items-center w-8 h-8 shrink-0 rounded-md bg-soft text-primary text-[13px] font-semibold">{{ (currentName || 'P').charAt(0).toUpperCase() }}</span>
      <span class="min-w-0 flex flex-col">
        <span class="text-[13px] font-semibold truncate">{{ currentName }}</span>
        <span class="text-[11px] text-muted-foreground truncate">Tu PC con Corvy</span>
      </span>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" class="ml-auto shrink-0 text-muted-foreground">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
    <button
      v-else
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
      :class="card ? 'left-0 right-0' : 'left-0 w-[min(18rem,calc(100vw-2.5rem))]'"
      class="absolute top-full mt-2 z-50 p-2 rounded-xl border border-border bg-surface shadow-2xl flex flex-col gap-1.5"
    >
      <div class="px-2 pt-1 text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">PC con Corvy</div>
      <ul class="m-0 p-0 list-none flex flex-col gap-1">
        <li v-for="pc in entries" :key="pc.key" class="flex items-center gap-1.5">
          <button
            type="button"
            class="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-2 rounded-md border-0 text-ui text-left cursor-pointer"
            :class="pc.active ? 'bg-soft text-foreground font-semibold' : 'bg-transparent text-foreground hover:bg-muted'"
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
            class="w-8 h-8 shrink-0 rounded-md border-0 bg-transparent text-muted-foreground cursor-pointer hover:text-bad"
            :aria-label="`Quitar ${pc.name}`"
            @click="remove(pc)"
          >×</button>
        </li>
      </ul>

      <details class="border-t border-border pt-1.5 px-1">
        <summary class="min-h-8 flex items-center px-1 rounded-md text-ui cursor-pointer select-none hover:bg-muted">Agregar PC</summary>
        <form class="flex flex-col gap-2 mt-2" @submit.prevent="add">
          <input v-model="form.name" class="w-full bg-field border border-input rounded-md px-2.5 py-1.5 text-ui" placeholder="Nombre (ej. Trabajo)" maxlength="40" />
          <input v-model="form.link" class="w-full bg-field border border-input rounded-md px-2.5 py-1.5 text-ui" placeholder="Enlace de vinculación del otro PC" type="password" autocomplete="off" />
          <p class="m-0 text-2xs text-muted-foreground">En el otro PC: este mismo menú > "Copiar enlace de este PC". Se guarda solo en este PC.</p>
          <button type="submit" class="min-h-9 rounded-md bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50" :disabled="busy">Agregar</button>
        </form>
      </details>

      <div class="border-t border-border pt-2 px-1 pb-1 flex flex-col gap-1.5">
        <button
          type="button"
          class="min-h-9 rounded-md border border-border bg-transparent text-ui text-foreground cursor-pointer hover:border-border-strong disabled:opacity-50"
          :disabled="!pairLink"
          @click="copyPairLink"
        >Copiar enlace de este PC</button>
        <p class="m-0 text-2xs text-muted-foreground">
          {{ pairLink ? 'Pégalo solo en tus equipos: quien lo tenga puede usar este Corvy.' : 'Necesita Tailscale encendido en este PC.' }}
        </p>
      </div>

      <div class="border-t border-border pt-2 px-1 pb-1 flex flex-col gap-1.5">
        <div class="flex items-center justify-between px-1">
          <span class="text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">Mini-Corvy (pendrive)</span>
          <span v-if="miniNodes.length" class="text-2xs text-primary">{{ miniNodes.filter((m) => m.online).length }} en línea</span>
        </div>
        <button
          type="button"
          class="min-h-9 rounded-md border border-border bg-surface-2 text-ui text-foreground cursor-pointer hover:border-border-strong"
          @click="openMiniModal"
        >Descargar ZIP / Enviar archivos</button>
        <div v-for="m in miniNodes" :key="m.id" class="p-2 rounded-lg border border-border bg-surface-2 flex flex-col gap-1.5">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="w-2 h-2 rounded-full shrink-0" :class="m.online ? 'bg-primary' : 'bg-border-strong'" aria-hidden="true" />
            <span class="text-xs font-semibold truncate">{{ m.name }}</span>
            <span class="ml-auto text-2xs text-muted-foreground truncate">{{ m.profile }}</span>
          </div>
          <div class="flex flex-wrap gap-1">
            <button type="button" class="px-2 py-1 rounded border border-border bg-surface text-2xs text-foreground cursor-pointer hover:border-border-strong" @click="runMiniProfile(m, 'remoto')">Control remoto</button>
          </div>
        </div>
      </div>
    </div>
    <MiniCorvyModal :open="miniModalOpen" @close="miniModalOpen = false; load()" />
  </div>
</template>

<script setup>
defineProps({ card: { type: Boolean, default: false } });
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { api, inApp, nativeSend, store, toast } from '@/store';
import MiniCorvyModal from '@/components/MiniCorvyModal.vue';

const open = ref(false);
const miniModalOpen = ref(false);
const busy = ref(false);
const server = ref({ self: { name: '' }, pcs: [], pairLink: null });
const miniNodes = ref([]);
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
    const [pcsRes, miniRes] = await Promise.all([
      api('/api/pcs'),
      api('/api/mini').catch(() => ({ nodes: [] })),
    ]);
    server.value = pcsRes;
    miniNodes.value = miniRes.nodes || [];
  } catch {
    return;
  }
  // El teléfono se entera de los PC que conoce este Corvy (con su acceso) y responde con su lista completa.
  if (inApp) nativeSend({ type: 'sync_pcs', selfName: server.value.self?.name, pcs: server.value.pcs.map(({ name, url, token }) => ({ name, url, token })) });
}

async function runMiniProfile(node, profile) {
  try {
    await api('/api/mini', 'POST', { action: 'exec', nodeId: node.id, type: 'run_profile', payload: { profile } });
    toast(`Perfil ${profile} enviado a ${node.name}`);
  } catch (e) {
    toast(e.message);
  }
}

function toggle() {
  open.value = !open.value;
  if (open.value) load();
}

function openMiniModal() {
  open.value = false;
  miniModalOpen.value = true;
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
