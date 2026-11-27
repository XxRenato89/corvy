<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Cabecera (.screen-head Console) -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="text-xs text-muted-foreground">PC, Móvil, Multimedia y Portapapeles</div>
        <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
          Control & Dispositivos
        </h2>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="min-h-9.5 px-3.5 rounded-sm border border-border bg-surface md:bg-surface-2 text-foreground text-ui font-medium cursor-pointer"
          :disabled="loading"
          @click="refreshAll(true)"
        >
          {{ loading ? 'Actualizando…' : 'Actualizar' }}
        </button>
        <button
          type="button"
          class="min-h-9.5 px-4 rounded-sm border text-ui font-semibold cursor-pointer"
          :class="hw.away
            ? 'border-bad bg-bad text-white'
            : 'border-primary bg-primary text-primary-foreground'"
          :disabled="hwBusy"
          @click="runHardware(hw.away ? 'stealth_off' : 'stealth_on')"
        >
          {{ hw.away ? 'Restaurar modo normal' : 'Simular apagado' }}
        </button>
      </div>
    </div>

    <!-- Grid 2: Estación Windows + Celular Android -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-4">
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col justify-between gap-3">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="text-xs text-muted-foreground">Estación Windows</div>
            <h3 class="m-0 text-base font-semibold truncate">{{ store.status?.host || 'PC Local' }}</h3>
          </div>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap shrink-0">
            {{ store.status ? `${store.status.uptimeHours} h encendido` : 'Activo' }}
          </span>
        </div>

        <div class="grid grid-cols-3 gap-2 pt-2.5 border-t border-border">
          <button
            type="button"
            class="min-h-9.5 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
            @click="runSystemAction('lock')"
          >Bloquear</button>
          <button
            type="button"
            class="min-h-9.5 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
            @click="runSystemAction('screenoff')"
          >Apagar pantalla</button>
          <MonitorButtons btn="min-h-9.5 px-3 rounded-sm border bg-surface-2 md:bg-background text-ui font-medium cursor-pointer disabled:opacity-60" />
          <button
            type="button"
            class="min-h-9.5 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
            @click="takeScreenshot"
          >Captura</button>
        </div>
      </div>

      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col justify-between gap-3">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="text-xs text-muted-foreground">corvyOS Móvil</div>
            <h3 class="m-0 text-base font-semibold truncate">
              {{ phoneDev ? (phoneDev.charging ? `Cargando · ${phoneDev.level}%` : `${phoneDev.level}% de batería`) : 'Celular vinculado' }}
            </h3>
          </div>
          <span v-if="phoneDev?.level != null" class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap shrink-0">
            {{ phoneDev.level }}%
          </span>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-2.5 border-t border-border">
          <button
            type="button"
            class="min-h-9.5 px-3 rounded-sm border border-primary bg-soft text-foreground text-ui font-semibold cursor-pointer"
            @click="triggerRingPhone"
          >Hacer sonar teléfono</button>
          <button
            type="button"
            class="min-h-9.5 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
            @click="openUrlModal = true"
          >Enviar enlace</button>
        </div>
      </div>
    </div>

    <!-- Hardware directo: GPU RX 570 + Corsair iCUE RGB -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-4">
      <!-- GPU RX 570 -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h3 class="m-0 text-md md:text-base font-semibold truncate">{{ hw.gpu?.name || 'GPU AMD Radeon' }}</h3>
            <div class="text-xs text-muted-foreground font-mono tabular-nums mt-0.5">
              {{ hw.gpu?.ok ? `${hw.gpu.isDefault ? 'Default · Zero RPM' : 'Perfil XML activo'} · ${hw.gpu.fan?.curSpeed ?? 0} RPM` : 'Sin lectura ADL2' }}
            </div>
          </div>
          <span
            class="text-2xs font-semibold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
            :class="hw.gpu?.isDefault ? 'border-ok text-ok' : 'border-primary bg-soft text-primary'"
          >{{ hw.gpu?.isDefault ? 'Default' : 'XML' }}</span>
        </div>

        <div class="flex items-center gap-2 flex-wrap pt-2 border-t border-border">
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium cursor-pointer"
            :disabled="hwBusy"
            @click="runHardware('gpu_default')"
          >Volver a Default</button>
          <select
            v-model="selectedXml"
            class="min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui"
            aria-label="Perfil XML de GPU"
          >
            <option v-for="p in gpuProfiles" :key="p.name" :value="p.name">{{ p.name }}</option>
          </select>
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-primary bg-soft text-foreground text-ui font-semibold cursor-pointer"
            :disabled="hwBusy || !selectedXml"
            @click="runHardware('gpu_apply', selectedXml)"
          >Aplicar XML</button>
        </div>
      </div>

      <!-- Corsair iCUE SDK -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h3 class="m-0 text-md md:text-base font-semibold">Corsair iCUE RGB</h3>
            <div class="text-xs text-muted-foreground truncate mt-0.5">{{ rgbDevicesText }}</div>
          </div>
          <span
            class="text-2xs font-semibold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
            :class="hw.rgb?.off ? 'border-border text-muted-foreground' : 'border-ok text-ok'"
          >{{ hw.rgb?.off ? 'Apagadas' : 'Encendidas' }}</span>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-2 border-t border-border">
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border text-ui font-medium cursor-pointer"
            :class="hw.rgb?.off
              ? 'border-border bg-surface-2 md:bg-background text-foreground'
              : 'border-primary bg-primary text-primary-foreground font-semibold'"
            :disabled="hwBusy"
            @click="runHardware('rgb_off')"
          >Apagar luces</button>
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border text-ui font-medium cursor-pointer"
            :class="hw.rgb?.off
              ? 'border-primary bg-primary text-primary-foreground font-semibold'
              : 'border-border bg-surface-2 md:bg-background text-foreground'"
            :disabled="hwBusy"
            @click="runHardware('rgb_on')"
          >Encender luces</button>
        </div>
      </div>
    </div>

    <!-- Multimedia del PC -->
    <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <h3 class="m-0 text-md md:text-base font-semibold">Multimedia del PC</h3>
        <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">Teclas directas · 0 tokens</span>
      </div>
      <div class="grid grid-cols-3 sm:grid-cols-6 gap-2">
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer" @click="sendMediaKey('prev')">Anterior</button>
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-primary bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="sendMediaKey('play_pause')">Play / Pausa</button>
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer" @click="sendMediaKey('next')">Siguiente</button>
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer" @click="sendMediaKey('volume_down')">Bajar Vol.</button>
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer" @click="sendMediaKey('volume_mute')">Silenciar</button>
        <button type="button" class="min-h-10 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer" @click="sendMediaKey('volume_up')">Subir Vol.</button>
      </div>
    </div>

    <!-- Ventanas de Windows + Portapapeles Compartido -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-4">
      <!-- Ventanas de Windows -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3">
          <h3 class="m-0 text-md md:text-base font-semibold">Ventanas de Windows</h3>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ filteredWindows.length }}</span>
        </div>

        <div class="relative flex items-center">
          <input
            v-model="windowSearch"
            type="text"
            class="w-full min-h-9.5 pl-3 pr-9 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none"
            placeholder="Filtrar ventanas…"
            aria-label="Buscar ventana"
          >
          <button
            v-if="windowSearch"
            type="button"
            class="absolute right-1.5 w-7 h-7 rounded-sm border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer"
            @click="windowSearch = ''"
          >×</button>
        </div>

        <div v-if="filteredWindows.length" class="flex flex-col max-h-64 overflow-y-auto">
          <div
            v-for="w in filteredWindows"
            :key="`${w.id}-${w.title}`"
            class="flex items-center justify-between gap-2.5 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
          >
            <div class="min-w-0 flex-1">
              <div class="text-ui font-medium truncate" :title="w.title">{{ w.title }}</div>
              <div class="text-2xs font-mono tabular-nums text-muted-foreground truncate">{{ w.process }} #{{ w.id }}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface-2 md:bg-background text-xs font-medium cursor-pointer"
                @click="focusWin(w)"
              >Foco</button>
              <button
                type="button"
                class="min-h-7.5 px-2 rounded-sm border border-bad/40 bg-transparent text-bad text-xs cursor-pointer"
                @click="closeWin(w)"
              >×</button>
            </div>
          </div>
        </div>
        <div v-else class="text-ui text-muted-foreground py-2">
          {{ windowSearch ? 'No hay ventanas con ese nombre.' : 'No se detectaron ventanas abiertas.' }}
        </div>
      </div>

      <!-- Portapapeles Compartido -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3">
          <div>
            <h3 class="m-0 text-md md:text-base font-semibold">Portapapeles Compartido</h3>
            <div class="text-xs text-muted-foreground">Sincronización bidireccional PC ↔ Celular</div>
          </div>
          <button
            type="button"
            class="text-xs font-semibold text-cool bg-transparent border-0 cursor-pointer hover:underline"
            @click="loadClipboard"
          >Refrescar</button>
        </div>

        <textarea
          v-model="clipText"
          rows="4"
          placeholder="Texto del portapapeles de Windows…"
          aria-label="Portapapeles"
          class="w-full p-2.5 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none resize-y"
        ></textarea>

        <div class="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer"
            @click="copyHere"
          >Copiar aquí</button>
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-primary bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
            @click="sendToPcClipboard"
          >Enviar al PC</button>
          <button
            type="button"
            class="min-h-9 px-3 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-xs font-medium cursor-pointer"
            @click="sendToPhoneClipboard"
          >Enviar al celular</button>
        </div>

        <div v-if="clipHistory.length" class="flex flex-col gap-1.5 pt-2 border-t border-border">
          <div class="text-xs text-muted-foreground">Historial reciente</div>
          <div class="flex gap-1.5 overflow-x-auto pb-1">
            <button
              v-for="(h, idx) in clipHistory"
              :key="idx"
              type="button"
              class="min-h-7.5 px-2.5 rounded-sm border border-border bg-background text-xs font-mono tabular-nums truncate max-w-xs cursor-pointer"
              :title="h"
              @click="clipText = h"
            >{{ h }}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- MODAL PARA ENVIAR ENLACE AL TELÉFONO -->
    <div
      v-if="openUrlModal"
      class="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      @click.self="openUrlModal = false"
    >
      <div class="w-full max-w-md p-5 bg-surface-2 border border-border rounded-lg flex flex-col gap-3.5">
        <div class="flex items-center justify-between">
          <h3 class="m-0 text-base font-semibold">Enviar enlace al celular</h3>
          <button type="button" class="text-muted-foreground hover:text-foreground bg-transparent border-0 cursor-pointer" @click="openUrlModal = false">×</button>
        </div>
        <form class="flex gap-2" @submit.prevent="submitSendUrl">
          <input
            v-model="urlToSend"
            type="url"
            required
            placeholder="https://..."
            class="flex-1 min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
          >
          <button
            type="submit"
            class="min-h-10 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
          >Abrir</button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { api, copyToClipboard, loadStatus, store, takeScreenshot, toast } from '@/store';
