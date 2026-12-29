<template>
  <AuthGate v-if="store.authRequired" @authenticated="bootPanel" />
  <div v-else class="h-dvh w-full flex flex-col lg:flex-row overflow-hidden text-foreground pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
    <!-- Cabecera móvil (.phone-top) -->
    <TopBar />

    <!-- Sidebar escritorio (.sidebar de v1.html) -->
    <aside
      class="hidden lg:flex shrink-0 min-h-0 flex-col pt-5 xl:pt-8 overflow-y-auto overflow-x-hidden bg-sidebar border-r border-border motion-safe:transition-[width] duration-150"
      :class="sidebarCollapsed ? 'w-18 px-2.5' : 'w-52 px-3 xl:w-[272px] xl:px-5'"
      aria-label="Navegación principal"
    >
      <!-- Marca: logo + "corvy." como en el diseño; la flecha contrae el menú -->
      <div class="flex items-center gap-2 mb-7" :class="sidebarCollapsed ? 'flex-col' : 'pl-2'">
        <button type="button" class="flex items-center gap-2 bg-transparent border-0 p-0 text-foreground cursor-pointer" aria-label="corvy, ir al inicio" @click="store.tab = 'inicio'">
          <img :src="LOGO" alt="" class="w-9 h-9 shrink-0 rounded-lg" width="36" height="36">
          <span v-if="!sidebarCollapsed" class="text-[34px] leading-none font-bold tracking-[-0.065em]">corvy<span class="text-serif">.</span></span>
        </button>
        <button
          type="button"
          class="w-8 h-8 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition-colors"
          :class="sidebarCollapsed ? '' : 'ml-auto'"
          @click="sidebarCollapsed = !sidebarCollapsed"
          :aria-expanded="!sidebarCollapsed"
          aria-label="Contraer o expandir menú"
          :title="sidebarCollapsed ? 'Expandir menú' : 'Contraer menú'"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" :class="sidebarCollapsed ? 'rotate-180' : ''">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      </div>

      <PcSwitcher v-if="!sidebarCollapsed" card class="mb-5" />

      <button
        type="button"
        class="flex items-center gap-2.5 min-h-12 px-4 mb-6 rounded-lg bg-primary text-primary-foreground text-[13.5px] font-semibold shadow-sm hover:brightness-110 cursor-pointer transition"
        :class="sidebarCollapsed ? 'justify-center px-0' : ''"
        title="Nuevo chat"
        @click="newChat"
      >
        <Plus class="w-4.5 h-4.5 shrink-0" aria-hidden="true" />
        <span v-if="!sidebarCollapsed">Nuevo chat</span>
      </button>

      <nav class="flex flex-col gap-1" aria-label="Secciones">
        <button
          v-for="t in shownDesktopTabs"
          :key="t.id"
          type="button"
          class="group flex items-center gap-3 w-full min-h-11 px-3 rounded-lg text-[13.5px] text-left whitespace-nowrap cursor-pointer transition-colors"
          :class="[
            sidebarCollapsed ? 'justify-center px-0' : '',
            store.tab === t.id
              ? 'bg-soft text-foreground font-semibold'
              : 'text-subtle font-normal hover:bg-muted hover:text-foreground'
          ]"
          @click="store.tab = t.id"
          :aria-label="t.label"
          :title="sidebarCollapsed ? t.label : undefined"
          :aria-current="store.tab === t.id ? 'page' : undefined"
        >
          <component :is="t.icon" class="w-4.5 h-4.5 shrink-0" :class="store.tab === t.id ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground'" :stroke-width="1.6" aria-hidden="true" />
          <span v-if="!sidebarCollapsed">{{ t.label }}</span>
          <span v-if="!sidebarCollapsed && store.tab === t.id" class="ml-auto w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true"></span>
        </button>
      </nav>

      <!-- Conversaciones recientes: las últimas 5; la lupa abre todas en el chat -->
      <div v-if="!sidebarCollapsed && recentChats.length" class="mt-8 shrink-0 flex flex-col">
        <div class="flex items-center justify-between pl-3 pr-1 mb-2 text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">
          Conversaciones recientes
          <button type="button" class="w-7 h-7 grid place-items-center rounded-md bg-transparent border-0 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer" title="Buscar conversaciones" aria-label="Buscar conversaciones" @click="searchChats">
            <Search class="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
        <button
          v-for="c in recentChats"
          :key="c.id"
          type="button"
          class="flex items-center gap-2.5 w-full min-h-9 px-3 rounded-md text-[12.5px] text-left cursor-pointer transition-colors"
          :class="store.tab === 'chat' && openChatId === c.id ? 'bg-soft text-foreground' : 'text-subtle hover:bg-muted hover:text-foreground'"
          @click="openChat(c.id)"
        >
          <span class="w-1.5 h-px shrink-0 bg-current opacity-60" aria-hidden="true"></span>
          <span class="truncate">{{ c.title || 'Sin título' }}</span>
          <span v-if="c.running" class="ml-auto w-1.5 h-1.5 shrink-0 rounded-full bg-ok animate-pulse" title="Trabajando" aria-label="Trabajando"></span>
        </button>
      </div>

      <div class="mt-auto pt-5">
        <!-- Tarjeta del diseño (allí era el plan Pro): aquí lleva a tus modelos y cuotas reales -->
        <div v-if="!sidebarCollapsed" class="p-3.5 rounded-lg border border-border bg-soft">
          <div class="flex items-center gap-2 text-[12.5px] font-semibold text-foreground">
            <Sparkles class="w-4 h-4 text-primary" aria-hidden="true" /> Tus modelos de IA
          </div>
          <p class="m-0 mt-1 mb-3 text-[11.5px] text-muted-foreground">Cuotas y uso, al día.</p>
          <button type="button" class="flex items-center justify-between w-full min-h-9 px-3 rounded-md border border-border bg-surface text-[12px] font-medium text-foreground hover:border-border-strong cursor-pointer" @click="store.tab = 'cuota'">
            Ver uso de IA <ArrowUpRight class="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <!-- Perfil: quién usa Corvy y el estado de la extensión -->
        <div class="relative">
          <button
            type="button"
            class="flex items-center gap-2.5 w-full mt-4 py-4 border-0 border-t border-border bg-transparent text-left cursor-pointer"
            :class="sidebarCollapsed ? 'justify-center' : ''"
            title="Sobre ti"
            @click="store.tab = 'perfil'"
          >
            <span class="relative shrink-0 grid place-items-center w-9 h-9 rounded-full bg-tertiary text-tertiary-foreground text-[11px] font-semibold ring-[3px] ring-sidebar">
              {{ initials }}
              <span class="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-sidebar" :class="extConnected === null ? 'bg-muted-foreground' : extConnected ? 'bg-ok' : 'bg-bad'" :title="extLabel" aria-hidden="true"></span>
            </span>
            <span v-if="!sidebarCollapsed" class="min-w-0 flex flex-col">
              <span class="text-[13px] font-semibold text-foreground truncate">{{ setupOwner || 'Tu espacio' }}</span>
              <span class="text-[11px] text-muted-foreground truncate">{{ extLabel }}</span>
            </span>
            <span v-if="!sidebarCollapsed" class="ml-auto text-muted-foreground tracking-widest" aria-hidden="true">···</span>
          </button>
        </div>
      </div>
    </aside>

    <!-- Contenido principal (.web-main en escritorio, .phone-body en móvil) -->
    <div class="flex-1 min-w-0 min-h-0 flex flex-col">
      <!-- Barra superior del diseño: dónde estás, si todo está en línea y ayuda -->
      <header class="hidden lg:flex shrink-0 h-14 xl:h-[76px] items-center justify-between gap-4 px-5 xl:px-10 border-b border-border">
        <div class="flex items-center gap-3 min-w-0 text-[13px]">
          <span class="text-muted-foreground">Tu espacio</span>
          <span class="text-border-strong" aria-hidden="true">/</span>
          <span class="text-foreground truncate">{{ currentLabel }}</span>
        </div>
        <div class="flex min-w-0 items-center gap-3 xl:gap-4">
          <VoicePill />
          <span class="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <span class="w-1.5 h-1.5 rounded-full" :class="extConnected === false ? 'bg-bad' : 'bg-ok'" :style="{ boxShadow: '0 0 0 3px var(--color-accent-soft)' }" aria-hidden="true"></span>
            {{ extConnected === false ? 'Extensión desconectada' : 'Todo en sintonía' }}
          </span>
          <span class="w-px h-5 bg-border" aria-hidden="true"></span>
          <button type="button" class="w-8 h-8 grid place-items-center rounded-full border border-border-strong bg-transparent text-muted-foreground text-sm hover:text-foreground cursor-pointer" title="Buscar acciones y atajos (Ctrl+K)" aria-label="Ayuda y atajos" @click="store.cmdkOpen = true">?</button>
        </div>
      </header>
      <ActivityBar />
      <main
        class="@container/panel flex-1 min-w-0 min-h-0 flex flex-col overflow-x-hidden [overflow-wrap:anywhere]"
        :class="fillsScreen ? 'overflow-hidden px-2 py-2 sm:px-4 xl:px-5 [@media(max-height:440px)]:overflow-y-auto' : 'overflow-y-auto overscroll-contain px-3 py-4 sm:px-5 lg:px-6 xl:px-9 xl:py-8'"
      >
        <KeepAlive>
          <component :is="activeView" :key="store.tab" />
        </KeepAlive>
      </main>
    </div>

    <!-- Barra inferior móvil (.tab-bar de v1.html) -->
    <nav
      class="lg:hidden shrink-0 flex justify-center gap-1 bg-sidebar border-t border-border/70 px-1 pt-1 pb-[max(4px,env(safe-area-inset-bottom))] z-30"
      aria-label="Navegación móvil"
    >
      <button
        v-for="t in shownMobileTabs"
        :key="t.id"
        type="button"
        class="min-w-0 min-h-12 max-w-32 flex-1 flex flex-col items-center justify-center gap-0.5 rounded-lg border-0 text-xs leading-tight px-0.5 cursor-pointer"
        :class="isMobileTabActive(t.id) ? 'bg-soft text-foreground font-semibold [&>svg]:text-primary' : 'bg-transparent text-muted-foreground font-medium'"
        @click="t.id === 'hub' ? mobileMenu?.showModal() : store.tab = t.id"
        :aria-current="isMobileTabActive(t.id) ? 'page' : undefined"
        :aria-haspopup="t.id === 'hub' ? 'dialog' : undefined"
      >
        <component :is="t.icon" class="w-4.5 h-4.5" aria-hidden="true" />
        <span>{{ t.label }}</span>
      </button>
    </nav>

    <dialog
      ref="mobileMenu"
      aria-labelledby="mobile-menu-title"
      class="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto w-full max-w-lg max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-surface text-foreground px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop:bg-black/65"
      @click.self="mobileMenu?.close()"
    >
      <div class="flex items-center justify-between gap-3 mb-2">
        <h2 id="mobile-menu-title" class="m-0 text-lg font-semibold">Más secciones</h2>
        <button type="button" autofocus class="size-11 rounded-xl border border-border bg-surface-2 text-foreground" aria-label="Cerrar menú" @click="mobileMenu?.close()"><X class="size-5 mx-auto" aria-hidden="true" /></button>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="t in mobileMenuTabs"
          :key="t.id"
          type="button"
          class="flex min-h-12 items-center gap-2 min-w-0 rounded-xl border border-border px-2.5 py-2 text-left text-sm"
          :class="store.tab === t.id ? 'bg-soft text-foreground' : 'bg-surface-2 text-subtle'"
          :aria-current="store.tab === t.id ? 'page' : undefined"
          @click="store.tab = t.id; mobileMenu?.close()"
        ><component :is="t.icon" class="size-4 shrink-0 text-primary" aria-hidden="true" />{{ t.label }}</button>
      </div>
    </dialog>
    <SetupWizard v-if="setupNeeded" :owner-name="setupPreview ? '' : setupOwner" :preview="setupPreview" @done="onSetupDone" />
    <ModalsOverlay />
    <FileViewerModal />

    <div
      class="fixed left-1/2 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-w-[calc(100%-2rem)] -translate-x-1/2 z-[90] px-4 py-2 rounded-sm text-sm font-semibold shadow-2xl motion-safe:transition-all duration-300 ease-out pointer-events-none border border-black/20 bg-primary text-primary-foreground [overflow-wrap:anywhere]"
      :class="store.toastVisible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-6 scale-95'"
    >
      {{ store.toastMsg }}
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import { Activity, ArrowUpRight, Calendar, Folder, LayoutGrid, MessageSquare, MonitorSmartphone, MoreHorizontal, Plus, Search, Settings, Sparkles, Terminal, UserRound, Wrench, X } from 'lucide-vue-next';
import { api, initRealtime, loadModels, loadStatus, store, toast } from '@/store';
import AuthGate from '@/components/AuthGate.vue';
import TopBar from '@/components/TopBar.vue';
import PcSwitcher from '@/components/PcSwitcher.vue';
import VoicePill from '@/components/VoicePill.vue';
import ActivityBar from '@/components/ActivityBar.vue';
import InicioView from '@/components/InicioView.vue';
import ChatView from '@/components/ChatView.vue';
import ModalsOverlay from '@/components/ModalsOverlay.vue';
import FileViewerModal from '@/components/FileViewerModal.vue';

