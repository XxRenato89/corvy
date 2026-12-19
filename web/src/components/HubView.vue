<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Subnavegación móvil (.m-subnav de v1.html) -->
    <div class="lg:hidden flex flex-wrap gap-1.5">
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-primary bg-soft text-primary text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'hub'"
      >Mis archivos</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'herramientas'"
      >Herramientas</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'cuota'"
      >Uso de IA</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'consola'"
      >Consola</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="openMobileModal()"
      >Conexión</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'perfil'"
      >Sobre ti</button>
    </div>

    <!-- Pantalla "Mis archivos" del diseño Corvi -->
    <div class="flex items-start justify-between gap-6">
      <div class="min-w-0">
        <span class="eyebrow">Tu espacio de trabajo</span>
        <h2 class="m-0 mt-4 font-display headline text-[32px] md:text-[42px] text-foreground">Todo lo tuyo.<br><em>A mano.</em></h2>
        <p class="m-0 mt-3 text-sm md:text-[15px] text-muted-foreground">El contexto que necesitas, listo para tu próxima conversación.</p>
      </div>
      <span class="hidden md:grid place-items-center w-16 h-16 shrink-0 rounded-2xl bg-soft-cool text-cool -rotate-6"><Folder class="size-8" aria-hidden="true" /></span>
    </div>
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="s in SUBS"
        :key="s.id"
        type="button"
        class="min-h-11 px-3 rounded-full border text-sm font-medium cursor-pointer transition-colors"
        :class="sub === s.id ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-transparent text-subtle hover:text-foreground'"
        @click="setSub(s.id)"
      >{{ s.label }}</button>
    </div>

    <!-- =========================================================== -->
    <!-- SUB 1: CORREO (Gmail no leídos)                             -->
    <!-- =========================================================== -->
    <div v-if="sub === 'correo'" class="grid grid-cols-1 md:grid-cols-12 gap-3.5 md:gap-4">
      <div class="md:col-span-12 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-2.5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="m-0 text-base font-semibold">Gmail no leídos</h3>
          <button
            type="button"
            class="text-xs font-semibold text-cool bg-transparent border-0 cursor-pointer hover:underline"
            @click="loadGmail"
          >Refrescar</button>
        </div>
        <div class="flex flex-col">
          <div
            v-for="(m, i) in gmailItems"
            :key="i"
            class="py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0 flex flex-col gap-0.5 min-w-0"
          >
            <span class="text-xs text-muted-foreground font-medium truncate">{{ (m.from || '').split('<')[0] }}</span>
            <strong class="text-sm font-semibold truncate">{{ m.subject }}</strong>
            <span class="text-xs text-muted-foreground line-clamp-2">{{ (m.snippet || '').slice(0, 140) }}</span>
          </div>
          <div v-if="!gmailItems.length" class="text-ui text-muted-foreground">{{ gmailEmptyText }}</div>
        </div>
      </div>
    </div>

    <!-- =========================================================== -->
    <!-- SUB 2: ARCHIVOS (Vigilante + Explorador & FFmpeg)           -->
    <!-- =========================================================== -->
    <div v-if="sub === 'archivos'" class="flex flex-col gap-3.5 md:gap-4">
      <div class="flex flex-wrap items-center gap-2.5">
        <label class="flex-1 basis-48 min-w-0 flex items-center gap-2.5 min-h-11 px-3.5 rounded-lg border border-border bg-field text-muted-foreground focus-within:border-border-strong">
          <Search class="size-4.5 shrink-0" aria-hidden="true" />
          <input v-model="fileSearch" type="search" aria-label="Buscar en tus archivos" placeholder="Buscar en tus archivos..." class="w-full min-w-0 bg-transparent border-0 outline-none text-base text-foreground">
        </label>
        <button type="button" class="inline-flex items-center gap-2 min-h-11 px-4 rounded-lg bg-primary text-primary-foreground text-ui font-semibold cursor-pointer hover:brightness-110 disabled:opacity-60" :disabled="uploading" @click="fileInput?.click()">
          <Plus class="size-4.5" aria-hidden="true" /> {{ uploading ? 'Subiendo…' : 'Subir archivo' }}
        </button>
        <input ref="fileInput" type="file" multiple hidden @change="onPick">
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex gap-1.5 overflow-x-auto">
          <button
            v-for="d in [{ id: 'corvy', label: 'Corvy' }, { id: 'proyectos', label: 'Proyectos' }, { id: 'downloads', label: 'Descargas' }]"
            :key="d.id"
            type="button"
            class="min-h-8 px-3 rounded-md border border-border bg-transparent text-xs font-medium text-subtle cursor-pointer hover:border-border-strong hover:text-foreground"
            @click="loadFiles(d.id)"
          >{{ d.label }}</button>
        </div>
        <div class="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <span class="font-mono text-2xs text-muted-foreground truncate max-w-80" :title="filesDir">{{ filesDir }}</span>
          <button v-if="inApp" type="button" class="min-h-8 px-3 rounded-md border border-border bg-transparent text-xs font-medium cursor-pointer" @click="nativeSend({ type: 'scan' })">Escanear PDF</button>
          <button type="button" class="min-h-8 px-3 rounded-md border border-border bg-transparent text-xs font-medium cursor-pointer hover:border-border-strong" @click="openFolder">Abrir en el PC</button>
        </div>
      </div>

      <div class="rounded-xl border border-border bg-surface-2 overflow-hidden">
        <div class="hidden @2xl/panel:grid grid-cols-[minmax(0,1fr)_5rem_6rem_1rem] gap-3 px-4 py-3 border-b border-border text-sm font-semibold text-muted-foreground">
          <span>Nombre del archivo</span><span>Tamaño</span><span>Añadido</span><span></span>
        </div>
        <component
          :is="e.isDir ? 'button' : 'a'"
          v-for="(e, i) in filteredFiles"
          :key="e.path"
          :type="e.isDir ? 'button' : undefined"
          :href="e.isDir ? undefined : downloadHref(e.path)"
          :download="e.isDir || isPreviewableFile(e.path) ? undefined : e.name"
          class="group w-full grid grid-cols-[minmax(0,1fr)_auto] @2xl/panel:grid-cols-[minmax(0,1fr)_5rem_6rem_1rem] items-center gap-2 @2xl/panel:gap-3 px-3 @2xl/panel:px-4 py-3 border-0 border-b border-border last:border-b-0 bg-transparent text-left text-foreground no-underline cursor-pointer hover:bg-muted transition-colors"
          @click="onHubFileClick($event, e)"
        >
          <span class="flex items-center gap-2 @lg/panel:gap-3.5 min-w-0">
            <span class="grid place-items-center w-10 h-10 shrink-0 rounded-lg" :class="e.isDir ? 'bg-soft-cool text-cool' : FILE_TONES[i % FILE_TONES.length]">
              <component :is="e.isDir ? Folder : FileText" class="size-5" aria-hidden="true" />
            </span>
            <span class="min-w-0 flex flex-col">
              <strong class="text-sm font-semibold truncate">{{ e.name }}</strong>
              <small class="text-xs text-muted-foreground truncate">{{ e.isDir ? 'Carpeta' : `${extOf(e.name) || 'Archivo'} · ${e.kind}` }}</small>
            </span>
            <span v-if="e.formats?.length" class="hidden @min-[50rem]/panel:flex shrink-0 gap-1.5 ml-auto pl-3">
              <button
                v-for="fmt in e.formats.slice(0, 2)"
                :key="fmt.id"
                type="button"
                class="min-h-7 px-2.5 rounded-md border border-border bg-surface text-2xs font-mono cursor-pointer hover:border-border-strong"
                :title="`Convertir a ${fmt.label}`"
                @click.prevent.stop="convertFile(e.path, fmt.id)"
              >{{ fmt.label }}</button>
            </span>
          </span>
          <span class="hidden @2xl/panel:block text-sm text-muted-foreground tabular-nums">{{ e.isDir ? '—' : fmtSize(e.size) }}</span>
          <span class="text-ui text-muted-foreground tabular-nums">{{ fmtWhen(e.mtime) }}</span>
          <ChevronRight class="hidden @2xl/panel:block size-4 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
        </component>
        <div v-if="!filteredFiles.length" class="px-5 py-8 text-center text-ui text-muted-foreground">
          {{ fileSearch ? 'No hay archivos con ese nombre. Prueba otra búsqueda.' : 'Carpeta vacía.' }}
        </div>
      </div>

      <button
        type="button"
        class="flex flex-col items-center gap-1.5 w-full py-8 px-5 rounded-xl border border-dashed border-border-strong bg-transparent text-center cursor-pointer hover:bg-muted transition-colors"
        :class="dragging ? 'border-primary bg-soft' : ''"
        :disabled="uploading"
        @click="fileInput?.click()"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDrop"
      >
        <Plus class="size-6 text-muted-foreground" aria-hidden="true" />
        <strong class="text-sm font-semibold text-foreground">Un poco más de contexto hace la diferencia.</strong>
        <span class="text-xs text-muted-foreground">Haz clic o arrastra archivos aquí · PDF, TXT, MD, imágenes y más</span>
        <small class="text-2xs text-muted-foreground">Se guardan en la carpeta Subidas de Corvy, en tu PC.</small>
      </button>

      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div>
          <h3 class="m-0 text-base font-semibold">Vigilante de archivos</h3>
          <div class="text-xs text-muted-foreground">Reglas automáticas en Descargas · 0 tokens</div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div class="flex items-center justify-between gap-3 p-3 rounded-md bg-surface-2 md:bg-background border border-border">
            <span class="text-ui font-medium">Convertir .ogg a .mp3</span>
            <button
              type="button"
              class="min-h-7.5 px-3 rounded-sm border text-xs font-medium cursor-pointer"
              :class="dlRules.autoConvertOgg ? 'border-primary bg-primary text-primary-foreground font-semibold' : 'border-border bg-surface text-muted-foreground'"
              @click="dlRules.autoConvertOgg = !dlRules.autoConvertOgg; saveDlRules()"
            >{{ dlRules.autoConvertOgg ? 'Activo' : 'Off' }}</button>
          </div>
          <label class="flex items-center justify-between gap-3 p-3 rounded-md bg-surface-2 md:bg-background border border-border text-ui font-medium">
            Avisar si pesa ≥
            <span class="flex items-center gap-1.5">
              <input
                type="number"
                min="0"
                max="5000"
                v-model.number="dlRules.notifyLargeMb"
                @change="saveDlRules"
                class="w-20 min-h-8 px-2 rounded-sm border border-border bg-surface text-foreground font-mono tabular-nums text-center text-ui"
              >
              MB
            </span>
          </label>
        </div>
      </div>
    </div>

    <!-- =========================================================== -->
    <!-- SUB 3: SISTEMA (Proyectos Cloud + Procesos Top RAM)         -->
    <!-- =========================================================== -->
    <div v-if="sub === 'cloud'" class="grid grid-cols-1 @2xl/panel:grid-cols-12 gap-3.5">
      <div class="@2xl/panel:col-span-6 min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="m-0 text-base font-semibold">Proyectos</h3>
            <div class="text-xs text-muted-foreground">Vercel · Expo · Forja</div>
          </div>
          <button
            type="button"
            class="min-h-8.5 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-xs font-medium cursor-pointer"
            @click="loadCloud(true)"
          >Escanear Render</button>
        </div>
        <div class="flex flex-col">
          <div v-if="cloud.forjaUrl" class="flex items-center justify-between gap-2.5 py-2.5 border-b border-border">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium">Forge Studio</div>
              <div class="text-2xs font-mono tabular-nums text-muted-foreground truncate">{{ cloud.forjaUrl }}</div>
            </div>
            <a :href="cloud.forjaUrl" target="_blank" class="min-h-7.5 px-3 rounded-sm border border-border bg-background text-foreground text-xs inline-flex items-center no-underline">Abrir</a>
          </div>
          <div v-for="v in cloud.vercel" :key="v.name" class="flex items-center justify-between gap-2.5 py-2.5 border-b border-border last:border-b-0">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium">{{ v.name }}</div>
              <div class="text-2xs font-mono tabular-nums text-muted-foreground truncate">{{ v.url }}</div>
            </div>
            <a :href="v.url" target="_blank" class="min-h-7.5 px-3 rounded-sm border border-border bg-background text-foreground text-xs inline-flex items-center no-underline">Ver</a>
          </div>
          <div v-for="e in cloud.expo" :key="e.easId" class="py-2.5 border-b border-border last:border-b-0 min-w-0">
            <div class="text-sm font-medium">Expo: {{ e.name }}</div>
            <div class="text-2xs font-mono tabular-nums text-muted-foreground truncate">{{ e.dir }}</div>
          </div>
          <pre v-if="cloud.render?.output" class="mt-2 bg-background p-2.5 rounded-sm border border-border font-mono tabular-nums text-2xs whitespace-pre-wrap">{{ cloud.render.output }}</pre>
        </div>
      </div>

      <div class="@2xl/panel:col-span-6 min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="m-0 text-base font-semibold">Procesos · top RAM</h3>
          <button
            type="button"
            class="text-xs font-semibold text-cool bg-transparent border-0 cursor-pointer hover:underline"
            @click="loadProcs"
          >Actualizar</button>
        </div>
        <div class="flex flex-col">
          <div
            v-for="p in procs"
            :key="p.Id"
            class="flex items-center gap-2.5 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
          >
            <div class="min-w-0 flex-1 flex flex-col gap-1">
              <div class="flex justify-between gap-2 text-ui">
                <span class="font-medium truncate">{{ p.ProcessName }} <span class="text-muted-foreground font-mono tabular-nums text-2xs">#{{ p.Id }}</span></span>
                <span class="tabular-nums text-cool shrink-0">{{ p.memMb }} MB</span>
              </div>
              <div class="h-1 rounded-xs bg-background overflow-hidden">
                <span class="block h-full rounded-xs bg-primary" :style="{ width: `${Math.round((p.memMb / maxMem) * 100)}%` }"></span>
              </div>
            </div>
            <button
              type="button"
              class="min-h-7 px-2.5 rounded-sm border border-bad/40 bg-transparent text-bad text-xs cursor-pointer shrink-0"
              @click="killProc(p.Id)"
            >Cerrar</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ChevronRight, FileText, Folder, Plus, Search } from 'lucide-vue-next';