import MonitorButtons from '@/components/MonitorButtons.vue';

const loading = ref(false);
const hwBusy = ref(false);
const hw = ref({ gpu: null, rgb: null, away: false });
const selectedXml = ref('gpu_settings.xml');
const windows = ref([]);
const windowSearch = ref('');
const clipText = ref('');
const clipHistory = ref([]);
const openUrlModal = ref(false);
const urlToSend = ref('');

const phoneDev = computed(() => store.status?.devices?.phone || null);
const gpuProfiles = computed(() => (hw.value.gpu?.profiles?.length ? hw.value.gpu.profiles : [{ name: 'gpu_settings.xml' }]));
const rgbDevicesText = computed(() => {
  const devs = hw.value.rgb?.devices || [];
  if (!hw.value.rgb?.ok) return hw.value.rgb?.error || 'iCUE SDK desconectado';
  return devs.length ? devs.map((d) => d.model || d).join(' · ') : 'iCUE conectado';
});

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const filteredWindows = computed(() => {
  const q = norm(windowSearch.value.trim());
  if (!q) return windows.value;
  return windows.value.filter((w) => norm(w.title).includes(q) || norm(w.process).includes(q));
});

async function loadHardware() {
  try {
    const res = await api('/api/hardware');
    if (res.ok) {
      hw.value = { gpu: res.gpu, rgb: res.rgb, away: !!res.away };
      if (res.gpu?.profiles?.length && !res.gpu.profiles.some((p) => p.name === selectedXml.value)) {
        selectedXml.value = res.gpu.profiles[0].name;
      }
    }
  } catch {}
}