const AgendaView = defineAsyncComponent(() => import('@/components/AgendaView.vue'));
const ControlView = defineAsyncComponent(() => import('@/components/ControlView.vue'));
const IaView = defineAsyncComponent(() => import('@/components/IaView.vue'));
const ConsolaView = defineAsyncComponent(() => import('@/components/ConsolaView.vue'));
const MiniLiveView = defineAsyncComponent(() => import('@/components/MiniLiveView.vue'));
const RemoteScreenView = defineAsyncComponent(() => import('@/components/RemoteScreenView.vue'));
const HubView = defineAsyncComponent(() => import('@/components/HubView.vue'));
const SetupWizard = defineAsyncComponent(() => import('@/components/SetupWizard.vue'));
const PerfilView = defineAsyncComponent(() => import('@/components/PerfilView.vue'));
const ToolsView = defineAsyncComponent(() => import('@/components/ToolsView.vue'));
// Lo sirve el servidor de Corvy (carpeta assets/), no Vite.
const LOGO = '/assets/corvy.jpg';

const sidebarCollapsed = ref(false);
// Asistente de primera vez (config.setupDone en el servidor).
const setupNeeded = ref(false);
const setupOwner = ref('');
const setupPreview = ref(false); // ?setup=nuevo: asistente de prueba, vacío y sin guardar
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
  { id: 'pantalla', label: 'Pantalla', icon: MonitorSmartphone },
  { id: 'agenda', label: 'Agenda', icon: Calendar },
  { id: 'hub', label: 'Mis archivos', icon: Folder },
  { id: 'herramientas', label: 'Herramientas', icon: Wrench },
  { id: 'cuota', label: 'Uso de IA', icon: Activity },
  { id: 'consola', label: 'Consola', icon: Terminal },
  { id: 'envivo', label: 'En vivo', icon: Activity },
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
const mobileMenu = ref(null);
const mobileMenuTabs = computed(() => shownDesktopTabs.value.filter((t) => t.id === 'hub' || !shownMobileTabs.value.some((mobile) => mobile.id === t.id)));
watch(userUi, (ui) => {
  const root = document.documentElement;
  if (ui.accent) root.style.setProperty('--col-2', ui.accent); else root.style.removeProperty('--col-2');
  let tag = document.getElementById('corvy-user-css');
  if (!tag) { tag = document.createElement('style'); tag.id = 'corvy-user-css'; document.head.appendChild(tag); }
  tag.textContent = ui.css || '';
  if (hidden.value.has(store.tab)) store.tab = 'chat';
}, { immediate: true });

