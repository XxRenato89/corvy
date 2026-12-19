<template>
  <div class="flex flex-col gap-5 md:gap-6">
    <!-- Cabecera del diseño -->
    <div class="flex flex-wrap items-start justify-between gap-6">
      <div class="min-w-0">
        <span class="eyebrow">Tu espacio de trabajo</span>
        <h2 class="m-0 mt-4 font-display headline text-[32px] md:text-[42px] text-foreground">Tu PC y tu celular.<br><em>A un toque.</em></h2>
        <p class="m-0 mt-3 text-sm md:text-[15px] text-muted-foreground">Pantallas, {{ showRgbCard ? 'luces, ' : '' }}música, ventanas y portapapeles, sin gastar tokens.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="inline-flex items-center gap-2 min-h-10 px-4 rounded-md border border-border bg-surface-2 text-ui font-medium text-foreground cursor-pointer hover:border-border-strong" :disabled="loading" @click="refreshAll(true)">
          <RefreshCw class="size-4" :class="loading ? 'animate-spin' : ''" aria-hidden="true" /> {{ loading ? 'Actualizando…' : 'Actualizar' }}
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-2 min-h-10 px-4 rounded-md text-ui font-semibold cursor-pointer"
          :class="hw.away ? 'bg-bad text-destructive-foreground' : 'bg-primary text-primary-foreground hover:brightness-110'"
          :disabled="hwBusy"
          @click="runHardware(hw.away ? 'stealth_off' : 'stealth_on')"
        ><Moon class="size-4" aria-hidden="true" /> {{ hw.away ? 'Restaurar modo normal' : 'Simular apagado' }}</button>
      </div>
    </div>

    <!-- Dispositivos: PC y celular -->
    <div class="grid grid-cols-1 @min-[50rem]/panel:grid-cols-2 gap-4">
      <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-label="PC con Windows">
        <div class="flex flex-wrap items-center gap-2.5">
          <span class="grid place-items-center w-12 h-12 shrink-0 rounded-xl bg-soft text-primary"><MonitorIcon class="size-6" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <div class="text-xs text-muted-foreground">Estación Windows</div>
            <h3 class="m-0 font-display text-lg font-semibold truncate">{{ store.status?.host || 'PC local' }}</h3>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ store.status ? `${store.status.uptimeHours} h encendido` : 'Activo' }}</span>
        </div>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-2.5">
          <button type="button" :class="TILE" @click="runSystemAction('lock')"><Lock class="size-5" aria-hidden="true" /> Bloquear</button>
          <button type="button" :class="TILE" @click="runSystemAction('screenoff')"><MonitorOff class="size-5" aria-hidden="true" /> Apagar pantalla</button>
          <button type="button" :class="TILE" @click="takeScreenshot"><Camera class="size-5" aria-hidden="true" /> Captura</button>
          <MonitorButtons icon :btn="TILE" />
        </div>
      </section>

      <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-label="Celular">
        <div class="flex items-center gap-3.5">
          <span class="grid place-items-center w-12 h-12 shrink-0 rounded-xl bg-soft-cool text-cool"><Smartphone class="size-6" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <div class="text-xs text-muted-foreground">corvyOS móvil</div>
            <h3 class="m-0 font-display text-lg font-semibold truncate">{{ phoneDev ? (phoneDev.charging ? 'Cargando' : 'Batería') : 'Celular vinculado' }}</h3>
          </div>
          <span v-if="phoneDev?.level != null" class="font-display text-[28px] leading-none font-semibold tabular-nums">{{ phoneDev.level }}<small class="text-sm text-muted-foreground">%</small></span>
        </div>
        <div v-if="phoneDev?.level != null" class="h-1.5 rounded-full bg-muted overflow-hidden" role="img" :aria-label="`Batería ${phoneDev.level}%`">
          <span class="block h-full rounded-full" :class="phoneDev.level <= 15 ? 'bg-meter-bad' : phoneDev.level <= 35 ? 'bg-meter-warn' : 'bg-meter-ok'" :style="{ width: `${phoneDev.level}%` }"></span>
        </div>
        <div class="grid grid-cols-2 gap-2.5 mt-auto">
          <button type="button" :class="TILE" @click="triggerRingPhone"><BellRing class="size-5" aria-hidden="true" /> Hacer sonar</button>
          <button type="button" :class="TILE" @click="openUrlModal = true"><Link2 class="size-5" aria-hidden="true" /> Enviar enlace</button>
        </div>
      </section>
    </div>

    <!-- Multimedia: controles de reproductor -->
    <section class="p-4 @lg/panel:p-6 rounded-xl border border-border bg-surface-2 flex flex-col @3xl/panel:flex-row @3xl/panel:items-center justify-between gap-4" aria-label="Multimedia del PC">
      <div class="flex items-center gap-3.5">
        <span class="grid place-items-center w-12 h-12 shrink-0 rounded-xl bg-tertiary text-tertiary-foreground"><Music class="size-6" aria-hidden="true" /></span>
        <div>
          <h3 class="m-0 font-display text-lg font-semibold">Multimedia del PC</h3>
          <span class="text-xs text-muted-foreground">Teclas directas · 0 tokens</span>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2 @lg/panel:gap-2.5">
        <button type="button" :class="ROUND" aria-label="Anterior" title="Anterior" @click="sendMediaKey('prev')"><SkipBack class="size-5" aria-hidden="true" /></button>
        <button type="button" class="grid place-items-center w-14 h-14 rounded-full border-0 bg-primary text-primary-foreground cursor-pointer hover:brightness-110" aria-label="Reproducir o pausar" title="Play / Pausa" @click="sendMediaKey('play_pause')"><Play class="size-6" aria-hidden="true" /></button>
        <button type="button" :class="ROUND" aria-label="Siguiente" title="Siguiente" @click="sendMediaKey('next')"><SkipForward class="size-5" aria-hidden="true" /></button>
        <span class="hidden @lg/panel:block w-px h-8 mx-2 bg-border" aria-hidden="true"></span>
        <button type="button" :class="ROUND" aria-label="Bajar volumen" title="Bajar volumen" @click="sendMediaKey('volume_down')"><Volume1 class="size-5" aria-hidden="true" /></button>
        <button type="button" :class="ROUND" aria-label="Silenciar" title="Silenciar" @click="sendMediaKey('volume_mute')"><VolumeX class="size-5" aria-hidden="true" /></button>
        <button type="button" :class="ROUND" aria-label="Subir volumen" title="Subir volumen" @click="sendMediaKey('volume_up')"><Volume2 class="size-5" aria-hidden="true" /></button>
      </div>
    </section>

    <!-- Hardware: GPU y luces RGB (solo si están presentes en este PC) -->
    <div v-if="showGpuCard || showRgbCard" class="grid grid-cols-1 gap-4" :class="showGpuCard && showRgbCard && '@min-[50rem]/panel:grid-cols-2'">
      <section v-if="showGpuCard" class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-label="Tarjeta de video">
        <div class="flex items-center gap-3.5">
          <span class="grid place-items-center w-11 h-11 shrink-0 rounded-xl bg-soft text-primary"><Cpu class="size-5.5" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <h3 class="m-0 font-display text-lg font-semibold truncate">{{ hw.gpu?.name || 'GPU' }}</h3>
            <div class="text-xs text-muted-foreground tabular-nums truncate">{{ `${hw.gpu.isDefault ? 'Default · Zero RPM' : 'Perfil XML activo'} · ${hw.gpu.fan?.curSpeed ?? 0} RPM` }}</div>
          </div>
          <span class="px-2.5 py-1 rounded-md text-2xs font-semibold" :class="hw.gpu?.isDefault ? 'bg-muted text-muted-foreground' : 'bg-soft text-primary'">{{ hw.gpu?.isDefault ? 'Default' : 'XML' }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 mt-auto">
          <CustomSelect
            v-if="gpuProfiles.length"
            v-model="selectedXml"
            :options="gpuProfiles.map((p) => ({ value: p.name, label: p.name }))"
            aria-label="Perfil XML de GPU"
            class="flex-1 basis-44 min-w-0"
          />
          <button v-if="gpuProfiles.length" type="button" class="min-h-10 px-4 rounded-lg bg-primary text-primary-foreground text-ui font-semibold cursor-pointer hover:brightness-110 disabled:opacity-50" :disabled="hwBusy || !selectedXml" @click="runHardware('gpu_apply', selectedXml)">Aplicar perfil</button>
          <button type="button" class="min-h-10 px-3.5 rounded-lg border border-border bg-surface text-ui font-medium text-foreground cursor-pointer hover:border-border-strong disabled:opacity-50" :disabled="hwBusy" @click="runHardware('gpu_default')">Default</button>
        </div>
      </section>

      <section v-if="showRgbCard" class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-label="Luces RGB">
        <div class="flex items-center gap-3.5">
          <span class="grid place-items-center w-11 h-11 shrink-0 rounded-xl" :class="!hw.rgb?.ok || hw.rgb?.off ? 'bg-muted text-muted-foreground' : 'bg-soft-cool text-cool'"><Lightbulb class="size-5.5" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <h3 class="m-0 font-display text-lg font-semibold">Corsair iCUE RGB</h3>
              <span class="px-2 py-0.5 rounded-md text-2xs font-semibold" :class="hw.rgb?.ok ? 'bg-soft-cool text-cool' : 'bg-muted text-muted-foreground'">{{ hw.rgb?.ok ? 'Conectado' : 'Desconectado' }}</span>
            </div>
            <div class="text-xs text-muted-foreground truncate">{{ hw.rgb?.ok ? rgbDevicesText : 'Abre iCUE con SDK habilitado para controlar las luces' }}</div>
          </div>
          <Switch :model-value="Boolean(hw.rgb?.ok && !hw.rgb?.off)" aria-label="Luces RGB" :class="hwBusy || !hw.rgb?.ok ? 'pointer-events-none opacity-50' : ''" @update:model-value="runHardware($event ? 'rgb_on' : 'rgb_off')" />
        </div>
        <div class="flex items-center justify-between gap-2 mt-auto pt-2 border-t border-border/60">
          <span class="text-xs text-muted-foreground">
            {{ !hw.rgb?.ok ? 'iCUE no está respondiendo en este momento.' : hw.rgb?.off ? 'Luces apagadas.' : 'Luces encendidas.' }}
          </span>
          <button type="button" class="min-h-8 px-3 rounded-lg border border-border bg-surface text-xs font-medium text-foreground cursor-pointer hover:border-border-strong disabled:opacity-50" :disabled="hwBusy" @click="loadHardware()">Reintentar</button>
        </div>
      </section>
    </div>

    <!-- Modo Juego: juegos añadidos, Steam, perfil GPU/energía y toast -->
    <GamingCard />

    <!-- Ventanas y portapapeles -->
    <div class="grid grid-cols-1 @min-[50rem]/panel:grid-cols-2 gap-4">
      <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-3.5" aria-label="Ventanas de Windows">
        <div class="flex items-center justify-between gap-3">
          <h3 class="m-0 flex items-center gap-2 font-display text-lg font-semibold"><AppWindow class="size-5 text-primary" aria-hidden="true" /> Ventanas abiertas</h3>
          <span class="px-2.5 py-0.5 rounded-full bg-muted text-2xs font-semibold tabular-nums text-muted-foreground">{{ filteredWindows.length }}</span>
        </div>
        <label class="flex items-center gap-2 min-h-10 px-3 rounded-md border border-border bg-field text-muted-foreground focus-within:border-primary">
          <Search class="size-4 shrink-0" aria-hidden="true" />
          <input v-model="windowSearch" type="text" class="w-full bg-transparent border-0 outline-none text-ui text-foreground" placeholder="Filtrar ventanas…" aria-label="Buscar ventana">
          <button v-if="windowSearch" type="button" class="size-7 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer" aria-label="Limpiar filtro" @click="windowSearch = ''"><X class="size-4" aria-hidden="true" /></button>
        </label>
        <div v-if="filteredWindows.length" class="flex flex-col max-h-72 overflow-y-auto -mx-1">
          <div v-for="w in filteredWindows" :key="`${w.pid || w.id}-${w.title}`" class="group flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-muted">
            <span class="grid place-items-center w-9 h-9 shrink-0 rounded-md bg-surface border border-border text-2xs font-mono font-semibold text-muted-foreground uppercase">{{ String(w.process || '?').slice(0, 2) }}</span>
            <div class="min-w-0 flex-1">
              <div class="text-ui font-medium truncate" :title="w.title">{{ w.title }}</div>
              <div class="text-2xs font-mono tabular-nums text-muted-foreground truncate">{{ w.process }} #{{ w.pid ?? w.id }}</div>
            </div>
            <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-primary cursor-pointer" :aria-label="`Traer al frente ${w.title}`" title="Traer al frente" @click="focusWin(w)"><Maximize2 class="size-4" aria-hidden="true" /></button>
            <button type="button" class="w-8 h-8 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:text-bad cursor-pointer" :aria-label="`Cerrar ${w.title}`" title="Cerrar ventana" @click="closeWin(w)"><X class="size-4" aria-hidden="true" /></button>
          </div>
        </div>
        <div v-else class="text-ui text-muted-foreground py-2">{{ windowSearch ? 'No hay ventanas con ese nombre.' : 'No se detectaron ventanas abiertas.' }}</div>
      </section>

      <section class="p-5 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-3.5" aria-label="Portapapeles compartido">
        <div class="flex items-center justify-between gap-3">
          <div>
            <h3 class="m-0 flex items-center gap-2 font-display text-lg font-semibold"><ClipboardList class="size-5 text-primary" aria-hidden="true" /> Portapapeles</h3>
            <span class="text-xs text-muted-foreground">Compartido entre el PC y el celular</span>
          </div>
          <button type="button" class="w-9 h-9 grid place-items-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer" aria-label="Refrescar portapapeles" title="Refrescar" @click="loadClipboard"><RefreshCw class="size-4" aria-hidden="true" /></button>
        </div>
        <textarea v-model="clipText" rows="4" placeholder="Texto del portapapeles de Windows…" aria-label="Portapapeles" class="w-full p-3 rounded-md border border-border bg-field text-foreground text-ui focus:border-primary outline-none resize-y"></textarea>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="inline-flex items-center gap-2 min-h-9 px-3.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:brightness-110" @click="sendToPcClipboard"><MonitorIcon class="size-4" aria-hidden="true" /> Enviar al PC</button>
          <button type="button" class="inline-flex items-center gap-2 min-h-9 px-3.5 rounded-md border border-border bg-transparent text-xs font-medium text-foreground cursor-pointer hover:border-border-strong" @click="sendToPhoneClipboard"><Smartphone class="size-4" aria-hidden="true" /> Enviar al celular</button>
          <button type="button" class="inline-flex items-center gap-2 min-h-9 px-3.5 rounded-md border border-border bg-transparent text-xs font-medium text-foreground cursor-pointer hover:border-border-strong" @click="copyHere"><Copy class="size-4" aria-hidden="true" /> Copiar aquí</button>
        </div>
        <div v-if="clipHistory.length" class="flex flex-col gap-1.5 pt-3 border-t border-border">
          <div class="text-[10px] font-medium tracking-[0.14em] uppercase text-muted-foreground">Historial reciente</div>
          <div class="flex gap-1.5 overflow-x-auto pb-1">
            <button
              v-for="(h, idx) in clipHistory"
              :key="idx"
              type="button"
              class="min-h-8 px-3 rounded-lg border border-border bg-surface text-xs truncate max-w-56 cursor-pointer hover:border-border-strong"
              :title="typeof h === 'string' ? h : (h?.text || '')"
              @click="clipText = typeof h === 'string' ? h : (h?.text || '')"
            >{{ typeof h === 'string' ? h : (h?.text || '') }}</button>
          </div>
        </div>
      </section>
    </div>

    <!-- MODAL PARA ENVIAR ENLACE AL TELÉFONO -->
    <div
      v-if="openUrlModal"
      class="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      @click.self="openUrlModal = false"
    >
      <div class="w-full max-w-md p-6 bg-surface-2 border border-border rounded-xl flex flex-col gap-4 shadow-2xl">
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
import { AppWindow, BellRing, Camera, ClipboardList, Copy, Cpu, Lightbulb, Link2, Lock, Maximize2, Monitor as MonitorIcon, MonitorOff, Moon, Music, Play, RefreshCw, Search, SkipBack, SkipForward, Smartphone, Volume1, Volume2, VolumeX, X } from 'lucide-vue-next';
import MonitorButtons from '@/components/MonitorButtons.vue';
import GamingCard from '@/components/GamingCard.vue';
import Switch from '@/components/ui/Switch.vue';
import CustomSelect from '@/components/ui/CustomSelect.vue';

// Baldosas de acción y botones redondos del reproductor (mismo estilo del rediseño).
const TILE = 'flex flex-col items-start gap-2.5 min-h-20 p-3.5 rounded-lg border border-border bg-surface text-left text-ui font-medium text-foreground cursor-pointer hover:border-border-strong transition-colors disabled:opacity-60';
const ROUND = 'grid place-items-center w-11 h-11 rounded-full border border-border bg-surface text-foreground cursor-pointer hover:border-border-strong';

const loading = ref(false);
const hwBusy = ref(false);
const hw = ref({ gpu: null, rgb: null, away: false });
const selectedXml = ref('');
const windows = ref([]);
const windowSearch = ref('');
const clipText = ref('');
const clipHistory = ref([]);
const openUrlModal = ref(false);
const urlToSend = ref('');

const phoneDev = computed(() => store.status?.devices?.phone || null);
const showGpuCard = computed(() => Boolean(hw.value.gpu?.ok));
const showRgbCard = computed(() => Boolean(hw.value.rgb?.installed || hw.value.rgb?.ok));
const gpuProfiles = computed(() => (hw.value.gpu?.profiles?.length ? hw.value.gpu.profiles : []));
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
    const pid = w.pid ?? w.id;
    const res = await api('/api/pc/windows', 'POST', { action: 'focus', pid, title: w.title });
    toast(res.message || `Foco a ${w.process}`);
  } catch (err) { toast(`Error: ${err.message}`); }
}

async function closeWin(w) {
  try {
    const pid = w.pid ?? w.id;
    const res = await api('/api/pc/windows', 'POST', { action: 'close', pid, title: w.title });
    toast(res.message || 'Ventana cerrada');
    windows.value = windows.value.filter((x) => (x.pid ?? x.id) !== pid);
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
