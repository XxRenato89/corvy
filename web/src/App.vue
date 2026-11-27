<template>
  <AuthGate v-if="store.authRequired" @authenticated="bootPanel" />
  <div v-else class="h-dvh w-full flex flex-col md:flex-row overflow-hidden text-foreground">
    <!-- Cabecera móvil (.phone-top) -->
    <TopBar />

    <!-- Sidebar escritorio (.sidebar de v1.html) -->
    <aside
      class="hidden md:flex shrink-0 flex-col justify-between py-5 px-3 bg-sidebar border-r border-border/70 transition-[width] duration-150"
      :class="sidebarCollapsed ? 'w-17' : 'w-59'"
      aria-label="Navegación principal"
    >
      <div class="flex flex-col gap-2">
        <div
          class="flex items-center gap-2.5 pb-4 mb-2"
          :class="sidebarCollapsed ? 'justify-center px-0 flex-col' : 'justify-between px-1.5'"
        >
          <img :src="LOGO" alt="" class="w-8 h-8 shrink-0 rounded-sm" width="32" height="32">
          <PcSwitcher v-if="!sidebarCollapsed" class="flex-1 min-w-0" />
          <button
            type="button"
            class="w-8 h-8 inline-flex items-center justify-center rounded-sm text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer transition-colors"
            @click="sidebarCollapsed = !sidebarCollapsed"
            aria-label="Contraer o expandir menú"
            title="Contraer menú"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" :class="sidebarCollapsed ? 'rotate-180' : ''">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        </div>

        <button
          v-for="t in shownDesktopTabs"
          :key="t.id"
          type="button"
          class="group flex items-center gap-3 w-full min-h-10 px-3 rounded-sm text-sm text-left whitespace-nowrap cursor-pointer transition-colors"
          :class="[
            sidebarCollapsed ? 'justify-center px-0' : '',
            store.tab === t.id
              ? 'bg-soft text-foreground font-semibold'
              : 'text-subtle font-medium hover:bg-surface hover:text-foreground'
          ]"
          @click="store.tab = t.id"
          :title="sidebarCollapsed ? t.label : undefined"
        >
          <component :is="t.icon" class="w-4.5 h-4.5 shrink-0" :class="store.tab === t.id ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'" aria-hidden="true" />
          <span v-if="!sidebarCollapsed">{{ t.label }}</span>
        </button>
      </div>

      <div class="py-2.5 px-3 rounded-sm bg-surface/60 text-xs text-muted-foreground" :class="sidebarCollapsed ? 'px-0 flex justify-center' : ''">
        <div class="flex items-center gap-2">
          <span class="w-2 h-2 rounded-full shrink-0" :class="extConnected === null ? 'bg-muted-foreground' : extConnected ? 'bg-ok shadow-[0_0_8px] shadow-ok/70' : 'bg-bad'" :title="extLabel" aria-hidden="true"></span>
          <span v-if="!sidebarCollapsed" class="truncate">{{ extLabel }}</span>
        </div>
      </div>
    </aside>

    <!-- Contenido principal (.web-main en escritorio, .phone-body en móvil) -->
    <div class="flex-1 min-w-0 min-h-0 flex flex-col">
      <ActivityBar />
      <main
        class="flex-1 min-w-0 min-h-0 flex flex-col"
        :class="fillsScreen ? 'overflow-hidden p-2 md:p-4' : 'overflow-y-auto overflow-x-hidden px-3 py-3 md:px-9 md:py-8 gap-3.5 md:gap-5'"
      >
        <KeepAlive>
          <component :is="activeView" :key="store.tab" />
        </KeepAlive>
      </main>
    </div>

    <!-- Barra inferior móvil (.tab-bar de v1.html) -->
    <nav
      class="md:hidden shrink-0 grid grid-cols-5 gap-1 bg-sidebar border-t border-border/70 px-2 pt-2 pb-[max(10px,env(safe-area-inset-bottom))] z-30"
      aria-label="Navegación móvil"
    >
      <button
        v-for="t in shownMobileTabs"
        :key="t.id"
        type="button"
        class="min-h-12 flex flex-col items-center justify-center gap-1 rounded-sm border-0 text-2xs whitespace-nowrap cursor-pointer transition-colors"
        :class="isMobileTabActive(t.id) ? 'bg-soft text-foreground font-semibold [&>svg]:text-primary' : 'bg-transparent text-muted-foreground font-medium'"
        @click="store.tab = t.id"
      >
        <component :is="t.icon" class="w-4.5 h-4.5" aria-hidden="true" />
        <span>{{ t.label }}</span>
      </button>
    </nav>

    <SetupWizard v-if="setupNeeded" :owner-name="setupOwner" @done="onSetupDone" />
    <ModalsOverlay />

    <div
      class="fixed left-1/2 bottom-20 -translate-x-1/2 z-[90] px-4 py-2 rounded-sm text-xs font-semibold shadow-2xl transition-all duration-300 ease-out pointer-events-none flex items-center gap-2 border border-black/20 bg-primary text-primary-foreground"
      :class="store.toastVisible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-6 scale-95'"
    >
      {{ store.toastMsg }}
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Activity, Calendar, Folder, LayoutGrid, MessageSquare, MoreHorizontal, Settings, Terminal, UserRound } from 'lucide-vue-next';
import { api, initRealtime, loadModels, loadStatus, store, toast } from '@/store';
import AuthGate from '@/components/AuthGate.vue';
import TopBar from '@/components/TopBar.vue';
import PcSwitcher from '@/components/PcSwitcher.vue';
import ActivityBar from '@/components/ActivityBar.vue';
import InicioView from '@/components/InicioView.vue';
import AgendaView from '@/components/AgendaView.vue';
import ControlView from '@/components/ControlView.vue';
import IaView from '@/components/IaView.vue';
import ConsolaView from '@/components/ConsolaView.vue';
import ChatView from '@/components/ChatView.vue';
import HubView from '@/components/HubView.vue';
import ModalsOverlay from '@/components/ModalsOverlay.vue';
import SetupWizard from '@/components/SetupWizard.vue';
import PerfilView from '@/components/PerfilView.vue';
// Lo sirve el servidor de Corvy (carpeta assets/), no Vite.
const LOGO = '/assets/corvy.jpg';

