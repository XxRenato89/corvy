<template>
  <section v-if="loaded" class="p-4 md:p-5 rounded-xl border border-border bg-surface-2 flex flex-col gap-3.5" aria-labelledby="wa-auto-title">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="grid place-items-center w-9 h-9 shrink-0 rounded-xl bg-soft text-primary">
          <MessageSquare class="size-4.5" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <h3 id="wa-auto-title" class="m-0 font-display text-base font-medium tracking-[-0.01em] truncate">WhatsApp autónomo</h3>
          <p class="m-0 text-2xs text-muted-foreground tabular-nums">
            IA hoy: {{ data.budget.used }}/{{ data.budget.limit || '∞' }}
            <span v-if="data.freeOnly"> · solo gratis</span>
          </p>
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="min-h-8 px-2.5 rounded-full border text-2xs font-medium cursor-pointer"
          :class="data.freeOnly ? 'border-cool bg-soft-cool text-foreground' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'"
          @click="toggleFreeOnly"
        >{{ data.freeOnly ? 'Solo gratis' : 'Auto IA' }}</button>
        <button
          type="button"
          class="min-h-8 px-3 rounded-full border text-xs font-semibold cursor-pointer"
          :class="data.enabled ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-muted-foreground'"
          @click="toggleGlobal"
        >{{ data.enabled ? 'Activo' : 'Pausado' }}</button>
      </div>
    </div>

    <!-- Canal independiente sin navegador (Baileys) -->
    <div class="p-3 rounded-lg border border-border bg-surface flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-foreground">Canal directo (sin navegador)</div>
          <div class="text-2xs text-muted-foreground">
            {{ direct.state === 'connected' ? `Conectado en segundo plano · ${direct.chatsCount} chats` : direct.state === 'qr' ? 'Escanea el QR desde WhatsApp → Dispositivos vinculados' : 'Envía y lee sin tener Brave abierto' }}
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            v-if="direct.state !== 'connected'"
            type="button"
            :disabled="directBusy"
            class="min-h-7 px-2.5 rounded-md bg-primary text-primary-foreground text-2xs font-semibold border-0 cursor-pointer disabled:opacity-50"
            @click="connectDirect"
          >{{ direct.state === 'qr' ? 'Actualizar QR' : 'Conectar QR' }}</button>
          <button
            v-if="direct.state === 'connected' || direct.state === 'qr'"
            type="button"
            :disabled="directBusy"
            class="min-h-7 px-2.5 rounded-md border border-border bg-transparent text-muted-foreground text-2xs cursor-pointer hover:text-foreground disabled:opacity-50"
            @click="disconnectDirect"
          >Desconectar</button>
        </div>
      </div>
      <div v-if="direct.state === 'qr' && direct.qrDataUrl" class="flex justify-center p-2 rounded-lg bg-white w-fit mx-auto">
        <img :src="direct.qrDataUrl" alt="Código QR de WhatsApp directo" class="w-44 h-44 block">
      </div>
      <p v-if="direct.lastError" class="m-0 text-2xs text-bad">{{ direct.lastError }}</p>
    </div>

    <div v-if="data.chats.length" class="flex flex-col gap-2">
      <div v-for="c in data.chats" :key="c.name" class="p-3 rounded-lg border border-border bg-surface flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-sm font-medium truncate">{{ c.name }}</span>
            <span class="px-2 py-0.5 rounded-full text-2xs font-semibold" :class="badgeClass(c)">{{ statusLabel(c) }}</span>
          </div>
          <div class="flex items-center gap-1">
            <button
              v-for="m in MODES"
              :key="m.id"
              type="button"
              class="min-h-7 px-2 rounded-md border text-2xs cursor-pointer"
              :class="c.mode === m.id ? 'border-primary bg-soft text-primary font-semibold' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'"
              @click="setMode(c.name, m.id)"
            >{{ m.label }}</button>
          </div>
        </div>

        <p v-if="c.status === 'pendiente' && c.reason" class="m-0 text-xs text-primary line-clamp-2">{{ c.reason }}</p>
        <p v-else-if="c.lastReply" class="m-0 text-xs text-muted-foreground line-clamp-2">Última respuesta: {{ c.lastReply }}</p>

        <div v-if="c.status === 'pendiente' || (c.mode === 'auto' && !c.paused)" class="flex flex-wrap items-center gap-1.5 pt-1">
          <button v-if="c.status === 'pendiente'" type="button" class="min-h-7 px-2.5 rounded-md bg-primary text-primary-foreground text-2xs font-semibold cursor-pointer" @click="resolveChat(c.name)">Marcar resuelto</button>
          <button v-if="c.status === 'pendiente'" type="button" :disabled="busyChat === c.name" class="min-h-7 px-2.5 rounded-md border border-border bg-surface-2 text-foreground text-2xs font-medium cursor-pointer disabled:opacity-50" @click="forceReply(c.name)">{{ busyChat === c.name ? 'Respondiendo…' : 'Que Corvy responda' }}</button>
          <button v-if="c.mode === 'auto' && !c.paused" type="button" class="min-h-7 px-2.5 rounded-md border border-border bg-transparent text-muted-foreground text-2xs cursor-pointer hover:text-foreground" @click="pauseChat(c.name)">Pausar 15m</button>
        </div>
      </div>
    </div>
    <p v-else class="m-0 text-xs text-muted-foreground">Sin chats configurados en data/wa-auto.json.</p>
  </section>
