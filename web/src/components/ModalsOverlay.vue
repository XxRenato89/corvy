<template>
  <div>
    <!-- MODAL REUTILIZABLE -->
    <div v-if="store.modal" class="fixed inset-0 bg-black/65 backdrop-blur-xs z-50 flex items-end md:items-center justify-center md:p-4 motion-safe:animate-in motion-safe:fade-in duration-150" @click.self="store.modal = null">
      <div
        role="dialog"
        aria-modal="true"
        class="w-full min-w-0 md:max-w-xl max-h-[88dvh] overflow-y-auto overflow-x-hidden overscroll-contain bg-surface border-t md:border border-hairline rounded-t-[28px] md:rounded-3xl px-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] pt-1 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5 shadow-2xl motion-safe:transition-transform duration-200 [overflow-wrap:anywhere]"
        :style="dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : null"
      >
        <div
          class="md:hidden flex justify-center touch-none cursor-grab"
          @touchstart.passive="onDragStart"
          @touchmove.passive="onDragMove"
          @touchend="onDragEnd"
        >
          <button class="w-14 h-11 rounded-lg flex items-center justify-center" aria-label="Cerrar" @click="store.modal = null"><span class="w-10 h-1.25 rounded-full bg-border-strong"></span></button>
        </div>

        <template v-if="store.modal.kind === 'inbox'">
          <div class="flex items-center justify-between gap-2 mb-3.5">
            <div>
              <h2 class="font-display text-h3 font-semibold leading-tight">Avisos</h2>
              <div class="text-xs muted">{{ unreadCount ? `${unreadCount} sin leer` : 'Todo leído' }}</div>
            </div>
            <div class="flex items-center gap-1">
              <Button variant="ghost" size="sm" class="text-primary" :disabled="!inboxItems.length" @click="clearInbox">Vaciar</Button>
              <Button variant="ghost" size="icon" class="hidden md:flex" aria-label="Cerrar" @click="store.modal = null">
                <X class="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div class="p-3.5 rounded-[20px] bg-muted border border-hairline mb-4">
            <div class="flex items-center gap-3">
              <span class="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-secondary text-primary" aria-hidden="true">
                <Smartphone class="w-4.5 h-4.5" />
              </span>
              <div class="min-w-0 flex-1">
                <div class="text-sm font-semibold">Alertas push</div>
                <div class="text-xs muted truncate">{{ pushStatusText }}</div>
              </div>
              <Button v-if="!store.pushActive && store.pushSupported" size="sm" @click="enableBrowserPush()">Activar</Button>
              <Button v-else variant="chip" size="sm" @click="testPush">Probar</Button>
            </div>
            <details class="mt-3 pt-3 border-t border-hairline group">
              <summary class="text-xs font-semibold muted cursor-pointer list-none flex items-center justify-between">
                Push con la app cerrada (ntfy · FCM)
                <ChevronRight class="w-3.5 h-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
              </summary>
              <div class="flex gap-1.5 mt-2.5">
                <Input v-model="ntfyDraft" class="py-2 px-3 text-ui" placeholder="https://ntfy.sh/mi-corvy" aria-label="URL de ntfy" />
                <Button variant="secondary" size="sm" @click="saveNtfy">Guardar</Button>
              </div>
              <div class="muted text-2xs mt-2 font-mono tabular-nums">
                FCM nativo APK: {{ store.modal.data.fcm?.configured ? `listo · ${store.modal.data.fcm.devices} disp.` : `falta data/firebase-service-account.json (${store.modal.data.fcm?.devices || 0} disp.)` }}
              </div>
            </details>
          </div>

          <!-- Filtros rápidos del buzón -->
          <div v-if="inboxItems.length" class="flex flex-wrap items-center gap-1.5 mb-3">
            <button
              v-for="f in INBOX_FILTERS"
              :key="f.id"
              type="button"
              class="min-h-7 px-2.5 rounded-lg border text-xs cursor-pointer transition-colors"
              :class="inboxFilter === f.id ? 'border-primary bg-soft text-primary font-semibold' : 'border-border bg-surface text-muted-foreground hover:text-foreground'"
              @click="inboxFilter = f.id"
            >{{ f.label }}</button>
          </div>

          <div v-for="g in inboxGroups" :key="g.label" class="flex flex-col gap-2 mb-4">
            <h3 class="px-1 text-2xs font-semibold tracking-[0.08em] uppercase muted">{{ g.label }}</h3>
            <div v-for="n in g.items" :key="n.id" class="relative rounded-xl overflow-hidden">
              <div class="absolute inset-0 flex items-center justify-end pr-5 bg-alert text-alert-foreground text-ui font-bold" aria-hidden="true">Borrar</div>
              <article
                class="relative flex gap-3 items-start p-3.5 rounded-xl border bg-surface"
                :class="n.read ? 'border-hairline' : 'border-primary/40'"
                :style="swipe.id === n.id && swipe.dx ? { transform: `translateX(${swipe.dx}px)`, transition: 'none' } : { transition: 'transform .2s ease' }"
                @touchstart.passive="onSwipeStart($event, n)"
                @touchmove.passive="onSwipeMove"
                @touchend="onSwipeEnd(n)"
              >
                <span class="w-9.5 h-9.5 shrink-0 rounded-xl flex items-center justify-center font-mono tabular-nums text-2xs font-bold" :class="kindStyle(n).cls" aria-hidden="true">{{ kindStyle(n).glyph }}</span>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-sm font-bold truncate">{{ n.title }}</span>
                    <span class="shrink-0 flex items-center gap-1.5 text-xs muted">
                      {{ fmtTime(n.t) }}
                      <span v-if="!n.read" class="w-2 h-2 rounded-full bg-primary" aria-label="Sin leer"></span>
                    </span>
                  </div>
                  <div class="text-2xs muted">{{ NOTE_KIND[n.kind] || n.kind }}</div>
                  <template v-if="filePathOf(n)">
                    <div class="flex flex-wrap items-center gap-1.5 mt-2">
                      <Button
                        v-if="isPreviewableFile(filePathOf(n))"
                        size="sm"
                        @click="openFileViewer(filePathOf(n))"
                      >Ver {{ baseName(filePathOf(n)) }}</Button>
                      <Button
                        as="a"
                        :variant="isPreviewableFile(filePathOf(n)) ? 'chip' : 'default'"
                        size="sm"
                        class="no-underline"
                        :href="downloadHref(filePathOf(n))"
                        :download="baseName(filePathOf(n))"
                      >Descargar</Button>
                    </div>
                  </template>
                  <p v-else-if="n.body" class="text-ui leading-relaxed opacity-90 mt-1.5 whitespace-pre-wrap break-words line-clamp-8">{{ n.body }}</p>
                  <div class="flex flex-wrap items-center gap-1.5 mt-2.5">
                    <button
                      v-for="(act, label) in (n.actions || {})"
                      :key="label"
                      type="button"
                      class="min-h-8 px-3 rounded-lg border border-primary/50 bg-soft text-primary text-xs font-semibold cursor-pointer hover:bg-primary hover:text-primary-foreground transition-colors"
                      @click="runNoticeAction(n, label, act)"
                    >{{ label }}</button>
                    <Button v-if="noticeAction(n)" size="sm" @click="noticeAction(n).run()">{{ noticeAction(n).label }}</Button>
                    <Button variant="ghost" size="sm" class="ml-auto text-xs muted" :aria-label="`Borrar aviso: ${n.title}`" @click="deleteNotice(n)">Borrar</Button>
                  </div>
                </div>
              </article>
            </div>
          </div>
          <div v-if="!inboxItems.length" class="py-10 text-center">
            <div class="font-display text-lg font-semibold">Sin avisos</div>
            <div class="text-xs muted mt-1">Aquí llegan rutinas, alertas de la GPU, correos y archivos.</div>
          </div>
        </template>

        <template v-else-if="store.modal.kind === 'screenshot'">
          <div class="flex items-center justify-between gap-2 mb-3">
            <div><div class="text-xs muted">Captura Windows</div><div class="font-display font-bold text-base">{{ store.modal.data.filename }}</div></div>
            <Button variant="chip" size="sm" @click="store.modal = null">Cerrar</Button>
          </div>
          <img :src="store.modal.data.image" alt="Captura PC" class="w-full rounded-2xl border border-hairline">
          <div class="flex items-center justify-between gap-2 mt-3 flex-wrap">
            <span class="muted text-2xs font-mono tabular-nums truncate">{{ store.modal.data.path }}</span>
            <Button @click="openCorvyFolder">Abrir carpeta</Button>
          </div>
        </template>

        <template v-else-if="store.modal.kind === 'clipboard'">
          <div class="flex items-center justify-between gap-2 mb-2.5">
            <div><div class="text-xs muted">Sync PC</div><div class="font-display font-bold text-base">Portapapeles de Windows</div></div>
            <Button variant="chip" size="sm" @click="store.modal = null">Cerrar</Button>
          </div>
          <Textarea v-model="store.modal.data.text" rows="7" />
          <div class="flex gap-2 justify-end mt-3">
            <Button variant="secondary" @click="copyClip">Copiar texto</Button>
            <Button @click="pushClip">Enviar al PC (Ctrl+C)</Button>
          </div>
        </template>

        <template v-else-if="store.modal.kind === 'mobile'">
          <div class="flex items-center justify-between gap-2 mb-3">
            <div><div class="text-xs muted">Acceso Remoto Seguro</div><div class="font-display font-bold text-base">corvyOS Móvil</div></div>
            <Button variant="chip" size="sm" @click="store.modal = null">Cerrar</Button>
          </div>
          <TailscaleSetup @ready="refreshMobileData" />
          <template v-if="primaryMobileUrl">
            <!-- El QR se dibuja en este PC: lleva el token del panel y no debe pasar por servicios externos. -->
            <div class="grid grid-cols-2 gap-3 mb-3.5">
              <figure class="m-0 text-center">
                <div class="bg-white p-2 rounded-2xl"><img v-if="qrApp" :src="qrApp" alt="QR para vincular la app corvyOS" class="w-full block"></div>
                <figcaption class="text-2xs muted mt-1">Con la app instalada: escanéalo con la cámara</figcaption>
              </figure>
              <figure class="m-0 text-center">
                <div class="bg-white p-2 rounded-2xl"><img v-if="qrWeb" :src="qrWeb" alt="QR para abrir corvyOS en el navegador" class="w-full block"></div>
                <figcaption class="text-2xs muted mt-1">Sin la app: abre el panel en el navegador</figcaption>
              </figure>
            </div>
            <div v-if="tsMagic" class="mb-2.5"><div class="text-xs muted mb-1">Tailscale Privado</div><div class="font-mono tabular-nums text-2xs break-all bg-muted p-2.5 rounded-xl">{{ tsMagic }}</div></div>
            <div v-if="cfMagic"><div class="text-xs muted mb-1">Túnel HTTPS</div><div class="font-mono tabular-nums text-2xs break-all bg-muted p-2.5 rounded-xl">{{ cfMagic }}</div></div>
            <div class="flex gap-2 justify-end mt-3">
              <Button v-if="hasNativeBridge" variant="secondary" @click="openNativeSettings">Ajustes APK</Button>
              <Button @click="copyMobileUrl">Copiar Link</Button>
            </div>
          </template>
          <div v-else class="muted text-xs">Sin conexión remota disponible.</div>
        </template>
      </div>
    </div>

    <!-- PALETA DE COMANDOS (Ctrl+K) -->
    <div v-if="store.cmdkOpen" class="fixed inset-0 bg-black/65 backdrop-blur-md z-50 flex items-start justify-center pt-[10vh] px-4" @click.self="store.cmdkOpen = false">
      <div class="w-full max-w-lg bg-surface border border-hairline rounded-2xl overflow-hidden shadow-2xl">
        <input ref="cmdkInp" v-model="cmdkQuery" placeholder="Busca una acción, modelo o pantalla…" class="w-full px-4 py-3.5 bg-transparent border-b border-hairline outline-none text-sm" @keydown="onCmdkKey">
        <div class="max-h-[55vh] overflow-y-auto p-1.5">
          <button
            v-for="([lbl, grp, fn], i) in cmdkItems"
            :key="lbl"
            class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs sm:text-sm"
            :class="i === cmdkSel ? 'bg-secondary text-secondary-foreground' : 'hover:bg-muted'"
            @click="runCmdk(fn)"
          >
            <span>{{ lbl }}</span><small class="font-mono tabular-nums text-3xs opacity-65">{{ grp }}</small>
          </button>
          <div v-if="!cmdkItems.length" class="muted p-3.5 text-xs">Nada coincide. Enter lo envía a Chat con Corvy.</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { ChevronRight, Smartphone, X } from 'lucide-vue-next';