const currentLabel = computed(() => desktopTabs.find((t) => t.id === store.tab)?.label || 'Inicio');
const initials = computed(() => (setupOwner.value || 'Tú').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''));

// Conversaciones recientes del menú lateral (las mismas del chat). Se refrescan al cambiar de sección y cada 30 s.
const recentChats = ref([]);
const openChatId = ref('');
async function loadRecentChats() {
  if (document.hidden || store.authRequired) return;
  try { recentChats.value = ((await api('/api/chats')).chats || []).slice(0, 5); } catch {}
}
function openChat(id) {
  openChatId.value = id;
  store.chatOpenId = String(id);
  store.tab = 'chat';
}
function newChat() {
  openChatId.value = '';
  store.chatPrefill = { text: '', newThread: true, send: false };
  store.tab = 'chat';
  setTimeout(loadRecentChats, 800);
}
watch(() => store.tab, loadRecentChats);
function searchChats() { store.chatDrawer = true; store.tab = 'chat'; }


const isMobileTabActive =(id) => store.tab === id || (id === 'hub' && ['hub', 'herramientas', 'cuota', 'consola', 'envivo', 'perfil', 'pantalla'].includes(store.tab));

const VIEW_MAP = {
  inicio: InicioView,
  agenda: AgendaView,
  control: ControlView,
  cuota: IaView,
  consola: ConsolaView,
  envivo: MiniLiveView,
  pantalla: RemoteScreenView,
  chat: ChatView,
  hub: HubView,
  perfil: PerfilView,
  herramientas: ToolsView
};
const activeView = computed(() => VIEW_MAP[store.tab] || InicioView);
// Estas vistas hacen scroll por dentro; el marco no debe desplazarse.
const fillsScreen = computed(() => ['chat', 'consola', 'envivo', 'pantalla'].includes(store.tab));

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
  api('/api/setup').then((r) => {
    setupOwner.value = r.ownerName || '';
    store.ownerName = setupOwner.value;
    setupPreview.value = new URLSearchParams(location.search).get('setup') === 'nuevo';
    setupNeeded.value = !r.done || new URLSearchParams(location.search).has('setup');
  }).catch(() => {});
  api('/api/overview?lite=1').then((o) => { if (o.projectsDir) store.projectsDir = o.projectsDir; }).catch(() => {});
  loadRecentChats();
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
  extensionTimer = setInterval(() => { loadExtension(); loadRecentChats(); }, 15000);
  document.addEventListener('keydown', onKey);
  window.corvyShare = ({ text = '', files = [] } = {}) => {
    store.chatPrefill = { text, files, newThread: true, title: files.length ? `Compartido: ${files[0].name}` : 'Compartido', send: false };
    store.tab = 'chat';
  };
  // La APK lo llama al tocar una alerta (cuota, agenda...): abre esa sección.
  window.corvyOpenTab = (tab) => { if (tab) store.tab = String(tab); };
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
