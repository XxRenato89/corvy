<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Mini-Corvy portátil"
      @click.self="$emit('close')"
    >
      <div class="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-surface text-foreground shadow-2xl overflow-hidden">
        <!-- Cabecera -->
        <div class="flex items-center gap-2.5 px-4 py-3 border-b border-border bg-surface-2 shrink-0">
          <HardDrive class="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <h2 class="m-0 text-sm font-semibold truncate">Mini-Corvy (unilateral)</h2>
            <p class="m-0 text-2xs text-muted-foreground truncate">Solo recibe órdenes y archivos; sin acceso a tu corvyOS</p>
          </div>
          <button
            type="button"
            class="w-8 h-8 grid place-items-center rounded-md border border-border bg-surface text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
            aria-label="Actualizar"
            title="Actualizar lista"
            @click="loadNodes"
          >
            <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="w-8 h-8 grid place-items-center rounded-md border border-border bg-surface text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
            aria-label="Cerrar"
            title="Cerrar"
            @click="$emit('close')"
          >
            <X class="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <!-- Contenido con scroll interno -->
        <div class="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
          <!-- 1. Descargar o generar enlace temporal -->
          <section class="p-3 rounded-xl border border-border bg-surface-2 flex flex-col gap-2.5">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="min-w-0">
                <div class="text-xs font-semibold">Llevar o bajar en otro PC</div>
                <div class="text-2xs text-muted-foreground">Incluye token unilateral (no da acceso a este PC).</div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <a
                  href="/api/mini/package.exe"
                  download="Mini-Corvy.exe"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold no-underline hover:opacity-90"
                >
                  <Download class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Descargar .exe</span>
                </a>
                <a
                  href="/api/mini/package.zip"
                  download="Mini-Corvy.zip"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface text-foreground text-xs font-medium no-underline hover:border-border-strong"
                >
                  <Download class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>ZIP</span>
                </a>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface text-foreground text-xs font-medium cursor-pointer hover:border-border-strong disabled:opacity-50"
                  :disabled="busyInvite"
                  @click="createInvite"
                >
                  <Link2 class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{{ busyInvite ? 'Generando…' : 'Enlace temporal (30m)' }}</span>
                </button>
              </div>
            </div>

            <div v-if="invite" class="p-2.5 rounded-lg border border-border bg-surface flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span>Válido hasta {{ fmtTime(invite.expiresAt) }}</span>
                <button
                  type="button"
                  class="text-2xs text-primary bg-transparent border-0 p-0 cursor-pointer hover:underline"
                  @click="copyText(invite.exeUrls?.[0] || invite.urls[0], 'Enlace .exe copiado')"
                >Copiar enlace .exe</button>
              </div>
              <div class="text-2xs font-mono text-foreground [overflow-wrap:anywhere] select-all bg-surface-2 px-2 py-1.5 rounded border border-border">
                {{ invite.exeUrls?.[0] || invite.urls[0] }}
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-2xs text-muted-foreground">O pega en PowerShell del otro PC:</span>
                <button
                  type="button"
                  class="text-2xs text-primary bg-transparent border-0 p-0 cursor-pointer hover:underline shrink-0"
                  @click="copyText(psOneLiner(invite.exeUrls?.[0] || invite.urls[0]), 'Comando copiado')"
                >Copiar comando</button>
              </div>
            </div>
          </section>

          <!-- 2. Equipos conectados -->
          <section class="flex flex-col gap-2.5">
            <div class="text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">
              Equipos Mini-Corvy ({{ nodes.length }})
            </div>

            <div v-if="!nodes.length" class="p-4 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
              Aún no hay ningún Mini-Corvy conectado. Descarga el ZIP o usa el enlace temporal en el otro PC y ejecuta <span class="font-mono">Iniciar-MiniCorvy.bat</span>.
            </div>

            <div
              v-for="n in nodes"
              :key="n.id"
              class="p-3 rounded-xl border border-border bg-surface-2 flex flex-col gap-3"
            >
              <!-- Info nodo -->
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="n.online ? 'bg-primary' : 'bg-border-strong'" aria-hidden="true" />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-sm font-semibold truncate">{{ n.name }}</span>
                    <span class="px-1.5 py-0.5 rounded bg-soft text-primary text-2xs font-medium shrink-0">{{ n.profile }}</span>
                  </div>
                  <div class="text-2xs text-muted-foreground truncate">
                    {{ n.online ? 'En línea' : 'Desconectado' }} · {{ n.user || 'usuario' }}{{ n.tailscaleIp ? ` · ${n.tailscaleIp}` : '' }}
                  </div>
                </div>
                <button
                  type="button"
                  class="w-7 h-7 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-bad cursor-pointer shrink-0"
                  aria-label="Quitar equipo"
                  title="Quitar equipo"
                  @click="removeNode(n)"
                >
                  <Trash2 class="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              <!-- Control remoto -->
              <div class="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-md border border-border bg-surface text-xs text-foreground cursor-pointer hover:border-border-strong"
                  @click="sendExec(n, 'remote_tunnel', {}, 'Puente remoto solicitado')"
                >Puente remoto</button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-md border border-border bg-surface text-xs text-foreground cursor-pointer hover:border-border-strong"
                  @click="sendExec(n, 'status', {}, 'Estado solicitado')"
                >Estado</button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-md border border-primary/40 bg-soft text-xs text-primary font-medium cursor-pointer hover:border-primary disabled:opacity-50 disabled:cursor-default"
                  :disabled="!n.online || !!installs[n.id]"
                  title="Instala Corvy completo en ese PC (Git, Node y Corvy) y lo vincula a este: después le pides cosas desde aquí"
                  @click="installCorvy(n)"
                >Instalar Corvy completo</button>
              </div>
              <div v-if="installs[n.id]" class="text-2xs" :class="installs[n.id].stage === 'error' ? 'text-bad' : 'text-muted-foreground'">
                {{ installLabel(installs[n.id]) }}
              </div>

              <!-- Enviar archivos o carpeta/proyecto -->
              <div class="p-2.5 rounded-lg border border-border bg-surface flex flex-col gap-2">
                <div class="text-2xs font-semibold text-foreground">Enviar archivo o carpeta al otro PC</div>
                <div class="flex flex-wrap items-center gap-2">
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-surface-2 text-xs cursor-pointer hover:border-border-strong">
                    <FileUp class="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span>Archivo(s)</span>
                    <input
                      type="file"
                      multiple
                      class="hidden"
                      :disabled="uploadingId === n.id"
                      @change="onPickFiles(n, $event)"
                    />
                  </label>
                  <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-surface-2 text-xs cursor-pointer hover:border-border-strong">
                    <FolderUp class="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span>Carpeta / Proyecto</span>
                    <input
                      type="file"
                      webkitdirectory
                      directory
                      multiple
                      class="hidden"
                      :disabled="uploadingId === n.id"
                      @change="onPickFolder(n, $event)"
                    />
                  </label>
                  <label class="inline-flex items-center gap-1.5 text-2xs text-muted-foreground cursor-pointer select-none">
                    <input v-model="getDraft(n.id).openOnReceive" type="checkbox" class="accent-primary" />
                    <span>Abrir al recibir</span>
                  </label>
                  <label class="inline-flex items-center gap-1.5 text-2xs text-muted-foreground cursor-pointer select-none">
                    <input v-model="getDraft(n.id).extractZip" type="checkbox" class="accent-primary" />
                    <span>Descomprimir ZIP</span>
                  </label>
                </div>
                <div v-if="uploadingId === n.id" class="text-2xs text-primary">{{ uploadStatus }}</div>
              </div>

              <!-- Abrir enlace -->
              <form class="flex flex-wrap gap-1.5" @submit.prevent="sendUrl(n)">
                <input
                  v-model="getDraft(n.id).url"
                  type="url"
                  placeholder="https://... (abrir enlace en pantalla)"
                  class="flex-1 min-w-[160px] bg-field border border-input rounded-md px-2.5 py-1.5 text-xs text-foreground"
                />
                <label class="inline-flex items-center gap-1 text-2xs text-muted-foreground px-1 cursor-pointer select-none">
                  <input v-model="getDraft(n.id).kiosk" type="checkbox" class="accent-primary" />
                  <span>Kiosco</span>
                </label>
                <button
                  type="submit"
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium cursor-pointer"
                >
                  <ExternalLink class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Abrir</span>
                </button>
              </form>

              <!-- Mostrar aviso en pantalla -->
              <form class="flex flex-wrap gap-1.5" @submit.prevent="sendNotice(n)">
                <input
                  v-model="getDraft(n.id).notice"
                  type="text"
                  maxlength="400"
                  placeholder="Mensaje o aviso en pantalla…"
                  class="flex-1 min-w-[160px] bg-field border border-input rounded-md px-2.5 py-1.5 text-xs text-foreground"
                />
                <button
                  type="submit"
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border bg-surface text-foreground text-xs font-medium cursor-pointer hover:border-border-strong"
                >
                  <MessageSquare class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Avisar</span>
                </button>
              </form>

              <!-- Comando PowerShell -->
              <form class="flex flex-wrap gap-1.5" @submit.prevent="sendShell(n)">
                <input
                  v-model="getDraft(n.id).cmd"
                  type="text"
                  placeholder="Comando PowerShell remoto…"
                  class="flex-1 min-w-[160px] bg-field border border-input rounded-md px-2.5 py-1.5 text-xs font-mono text-foreground"
                />
                <button
                  type="submit"
                  class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border bg-surface text-foreground text-xs font-medium cursor-pointer hover:border-border-strong"
                >
                  <Terminal class="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ejecutar</span>
                </button>
              </form>

              <!-- Últimos resultados -->
              <div v-if="n.results && n.results.length" class="flex flex-col gap-1 border-t border-border pt-2">
                <div
                  v-for="(r, idx) in n.results.slice(0, 3)"
                  :key="r.cmdId || idx"
                  class="text-2xs flex items-start gap-1.5 min-w-0"
                >
                  <span :class="r.ok ? 'text-primary' : 'text-bad'" class="font-semibold shrink-0">{{ r.ok ? 'OK' : 'ERR' }}</span>
                  <span class="text-foreground [overflow-wrap:anywhere] min-w-0">{{ r.message || r.stdout || r.stderr }}</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { reactive, ref, watch } from 'vue';