import { api, copyToClipboard, enableBrowserPush, openClipboardModal, openInboxModal, openMobileModal, store, takeScreenshot, toast, LOCALE } from '@/store';
import Button from '@/components/ui/Button.vue';
import Input from '@/components/ui/Input.vue';
import Textarea from '@/components/ui/Textarea.vue';
import QRCode from 'qrcode';
import TailscaleSetup from '@/components/TailscaleSetup.vue';
import { isPreviewableFile, openFileViewer } from '@/lib/fileViewer';

const NOTE_KIND = {
  routine: 'Rutina',
  alert: 'Alerta',
  mail: 'Correo',
  idea: 'Idea',
  file: 'Archivo',
  system: 'Sistema',
  morning: 'Resumen matinal',
  weekly: 'Resumen semanal',
  reminder: 'Recordatorio',
  inacap: 'Estudios'
};
const ntfyDraft = ref('');
const cmdkQuery = ref('');
const cmdkSel = ref(0);
const cmdkInp = ref(null);
const hasNativeBridge = typeof window !== 'undefined' && !!window.ReactNativeWebView;

watch(() => store.modal, (m) => { if (m?.kind === 'inbox') ntfyDraft.value = m.data?.ntfyUrl || ''; });
watch(() => store.cmdkOpen, (open) => { if (open) { cmdkQuery.value = ''; cmdkSel.value = 0; nextTick(() => cmdkInp.value?.focus()); } });