const sidebarCollapsed = ref(false);
// Asistente de primera vez (config.setupDone en el servidor).
const setupNeeded = ref(false);
const setupOwner = ref('');
function onSetupDone() { setupNeeded.value = false; loadStatus(); loadModels(true); }
const extConnected = ref(null);
const extLabel = computed(() => (extConnected.value === null ? 'Revisando extensión…' : extConnected.value ? 'Extensión conectada' : 'Extensión desconectada'));
async function loadExtension() {
  if (document.hidden || store.authRequired) return;
  try {
    extConnected.value = !!(await api('/api/ext/status')).connected;
  } catch {
    extConnected.value = false;
  }
}

const desktopTabs = [
  { id: 'inicio', label: 'Inicio', icon: LayoutGrid },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'control', label: 'Control', icon: Settings },
  { id: 'agenda', label: 'Agenda', icon: Calendar },
  { id: 'hub', label: 'Hub', icon: Folder },
  { id: 'cuota', label: 'Uso de IA', icon: Activity },
  { id: 'consola', label: 'Consola', icon: Terminal },
  { id: 'perfil', label: 'Sobre ti', icon: UserRound }
];

const mobileTabs = [
  { id: 'inicio', label: 'Inicio', icon: LayoutGrid },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'control', label: 'Control', icon: Settings },
  { id: 'agenda', label: 'Agenda', icon: Calendar },
  { id: 'hub', label: 'Más', icon: MoreHorizontal }
];

// Interfaz a gusto del usuario (data/ui.json, la cambia Corvy con ui.set): pestañas ocultas, color y CSS propio.
const userUi = computed(() => store.status?.ui || {});
const hidden = computed(() => new Set(userUi.value.hiddenTabs || []));
const shownDesktopTabs = computed(() => desktopTabs.filter((t) => !hidden.value.has(t.id)));
const shownMobileTabs = computed(() => mobileTabs.filter((t) => !hidden.value.has(t.id)));
watch(userUi, (ui) => {
  const root = document.documentElement;
  if (ui.accent) root.style.setProperty('--col-2', ui.accent); else root.style.removeProperty('--col-2');
  let tag = document.getElementById('corvy-user-css');
  if (!tag) { tag = document.createElement('style'); tag.id = 'corvy-user-css'; document.head.appendChild(tag); }
  tag.textContent = ui.css || '';
  if (hidden.value.has(store.tab)) store.tab = 'chat';
}, { immediate: true });