import {
  Download,
  ExternalLink,
  FileUp,
  FolderUp,
  HardDrive,
  Link2,
  MessageSquare,
  RefreshCw,
  Terminal,
  Trash2,
  X,
} from 'lucide-vue-next';
import { api, toast } from '@/store';

const props = defineProps({ open: { type: Boolean, default: false } });
defineEmits(['close']);

const nodes = ref([]);
const installs = ref({});
const loading = ref(false);
const busyInvite = ref(false);
const invite = ref(null);
const uploadingId = ref('');
const uploadStatus = ref('');
const drafts = reactive({});
let pollTimer = null;

function getDraft(id) {
  if (!drafts[id]) {
    drafts[id] = { url: '', kiosk: false, notice: '', cmd: '', openOnReceive: false, extractZip: true };
  }
  return drafts[id];
}

async function loadNodes() {
  loading.value = true;
  try {
    const r = await api('/api/mini');
    nodes.value = r.nodes || [];
    installs.value = r.installs || {};
  } catch (e) {
    toast(e.message);
  } finally {
    loading.value = false;
  }
}

watch(() => props.open, (isOpen) => {
  if (isOpen) {
    loadNodes();
    pollTimer = setInterval(loadNodes, 4000);
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
});

async function createInvite() {
  busyInvite.value = true;
  try {
    invite.value = await api('/api/mini/invite', 'POST', { ttlMinutes: 30 });
    toast('Enlace temporal generado');
  } catch (e) {
    toast(e.message);
  } finally {
    busyInvite.value = false;
  }
}

function psOneLiner(url) {
  if (url.includes('format=exe')) {
    return `irm "${url}" -OutFile Mini-Corvy.exe; Start-Process .\\Mini-Corvy.exe`;
  }
  return `irm "${url}" -OutFile Mini-Corvy.zip; Expand-Archive Mini-Corvy.zip -DestinationPath Mini-Corvy -Force; Start-Process .\\Mini-Corvy\\Iniciar-MiniCorvy.bat`;
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
}

async function copyText(txt, okMsg) {
  try {
    await navigator.clipboard.writeText(txt);
    toast(okMsg);
  } catch {
    toast('No pude copiarlo');
  }
}

function installLabel(st) {
  if (st.stage === 'error') return `No se pudo instalar: ${st.error || 'revisa corvy-instalacion.log en ese PC'}`;
  if (st.stage === 'instalando') return 'Instalando Corvy en ese PC… tarda unos minutos; te aviso cuando quede listo.';
  return 'Instalación enviada; esperando que ese PC empiece…';
}

async function installCorvy(node) {
  try {
    const r = await api('/api/mini', 'POST', { action: 'install_corvy', nodeId: node.id });
    if (r.nodes) nodes.value = r.nodes;
    if (r.installs) installs.value = r.installs;
    toast(r.message || 'Instalación enviada');
  } catch (e) {
    toast(e.message);
  }
}

async function sendExec(node, type, payload, okMsg) {
  try {
    const r = await api('/api/mini', 'POST', { action: 'exec', nodeId: node.id, type, payload });
    if (r.nodes) nodes.value = r.nodes;
    toast(okMsg);
  } catch (e) {
    toast(e.message);
  }
}

async function sendUrl(node) {
  const d = getDraft(node.id);
  const url = d.url.trim();
  if (!url) return;
  await sendExec(node, 'open_url', { url, kiosk: d.kiosk }, 'Enlace enviado');
  d.url = '';
}

async function sendNotice(node) {
  const d = getDraft(node.id);
  const message = d.notice.trim();
  if (!message) return;
  await sendExec(node, 'notify', { title: 'Corvy', message, durationSec: 12 }, 'Aviso enviado a la pantalla');
  d.notice = '';
}

async function sendShell(node) {
  const d = getDraft(node.id);
  const command = d.cmd.trim();
  if (!command) return;
  await sendExec(node, 'shell', { command }, 'Comando enviado');
  d.cmd = '';
}

async function removeNode(node) {
  try {
    const r = await api('/api/mini', 'POST', { action: 'remove', nodeId: node.id });
    nodes.value = r.nodes || [];
    toast(`Quitado: ${node.name}`);
  } catch (e) {
    toast(e.message);
  }
}

async function onPickFiles(node, ev) {
  const files = Array.from(ev.target.files || []);
  ev.target.value = '';
  if (!files.length) return;
  const d = getDraft(node.id);
  uploadingId.value = node.id;
  try {
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      uploadStatus.value = `Subiendo ${f.name} (${i + 1}/${files.length})…`;
      const isZip = /\.zip$/i.test(f.name) && d.extractZip;
      const qs = new URLSearchParams({
        nodeId: node.id,
        name: f.name,
        extract: isZip ? '1' : '0',
        open: d.openOnReceive ? '1' : '0',
      });
      await api(`/api/mini/push-file?${qs.toString()}`, 'POST', f);
    }
    toast(`${files.length} archivo(s) enviado(s) a ${node.name}`);
    await loadNodes();
  } catch (e) {
    toast(e.message);
  } finally {
    uploadingId.value = '';
    uploadStatus.value = '';
  }
}