const pushStatusText = computed(() => {
  if (!store.pushSupported) return 'Este navegador no soporta Web Notifications';
  if (store.pushActive) return 'Activas en este navegador';
  return Notification.permission === 'denied' ? 'Bloqueadas en el navegador' : 'Desactivadas';
});

const fmtDate = (t) => new Date(t).toLocaleString(LOCALE, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const INBOX_FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'unread', label: 'Sin leer' },
  { id: 'alert', label: 'Alertas' },
  { id: 'morning', label: 'Resumen' },
  { id: 'wa', label: 'WhatsApp' }
];
const inboxFilter = ref('all');
const inboxItems = computed(() => (store.modal?.kind === 'inbox' ? store.modal.data?.items || [] : []));
const filteredInboxItems = computed(() => {
  const list = inboxItems.value;
  if (inboxFilter.value === 'unread') return list.filter((n) => !n.read);
  if (inboxFilter.value === 'alert') return list.filter((n) => n.kind === 'alert' || n.kind === 'reminder');
  if (inboxFilter.value === 'morning') return list.filter((n) => n.kind === 'morning' || n.kind === 'weekly');
  if (inboxFilter.value === 'wa') return list.filter((n) => /whatsapp/i.test(`${n.title} ${n.body}`));
  return list;
});
const unreadCount = computed(() => {
  if (typeof store.status?.unread === 'number') return store.status.unread;
  return inboxItems.value.filter((n) => !n.read).length;
});