import { api, inApp, nativeSend, openMobileModal, store, toast, featureOn, LOCALE } from '@/store';
import { IMG_RE, downloadHref, isPreviewableFile, openFileViewer } from '@/lib/fileViewer';

function onHubFileClick(ev, entry) {
  if (entry.isDir) {
    loadFiles(entry.path);
    return;
  }
  if (isPreviewableFile(entry.path)) {
    ev.preventDefault();
    if (IMG_RE.test(entry.path)) {
      const imgs = filteredFiles.value.filter((x) => !x.isDir && IMG_RE.test(x.path)).map((x) => x.path);
      openFileViewer(entry.path, imgs);
    } else {
      openFileViewer(entry.path);
    }
    return;
  }
  if (typeof window !== 'undefined' && window.ReactNativeWebView) {
    ev.preventDefault();
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'share_file',
      url: new URL(downloadHref(entry.path), location.href).href,
      name: entry.name
    }));
    toast('Preparando archivo para guardar o compartir…');
  }
}

const SUBS = computed(() => [
  { id: 'archivos', label: 'Archivos' },
  ...(featureOn('correo') ? [{ id: 'correo', label: 'Correo' }] : []),
  { id: 'cloud', label: 'Proyectos y sistema' }
]);
const sub = ref('archivos'); // la pantalla del diseño abre en los archivos
const gmailItems = ref([]);
const gmailEmptyText = ref('Sin correos nuevos sin leer.');
const filesDir = ref('corvy');
const fileEntries = ref([]);
const fileSearch = ref('');
const dlRules = reactive({ autoConvertOgg: true, notifyLargeMb: 100 });
const cloud = reactive({ forjaUrl: null, vercel: [], expo: [], render: null });
const procs = ref([]);
const maxMem = computed(() => Math.max(1, ...procs.value.map((p) => Number(p.memMb) || 0)));

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const filteredFiles = computed(() => {
  const q = norm(fileSearch.value.trim());
  if (!q) return fileEntries.value;
  return fileEntries.value.filter((e) => norm(e.name).includes(q));
});