async function onPickFolder(node, ev) {
  const files = Array.from(ev.target.files || []).filter((f) => !/(\/|\\)(node_modules|\.git)(\/|\\)/i.test(f.webkitRelativePath || ''));
  ev.target.value = '';
  if (!files.length) return;
  const d = getDraft(node.id);
  const firstRel = files[0].webkitRelativePath || files[0].name;
  const folderName = (firstRel.split('/')[0] || 'proyecto').trim() || 'proyecto';
  uploadingId.value = node.id;
  try {
    uploadStatus.value = `Preparando carpeta "${folderName}" (${files.length} archivos)…`;
    const started = await api('/api/mini/push-batch/start', 'POST', { nodeId: node.id, folderName });
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      const rel = f.webkitRelativePath || f.name;
      const cleanRel = rel.includes('/') ? rel.slice(rel.indexOf('/') + 1) : rel;
      uploadStatus.value = `Subiendo ${i + 1}/${files.length}: ${cleanRel}`;
      const qs = new URLSearchParams({ batchId: started.batchId, relPath: cleanRel });
      await api(`/api/mini/push-batch/file?${qs.toString()}`, 'POST', f);
    }
    uploadStatus.value = 'Empaquetando y enviando…';
    await api('/api/mini/push-batch/commit', 'POST', { batchId: started.batchId, open: d.openOnReceive });
    toast(`Carpeta "${folderName}" enviada a ${node.name}`);
    await loadNodes();
  } catch (e) {
    toast(e.message);
  } finally {
    uploadingId.value = '';
    uploadStatus.value = '';
  }
}
</script>