async function runNoticeAction(n, label, act) {
  try {
    if (act?.type === 'wa.resolve' && act.chat) await api('/api/wa-auto', 'POST', { action: 'resolve_chat', chat: act.chat });
    else if (act?.type === 'wa.pause' && act.chat) await api('/api/wa-auto', 'POST', { action: 'pause_chat', chat: act.chat, minutes: act.min || 15 });
    else if (act?.type === 'wa.force_reply' && act.chat) await api('/api/wa-auto', 'POST', { action: 'force_reply', chat: act.chat });
    else if (act?.type === 'mission.approve' && act.missionId) await api('/api/missions', 'POST', { action: 'approve', id: act.missionId });
    else if (act?.type === 'mission.resume' && act.missionId) await api('/api/missions', 'POST', { action: 'resume', id: act.missionId });
    else if (act?.type === 'mission.skip' && act.missionId) await api('/api/missions', 'POST', { action: 'skip', id: act.missionId });
    else if (act?.type === 'mission.cancel' && act.missionId) await api('/api/missions', 'POST', { action: 'cancel', id: act.missionId });
    else if (act?.type === 'task.done' && act.id) await api('/api/tasks', 'POST', { action: 'done', id: act.id });
    else if (act?.type === 'task.snooze' && act.id) await api('/api/tasks', 'POST', { action: 'snooze', id: act.id, min: act.min || 60 });
    else {
      await api('/api/chat/send', 'POST', { chatId: 'c-avisos', value: label });
    }
    toast(`Listo: ${label}`);
    await openInboxModal();
  } catch (e) {
    toast(e.message);
  }
}

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const inboxGroups = computed(() => {
  const now = new Date();
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groups = [];
  for (const n of filteredInboxItems.value) {
    const d = new Date(n.t);
    const k = dayKey(d);
    const label = k === today ? 'Hoy' : k === yesterday ? 'Ayer' : d.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'short' });
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return groups;
});
const fmtTime = (t) => {
  const d = new Date(t);
  return dayKey(d) === dayKey(new Date()) ? d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : fmtDate(t);
};
const KIND_STYLE = {
  routine: { glyph: 'R', cls: 'bg-secondary text-primary' },
  alert: { glyph: '!', cls: 'bg-amber-400/15 text-amber-300' },
  mail: { glyph: '@', cls: 'bg-violet-400/20 text-violet-300' },
  idea: { glyph: '+', cls: 'bg-cyan-400/15 text-cyan-300' },
  system: { glyph: 'i', cls: 'bg-muted text-foreground' }
};
const filePathOf = (n) => (n.kind === 'file' ? (String(n.body || '').match(/\[ARCHIVO:\s*(.+?)\]/) || [])[1] || '' : '');
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const downloadHref = (p) => `/api/download?path=${encodeURIComponent(p)}${store.dlToken ? `&dl=${encodeURIComponent(store.dlToken)}` : ''}`;
function kindStyle(n) {
  if (n.kind === 'file') {
    const ext = (baseName(filePathOf(n)).split('.').pop() || 'ARC').slice(0, 3).toUpperCase();
    return { glyph: ext, cls: 'bg-primary text-primary-foreground' };
  }
  return KIND_STYLE[n.kind] || KIND_STYLE.system;
}