function setSub(s) {
  sub.value = s;
  if (s === 'archivos') { loadFiles(filesDir.value || 'corvy'); loadDlRules(); }
  if (s === 'cloud') { loadCloud(false); loadProcs(); }
}

const FILE_TONES = ['bg-soft text-primary', 'bg-tertiary text-tertiary-foreground', 'bg-soft-cool text-cool'];
const fmtSize = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);
function fmtWhen(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
  return days <= 0 ? 'Hoy' : days === 1 ? 'Ayer' : d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
}
const fileInput = ref(null);
const uploading = ref(false);
const dragging = ref(false);
// Subir: el mismo /api/upload del chat (queda en Subidas); luego muestra esa carpeta.
async function uploadFiles(list) {
  const files = Array.from(list || []);
  if (!files.length) return;
  uploading.value = true;
  let last = '';
  try {
    for (const file of files) {
      try {
        const r = await fetch(`/api/upload?name=${encodeURIComponent(file.name || 'archivo')}`, { method: 'POST', credentials: 'same-origin', body: file });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || `HTTP ${r.status}`);
        last = d.path;
      } catch (err) { toast(`No se subió ${file.name}: ${err.message}`); }
    }
    if (last) { toast(files.length === 1 ? 'Archivo subido' : 'Archivos subidos'); await loadFiles(last.replace(/[\\/][^\\/]+$/, '')); }
  } finally { uploading.value = false; }
}
const onPick = (e) => { uploadFiles(e.target.files); e.target.value = ''; };
const onDrop = (e) => { dragging.value = false; uploadFiles(e.dataTransfer?.files); };
const extOf = (name) => (String(name).split('.').pop() || '').slice(0, 4).toUpperCase();