async function runHardware(action, file) {
  hwBusy.value = true;
  try {
    const res = await api('/api/hardware', 'POST', file ? { action, file } : { action });
    toast(res.message || 'Listo');
    await Promise.allSettled([loadHardware(), loadStatus()]);
  } catch (err) {
    toast(`Error: ${err.message}`);
  } finally {
    hwBusy.value = false;
  }
}

async function loadWindows() {
  try {
    const res = await api('/api/pc/windows');
    if (res.ok) windows.value = res.windows || [];
  } catch {}
}

async function loadClipboard() {
  try {
    const res = await api('/api/clipboard');
    if (res.ok) {
      clipText.value = res.text || '';
      clipHistory.value = res.history || [];
    }
  } catch {}
}

async function refreshAll(showToast = false) {
  loading.value = true;
  await Promise.allSettled([loadWindows(), loadClipboard(), loadHardware()]);
  loading.value = false;
  if (showToast) toast('Control y ventanas actualizados');
}

async function focusWin(w) {
  try {
    const res = await api('/api/pc/windows', 'POST', { action: 'focus', id: w.id, title: w.title });
    toast(res.message || `Foco a ${w.process}`);
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function closeWin(w) {
  try {
    const res = await api('/api/pc/windows', 'POST', { action: 'close', id: w.id, title: w.title });
    toast(res.message || 'Ventana cerrada');
    windows.value = windows.value.filter((x) => x.id !== w.id);
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function sendMediaKey(key) {
  try {
    const res = await api('/api/pc/media', 'POST', { key });
    toast(res.message || 'Comando multimedia enviado');
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function runSystemAction(type) {
  try {
    const res = await api('/api/action', 'POST', { type });
    toast(res.message || 'Acción ejecutada');
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function triggerRingPhone() {
  try {
    const res = await api('/api/phone/action', 'POST', { action: 'ring' });
    toast(res.message || 'Señal de alerta enviada al teléfono');
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function submitSendUrl() {
  if (!urlToSend.value.trim()) return;
  try {
    const res = await api('/api/phone/action', 'POST', { action: 'open_url', url: urlToSend.value.trim() });
    toast(res.message || 'Enlace enviado al teléfono');
    openUrlModal.value = false;
    urlToSend.value = '';
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function copyHere() {
  if (!clipText.value) return;
  const ok = await copyToClipboard(clipText.value);
  toast(ok ? 'Copiado a este dispositivo' : 'No se pudo copiar');
}

async function sendToPcClipboard() {
  try {
    const res = await api('/api/clipboard', 'POST', { text: clipText.value });
    toast(res.message || 'Portapapeles de Windows actualizado');
    loadClipboard();
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function sendToPhoneClipboard() {
  try {
    const res = await api('/api/phone/action', 'POST', { action: 'clipboard', text: clipText.value });
    toast(res.message || 'Texto enviado al portapapeles del teléfono');
  } catch (err) { toast(`Error: ${err.message}`); }
}

onMounted(() => { refreshAll(false); });
</script>
