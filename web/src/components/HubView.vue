<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Subnavegación móvil (.m-subnav de v1.html) -->
    <div class="md:hidden flex gap-1.5 overflow-x-auto pb-0.5">
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-primary bg-soft text-primary text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'hub'"
      >Hub</button>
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

    <!-- Cabecera y selector de sub-vista (Inacap · Archivos · Sistema) -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="text-xs text-muted-foreground">Inacap · Archivos · Sistema</div>
        <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
          Hub de proyectos y archivos
        </h2>
      </div>
      <div class="flex gap-1.5">
        <button
          v-for="s in SUBS"
          :key="s.id"
          type="button"
          class="min-h-9 px-3.5 rounded-sm border text-ui font-medium cursor-pointer"
          :class="sub === s.id
            ? 'border-primary bg-soft text-foreground font-semibold'
            : 'border-border bg-surface md:bg-surface-2 text-subtle'"
          @click="setSub(s.id)"
        >{{ s.label }}</button>
      </div>
    </div>

    <!-- =========================================================== -->
    <!-- SUB 1: INACAP (Ramos SIGA, Evaluaciones 45d, Gmail no leídos) -->
    <!-- =========================================================== -->
    <div v-if="sub === 'academico'" class="grid grid-cols-1 md:grid-cols-12 gap-3.5 md:gap-4">
      <!-- Ramos SIGA -->
      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 class="m-0 text-base font-semibold">Inacap</h3>
            <div class="text-xs text-muted-foreground">
              {{ inacap.sigaConnected ? `SIGA · ${inacap.term || 'Sincronizado'}` : 'SIGA & Calendario AAI' }}
            </div>
          </div>
          <div class="flex gap-1.5">
            <button
              type="button"
              class="min-h-8.5 px-3 rounded-sm border border-primary bg-soft text-foreground text-xs font-semibold cursor-pointer"
              :disabled="syncingSiga"
              @click="syncSiga"
            >{{ syncingSiga ? 'Sincronizando…' : 'Sync SIGA' }}</button>
            <button
              type="button"
              class="min-h-8.5 px-2.5 rounded-sm border border-border bg-background text-xs cursor-pointer"
              @click="loadInacap"
            >Actualizar</button>
          </div>
        </div>

        <div v-if="!inacap.configured && !inacap.sigaConnected" class="flex gap-2">
          <input
            v-model="inacapUrl"
            type="text"
            placeholder="Opcional: URL .ics de aai.inacap.cl"
            class="flex-1 min-h-9.5 px-3 rounded-sm border border-border bg-background text-foreground text-ui"
          >
          <button
            type="button"
            class="min-h-9.5 px-3.5 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
            @click="saveInacap"
          >Conectar</button>
        </div>

        <table v-if="inacap.courses.length" class="w-full border-collapse text-ui">
          <thead>
            <tr>
              <th class="text-left py-2 px-1.5 text-muted-foreground font-medium border-b border-border">Ramo</th>
              <th class="text-right py-2 px-1.5 text-muted-foreground font-medium border-b border-border tabular-nums">Nota</th>
              <th class="text-right py-2 px-1.5 text-muted-foreground font-medium border-b border-border tabular-nums">Asistencia</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in inacap.courses" :key="c.code || c.name">
              <td class="py-2.5 px-1.5 border-b border-border font-medium">{{ c.name }}</td>
              <td class="py-2.5 px-1.5 border-b border-border text-right tabular-nums font-semibold">{{ c.lastGrade || 'S/N' }}</td>
              <td class="py-2.5 px-1.5 border-b border-border text-right tabular-nums text-cool">{{ c.attendance || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Evaluaciones próximos 45 días -->
      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="m-0 text-base font-semibold">Evaluaciones</h3>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">próximos 45 días</span>
        </div>

        <div class="flex flex-col">
          <div
            v-for="(ev, i) in inacap.items.slice(0, 10)"
            :key="i"
            class="flex items-center justify-between gap-3 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <span class="w-10 shrink-0 flex flex-col items-center font-mono tabular-nums">
                <span class="text-base font-semibold leading-tight">{{ evDay(ev.dueIso) }}</span>
                <span class="text-3xs uppercase text-muted-foreground">{{ evMonth(ev.dueIso) }}</span>
              </span>
              <div class="min-w-0 flex-1">
                <div class="text-ui md:text-sm font-medium truncate">{{ ev.summary }}</div>
                <div class="text-xs text-muted-foreground truncate">{{ ev.course }}</div>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span
                class="text-2xs font-semibold tabular-nums px-2 py-0.5 rounded-full"
                :class="ev.daysLeft <= 2 ? 'bg-primary text-primary-foreground font-semibold' : 'text-cool'"
              >{{ fmtDaysLeft(ev.daysLeft) }}</span>
              <button
                type="button"
                class="min-h-8 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-xs font-medium cursor-pointer"
                @click="prepareEntrega(ev)"
              >Preparar</button>
            </div>
          </div>
          <div v-if="(inacap.configured || inacap.sigaConnected) && !inacap.items.length" class="text-ui text-muted-foreground">
            Sin evaluaciones próximas en los siguientes 45 días.
          </div>
          <div v-if="!inacap.configured && !inacap.sigaConnected" class="text-ui text-muted-foreground">
            Conecta SIGA o el calendario .ics para ver tus evaluaciones.
          </div>
        </div>
      </div>

      <!-- Gmail no leídos -->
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

      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="min-w-0">
            <div class="text-xs text-muted-foreground">Explorador &amp; FFmpeg</div>
            <div class="font-mono tabular-nums text-ui truncate">{{ filesDir }}</div>
          </div>
          <div class="flex gap-2">
            <button
              v-if="inApp"
              type="button"
              class="min-h-9 px-3 rounded-sm border border-border bg-surface-2 text-xs font-medium cursor-pointer"
              @click="nativeSend({ type: 'scan' })"
            >Escanear PDF</button>
            <button
              type="button"
              class="min-h-9 px-3.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
              @click="openFolder"
            >Abrir en el PC</button>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex gap-1.5 overflow-x-auto">
            <button
              v-for="d in [{ id: 'corvy', label: 'Corvy' }, { id: 'proyectos', label: 'Proyectos' }, { id: 'inacap', label: 'Inacap' }, { id: 'downloads', label: 'Descargas' }]"
              :key="d.id"
              type="button"
              class="min-h-8 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-xs font-medium cursor-pointer hover:border-primary"
              @click="loadFiles(d.id)"
            >{{ d.label }}</button>
          </div>
          <div class="relative flex items-center w-full sm:w-64">
            <input
              v-model="fileSearch"
              type="text"
              placeholder="Filtrar archivos..."
              class="w-full min-h-8.5 pl-3 pr-8 rounded-sm border border-border bg-background text-foreground text-xs focus:border-primary outline-none"
            >
            <button
              v-if="fileSearch"
              type="button"
              class="absolute right-1.5 w-6 h-6 rounded-xs border-0 bg-transparent text-muted-foreground cursor-pointer"
              @click="fileSearch = ''"
            >×</button>
          </div>
        </div>

        <div class="flex flex-col">
          <div
            v-for="e in filteredFiles"
            :key="e.path"
            class="flex items-center justify-between gap-3 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
          >
            <div
              class="flex items-center gap-2.5 min-w-0 flex-1"
              :class="{ 'cursor-pointer': e.isDir }"
              @click="e.isDir && loadFiles(e.path)"
            >
              <span
                class="w-9 h-8 shrink-0 rounded-sm flex items-center justify-center font-mono tabular-nums text-3xs font-bold border"
                :class="e.isDir ? 'bg-background border-border text-cool' : 'bg-soft border-primary text-primary'"
              >{{ e.isDir ? 'DIR' : extOf(e.name) }}</span>
              <div class="min-w-0 flex-1">
                <div class="text-ui md:text-sm font-medium truncate">{{ e.name }}</div>
                <div class="text-2xs font-mono text-muted-foreground tabular-nums">
                  {{ e.isDir ? 'Abrir carpeta' : `${Math.round(e.size / 1024)} KB · ${e.kind}` }}
                </div>
              </div>
            </div>
            <div class="flex gap-1.5 shrink-0">
              <button
                v-for="fmt in (e.formats || []).slice(0, 2)"
                :key="fmt.id"
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-2xs font-mono tabular-nums cursor-pointer"
                @click="convertFile(e.path, fmt.id)"
              >{{ fmt.label }}</button>
            </div>
          </div>
          <div v-if="!filteredFiles.length" class="text-ui text-muted-foreground py-2">Carpeta vacía.</div>
        </div>
      </div>
    </div>

    <!-- =========================================================== -->
    <!-- SUB 3: SISTEMA (Proyectos Cloud + Procesos Top RAM)         -->
    <!-- =========================================================== -->
    <div v-if="sub === 'cloud'" class="grid grid-cols-1 md:grid-cols-12 gap-3.5 md:gap-4">
      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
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
              <div class="text-sm font-medium">Forja Studio Tunnel</div>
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

      <div class="md:col-span-6 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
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
import { api, inApp, nativeSend, openMobileModal, store, toast } from '@/store';

const SUBS = [
  { id: 'academico', label: 'Inacap' },
  { id: 'archivos', label: 'Archivos' },
  { id: 'cloud', label: 'Sistema' }
];
const sub = ref('academico');
const inacap = reactive({ configured: false, sigaConnected: false, term: '', courses: [], items: [] });
const inacapUrl = ref('');
const syncingSiga = ref(false);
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

function fmtDaysLeft(d) {
  if (d <= 0) return 'HOY';
  return d === 1 ? '1 día' : `${d} días`;
}
function evDay(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '--' : String(d.getDate()).padStart(2, '0');
}
function evMonth(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
}
const extOf = (name) => (String(name).split('.').pop() || '').slice(0, 4).toUpperCase();

async function loadInacap() {
  try {
    const d = await api('/api/inacap');
    inacap.configured = !!d.configured;
    inacap.sigaConnected = !!d.sigaConnected;
    inacap.term = d.term || '';
    inacap.courses = d.courses || [];
    inacap.items = d.items || [];
  } catch {}
}
async function syncSiga() {
  syncingSiga.value = true;
  try {
    const r = await api('/api/inacap/sync-siga', 'POST', {});
    toast(r.message || 'SIGA sincronizado');
    await loadInacap();
  } catch (e) { toast(e.message); }
  finally { syncingSiga.value = false; }
}
async function prepareEntrega(ev) {
  try {
    const d = await api('/api/entrega/prepare', 'POST', { title: ev.summary, course: ev.course, dueIso: ev.dueIso });
    store.chatPrefill = { text: d.text, files: d.files, newThread: true, title: `Entrega: ${ev.course}`.slice(0, 60), send: true };
    store.tab = 'chat';
  } catch (e) { toast(e.message); }
}
async function saveInacap() { await api('/api/inacap', 'POST', { url: inacapUrl.value }); toast('Inacap conectado'); loadInacap(); }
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

onMounted(() => { loadInacap(); loadGmail(); });
</script>