async function loadGmail() {
  gmailEmptyText.value = 'Consultando Gmail...';
  try {
    const g = await api('/api/gmail');
    gmailItems.value = g.items || [];
    gmailEmptyText.value = 'Sin correos nuevos sin leer.';
  } catch (e) { gmailEmptyText.value = e.message; }
}
async function loadFiles(dir) {
  const f = await api(`/api/files?dir=${encodeURIComponent(dir)}`);
  filesDir.value = f.dir;
  fileEntries.value = f.entries || [];
}
async function loadDlRules() { try { const r = await api('/api/download-rules'); Object.assign(dlRules, r.rules || {}); } catch {} }
async function saveDlRules() {
  try {
    const r = await api('/api/download-rules', 'POST', dlRules);
    Object.assign(dlRules, r.rules || {});
    toast(r.message || 'Reglas guardadas');
  } catch (e) { toast(e.message); }
}
async function openFolder() { const r = await api('/api/action', 'POST', { type: 'open_folder', value: filesDir.value }); toast(r.message); }
async function convertFile(path, format) {
  toast(`Convirtiendo a ${format}...`);
  const r = await api('/api/action', 'POST', { type: 'media_convert', path, format });
  toast(r.message);
  loadFiles(filesDir.value);
}
async function loadCloud(withRender) {
  const d = await api(`/api/cloud${withRender ? '?render=1' : ''}`);
  Object.assign(cloud, { forjaUrl: d.forjaUrl, vercel: d.vercel || [], expo: d.expo || [], render: d.render || null });
}
async function loadProcs() { const d = await api('/api/procs'); procs.value = d.procs || []; }
async function killProc(pid) { const r = await api('/api/action', 'POST', { type: 'kill_app', value: pid }); toast(r.message); loadProcs(); }

watch(() => store.hubSub, (s) => { if (s) { setSub(s); store.hubSub = ''; } }, { immediate: true });

onMounted(() => { if (sub.value === 'correo') loadGmail(); else setSub(sub.value); });
</script>