function toChat(n, { lead = 'Sobre este aviso de Corvy:', send = false } = {}) {
  store.modal = null;
  store.tab = 'chat';
  const body = filePathOf(n) ? `Archivo: ${filePathOf(n)}` : n.body;
  store.chatPrefill = { newThread: true, title: n.title, send, text: `${lead}\n«${n.title}»\n${body || ''}`.trim() + (send ? '' : '\n\n') };
}
function goHub(sub) { store.modal = null; store.hubSub = sub; store.tab = 'hub'; }
const GPU_RE = /gpu|°\s*c|temperatura/i;
function noticeAction(n) {
  if (filePathOf(n)) return null;
  if (n.kind === 'alert' && /^Cuota baja/i.test(n.title)) return { label: 'Ver uso de IA', run: () => { store.modal = null; store.tab = 'cuota'; } };
  if (n.kind === 'alert' && GPU_RE.test(`${n.title} ${n.body}`)) return { label: 'Ver procesos', run: () => goHub('cloud') };
  if (n.kind === 'mail') return { label: 'Resumir', run: () => toChat(n, { lead: 'Resume este correo en 3 líneas y dime si requiere que haga algo:', send: true }) };
  if (n.kind === 'system') return null;
  return { label: 'Seguir en el chat', run: () => toChat(n) };
}
async function deleteNotice(n) {
  const items = store.modal?.data?.items;
  const i = items ? items.indexOf(n) : -1;
  if (i >= 0) items.splice(i, 1);
  try { await api('/api/notifications', 'POST', { action: 'delete', ids: [n.id] }); }
  catch (e) { if (i >= 0) items.splice(i, 0, n); toast(e.message); }
}