const isMobileTabActive = (id) => store.tab === id || (id === 'hub' && ['hub', 'cuota', 'consola', 'perfil'].includes(store.tab));

const VIEW_MAP = {
  inicio: InicioView,
  agenda: AgendaView,
  control: ControlView,
  cuota: IaView,
  consola: ConsolaView,
  chat: ChatView,
  hub: HubView,
  perfil: PerfilView
};
const activeView = computed(() => VIEW_MAP[store.tab] || InicioView);
// Estas vistas hacen scroll por dentro; el marco no debe desplazarse.
const fillsScreen = computed(() => ['chat', 'consola'].includes(store.tab));

let statusTimer = null;
let extensionTimer = null;
const onKey = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); store.cmdkOpen = !store.cmdkOpen; }
  else if (e.key === 'Escape') { store.modal = null; store.cmdkOpen = false; }
};

function bootPanel() {
  initRealtime();
  loadStatus();
  loadModels();
  api('/api/setup').then((r) => { setupOwner.value = r.ownerName || ''; setupNeeded.value = !r.done || new URLSearchParams(location.search).has('setup'); }).catch(() => {});
  api('/api/overview?lite=1').then((o) => { if (o.projectsDir) store.projectsDir = o.projectsDir; }).catch(() => {});
}

onMounted(() => {
  // Paletas viejas guardadas en el navegador: ya no se usan (los colores salen de theme.css).
  try { localStorage.removeItem('corvy_palette_console_v1'); localStorage.removeItem('corvy_palette_mode_console_v1'); } catch {}
  const params = new URLSearchParams(location.search);
  if (params.has('auth_error')) {
    store.authRequired = true;
    store.authError = 'Token inválido';
    history.replaceState(null, '', '/');
  } else {
    bootPanel();
  }
  statusTimer = setInterval(() => {
    if (!document.hidden && !store.authRequired && (store.tab === 'inicio' || store.tab === 'cuota')) loadStatus();
  }, 5000);
  loadExtension();
  extensionTimer = setInterval(loadExtension, 15000);
  document.addEventListener('keydown', onKey);
  window.corvyShare = ({ text = '', files = [] } = {}) => {
    store.chatPrefill = { text, files, newThread: true, title: files.length ? `Compartido: ${files[0].name}` : 'Compartido', send: false };
    store.tab = 'chat';
  };
  // La APK lo llama al tocar una notificación de un chat.
  window.corvyOpenChat = (id) => {
    if (!id) return;
    store.chatOpenId = String(id);
    store.tab = 'chat';
  };
  window.corvyNative = (msg = {}) => {
    if (msg.type === 'pcs') {
      store.nativePcs = Array.isArray(msg.pcs) ? msg.pcs : null;
    } else if (msg.type === 'scan_done') {
      store.chatPrefill = { text: `Escaneé ${msg.pages} página(s). `, files: [{ path: msg.pdf, name: msg.name }], newThread: true, title: msg.name, send: false };
      store.tab = 'chat';
      toast(`PDF listo: ${msg.name}`);
    } else if (msg.type === 'note_done') {
      if (store.dictatingToChat || msg.mode === 'dictate') {
        store.dictatingToChat = false;
        const txt = String(msg.text || msg.message || '').trim();
        if (txt && !/^No escuché/i.test(txt)) {
          store.chatPrefill = { text: txt, send: false, append: true };
          store.tab = 'chat';
          toast('Dictado con Google listo');
        } else {
          toast(txt || 'No se detectó voz');
        }
      } else {
        toast(msg.message || 'Nota guardada');
        store.tasksVersion++;
      }
    } else if (msg.type === 'dictate_error') {
      store.dictatingToChat = false;
      toast(msg.message);
    } else if (msg.message) {
      toast(msg.message);
    }
  };
});

onUnmounted(() => {
  clearInterval(statusTimer);
  clearInterval(extensionTimer);
  document.removeEventListener('keydown', onKey);
});
</script>