</template>

<script setup>
import { onMounted, onUnmounted, reactive, ref } from 'vue';
import { api, toast } from '@/store';
import { MessageSquare } from 'lucide-vue-next';

const MODES = [
  { id: 'auto', label: 'Auto' },
  { id: 'digest', label: 'Resumen' },
  { id: 'notify', label: 'Aviso' },
  { id: 'readonly', label: 'Lectura' }
];

const loaded = ref(false);
const busyChat = ref('');
const directBusy = ref(false);
const direct = reactive({
  installed: false,
  state: 'disconnected',
  qrDataUrl: '',
  chatsCount: 0,
  lastError: ''
});
const data = reactive({
  enabled: true,
  freeOnly: false,
  budget: { used: 0, limit: 25 },
  chats: []
});

function apply(res) {
  if (!res) return;
  data.enabled = Boolean(res.enabled);
  data.freeOnly = Boolean(res.freeOnly);
  data.budget = res.budget || { used: 0, limit: 25 };
  data.chats = Array.isArray(res.chats) ? res.chats : [];
  loaded.value = true;
}

async function refreshDirect() {
  try {
    const r = await api('/api/wa-direct');
    if (r?.ok) Object.assign(direct, { installed: !!r.installed, state: r.state || 'disconnected', qrDataUrl: r.qrDataUrl || '', chatsCount: r.chatsCount || 0, lastError: r.lastError || '' });
  } catch {}
}

async function connectDirect() {
  directBusy.value = true;
  try {
    const r = await api('/api/wa-direct', 'POST', { action: 'connect' });
    if (r?.ok) Object.assign(direct, { state: r.state || 'connecting', qrDataUrl: r.qrDataUrl || '', lastError: r.lastError || '' });
    setTimeout(refreshDirect, 1800);
    setTimeout(refreshDirect, 4500);
  } catch (e) {
    toast(e.message);
  } finally {
    directBusy.value = false;
  }
}

async function disconnectDirect() {
  directBusy.value = true;
  try {
    const r = await api('/api/wa-direct', 'POST', { action: 'disconnect' });
    if (r?.ok) Object.assign(direct, { state: r.state || 'disconnected', qrDataUrl: '', lastError: '' });
  } catch (e) {
    toast(e.message);
  } finally {
    directBusy.value = false;
  }
}

async function refresh() {
  try { apply(await api('/api/wa-auto')); } catch {}
  refreshDirect();
}

async function post(payload, okMsg) {
  try {
    const res = await api('/api/wa-auto', 'POST', payload);
    apply(res);
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e.message);
  }
}

const toggleGlobal = () => post({ action: 'toggle_enabled', enabled: !data.enabled }, data.enabled ? 'WhatsApp autónomo pausado' : 'WhatsApp autónomo activo');
const toggleFreeOnly = () => post({ action: 'update_budget', freeOnly: !data.freeOnly }, !data.freeOnly ? 'Solo modelos gratuitos en WhatsApp' : 'Modo automático de modelos en WhatsApp');
const setMode = (chat, mode) => post({ action: 'set_chat_mode', chat, mode }, `${chat}: modo ${mode}`);
const resolveChat = (chat) => post({ action: 'resolve_chat', chat }, `${chat} marcado resuelto`);
const pauseChat = (chat) => post({ action: 'pause_chat', chat, minutes: 15 }, `${chat} pausado 15 min`);

async function forceReply(chat) {
  busyChat.value = chat;
  try {
    const res = await api('/api/wa-auto', 'POST', { action: 'force_reply', chat });
    apply(res);
    toast(res.message || 'Listo');
  } catch (e) {
    toast(e.message);
  } finally {
    busyChat.value = '';
  }
}

function statusLabel(c) {
  if (c.paused) return 'Pausado';
  if (c.mode === 'readonly') return 'Solo lectura';
  if (c.mode === 'digest' && c.status === 'resumido') return 'Resumido';
  if (c.mode === 'digest') return 'Resumen';
  if (c.status === 'pendiente') return 'Pendiente';
  if (c.status === 'contestado') return 'Contestado';
  return 'En espera';
}

function badgeClass(c) {
  if (c.status === 'pendiente') return 'bg-soft text-primary';
  if (c.paused) return 'bg-soft-cool text-cool';
  if (c.status === 'contestado') return 'bg-muted text-foreground';
  return 'bg-muted text-muted-foreground';
}

let timer = null;
onMounted(() => {
  refresh();
  timer = setInterval(refresh, 20000);
});
onUnmounted(() => { if (timer) clearInterval(timer); });
</script>