const swipe = reactive({ id: null, x0: 0, y0: 0, dx: 0, horiz: null });
function onSwipeStart(e, n) { Object.assign(swipe, { id: n.id, x0: e.touches[0].clientX, y0: e.touches[0].clientY, dx: 0, horiz: null }); }
function onSwipeMove(e) {
  if (!swipe.id) return;
  const dx = e.touches[0].clientX - swipe.x0;
  const dy = e.touches[0].clientY - swipe.y0;
  if (swipe.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) swipe.horiz = Math.abs(dx) > Math.abs(dy);
  if (swipe.horiz) swipe.dx = Math.min(0, dx);
}
function onSwipeEnd(n) {
  const del = swipe.horiz && swipe.dx < -110;
  Object.assign(swipe, { id: null, dx: 0, horiz: null });
  if (del) deleteNotice(n);
}

const dragY = ref(0);
let dragStart = null;
function onDragStart(e) { dragStart = e.touches[0].clientY; }
function onDragMove(e) { if (dragStart != null) dragY.value = Math.max(0, e.touches[0].clientY - dragStart); }
function onDragEnd() {
  if (dragY.value > 110) store.modal = null;
  dragY.value = 0;
  dragStart = null;
}
async function testPush() { await api('/api/notifications', 'POST', { action: 'test' }); toast('Alerta de prueba enviada'); }
async function saveNtfy() { const r = await api('/api/notifications', 'POST', { action: 'save_push', ntfyUrl: ntfyDraft.value.trim() }); toast(r.message || 'Guardado'); }
async function clearInbox() { await api('/api/notifications', 'POST', { action: 'clear' }); if (store.status) store.status.unread = 0; store.modal = null; toast('Buzón vacío'); }
async function openCorvyFolder() { const r = await api('/api/action', 'POST', { type: 'open_folder', value: 'corvy' }); toast(r.message); }
async function copyClip() { toast(await copyToClipboard(store.modal.data.text) ? 'Copiado aquí' : 'No pude copiar: mantén presionado el texto'); }
async function pushClip() { const r = await api('/api/clipboard', 'POST', { text: store.modal.data.text }); toast(r.message); store.modal = null; }

const tsMagic = computed(() => { const d = store.modal?.data; return d?.tailscaleUrl && d?.token ? `${d.tailscaleUrl}/?token=${d.token}` : ''; });
const cfMagic = computed(() => { const d = store.modal?.data; return d?.tunnelUrl && d?.token ? `${d.tunnelUrl}/?token=${d.token}` : ''; });
const primaryMobileUrl = computed(() => tsMagic.value || cfMagic.value);
// Enlace de vinculación para la app (esquema corvyos://): guarda URL, respaldo y token sin escribirlos a mano.
const pairUrl = computed(() => {
  const d = store.modal?.data;
  const url = d?.tailscaleUrl || d?.tunnelUrl;
  if (!url || !d?.token) return '';
  const q = new URLSearchParams({ url, token: d.token });
  if (d.tailscaleUrl && d.tunnelUrl) q.set('fallback', d.tunnelUrl);
  return `corvyos://pair?${q}`;
});
const qrApp = ref('');
const qrWeb = ref('');
watch([pairUrl, primaryMobileUrl], async ([a, w]) => {
  qrApp.value = a ? await QRCode.toDataURL(a, { margin: 1, width: 220 }) : '';
  qrWeb.value = w ? await QRCode.toDataURL(w, { margin: 1, width: 220 }) : '';
}, { immediate: true });
// Cuando Tailscale queda activo durante el asistente, se recarga la dirección para que aparezcan los QR.
async function refreshMobileData() {
  if (store.modal?.kind !== 'mobile' || store.modal.data?.tailscaleUrl) return;
  const t = await api('/api/tunnel').catch(() => null);
  if (t && store.modal?.kind === 'mobile') store.modal.data = t;
}
async function copyMobileUrl() { toast(await copyToClipboard(primaryMobileUrl.value) ? 'Link copiado' : 'No pude copiar'); }
function openNativeSettings() { window.ReactNativeWebView?.postMessage('open_settings'); store.modal = null; }

const cmdkCatalog = computed(() => {
  const base = [
    ['Ir a Inicio', 'Pantalla', () => { store.tab = 'inicio'; }],
    ['Agenda y Calendario', 'Pantalla', () => { store.tab = 'agenda'; }],
    ['Control y Dispositivos', 'Pantalla', () => { store.tab = 'control'; }],
    ['Ir a Chat', 'Pantalla', () => { store.tab = 'chat'; }],
    ['Ver uso de IA', 'Pantalla', () => { store.tab = 'cuota'; }],
    ['Abrir consola', 'Pantalla', () => { store.tab = 'consola'; }],
    ['Abrir Hub', 'Pantalla', () => { store.tab = 'hub'; }],
    ['Ver avisos y Push', 'Corvy', openInboxModal],
    ['Hacer sonar teléfono', 'Móvil', () => api('/api/phone/action', 'POST', { action: 'ring' }).then(r => toast(r.message))],
    ['Pausar o Play multimedia', 'PC', () => api('/api/pc/media', 'POST', { key: 'play_pause' }).then(r => toast(r.message))],
    ['Captura de pantalla', 'PC', takeScreenshot],
    ['Portapapeles del PC', 'PC', openClipboardModal],
    ['Acceso desde el teléfono', 'Corvy', openMobileModal],
    ['Bloquear PC', 'PC', () => api('/api/action', 'POST', { type: 'lock' }).then(r => toast(r.message))],
    ['Apagar pantalla', 'PC', () => api('/api/action', 'POST', { type: 'screenoff' }).then(r => toast(r.message))]
  ];
  const models = (store.models?.agy || []).filter(m => m.available).map(m => [`Usar ${m.label}`, 'Modelo', () => api('/api/action', 'POST', { type: 'model', value: m.id }).then(r => toast(r.message))]);
  return [...base, ...models];
});

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const cmdkItems = computed(() => {
  const q = norm(cmdkQuery.value.trim());
  return cmdkCatalog.value.filter(([lbl, grp]) => !q || q.split(/\s+/).every(w => norm(`${lbl} ${grp}`).includes(w))).slice(0, 30);
});

function runCmdk(fn) { store.cmdkOpen = false; fn(); }
function onCmdkKey(e) {
  if (e.key === 'ArrowDown') { cmdkSel.value = Math.min(cmdkItems.value.length - 1, cmdkSel.value + 1); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { cmdkSel.value = Math.max(0, cmdkSel.value - 1); e.preventDefault(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (cmdkItems.value[cmdkSel.value]) return runCmdk(cmdkItems.value[cmdkSel.value][2]);
    const q = cmdkQuery.value.trim();
    store.cmdkOpen = false;
    if (q) { store.tab = 'chat'; store.chatPrefill = q; }
  } else if (e.key === 'Escape') store.cmdkOpen = false;
}
</script>
