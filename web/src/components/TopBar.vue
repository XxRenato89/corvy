<template>
  <!-- Cabecera móvil Expo (literalmente .phone-top de v1.html, oculta en escritorio) -->
  <header class="lg:hidden shrink-0 flex items-center justify-between gap-2 px-3 pt-[max(4px,var(--safe-top))] pb-1 bg-sidebar border-b border-border/70 z-30">
    <div class="flex items-center gap-2 min-w-0">
      <span
        class="w-2 h-2 rounded-full shrink-0"
        :class="store.status?.away ? 'bg-primary' : 'bg-ok'"
        aria-hidden="true"
      ></span>
      <div class="min-w-0">
        <PcSwitcher />
        <div class="block text-xs text-subtle tabular-nums truncate">
          {{ statusLine }}
        </div>
      </div>
    </div>

    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        class="size-11 rounded-lg border inline-flex items-center justify-center cursor-pointer"
        :class="store.tab === 'pantalla' ? 'border-primary bg-soft text-primary' : 'border-border bg-surface-2 text-foreground'"
        :aria-pressed="store.tab === 'pantalla'"
        aria-label="Ver y tocar la pantalla del PC"
        title="Pantalla del PC"
        @click="store.tab = 'pantalla'"
      ><MonitorSmartphone class="size-4.5" aria-hidden="true" /></button>
      <button
        type="button"
        class="size-11 rounded-lg border border-border bg-surface-2 text-foreground inline-flex items-center justify-center cursor-pointer"
        @click="onScanClick"
        aria-label="Escanear documento"
        title="Escáner"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M4 7V4h3" /><path d="M20 7V4h-3" /><path d="M4 17v3h3" /><path d="M20 17v3h-3" /><line x1="4" y1="12" x2="20" y2="12" />
        </svg>
      </button>
      <button
        type="button"
        class="size-11 rounded-lg border border-primary bg-primary text-primary-foreground inline-flex items-center justify-center cursor-pointer"
        @click="toggleVoiceNote()"
        aria-label="Grabar nota de voz con Whisper"
        title="Nota de voz"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        </svg>
      </button>
    </div>
  </header>
</template>

<script setup>
import { MonitorSmartphone } from 'lucide-vue-next';
import PcSwitcher from '@/components/PcSwitcher.vue';
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api, inApp, nativeSend, store, toggleVoiceNote } from '@/store';

const gpuTempC = ref(null);
let timer = null;

async function pollGpuTemp() {
  try {
    const d = await api('/api/gpu');
    if (d?.latest?.tempC != null) gpuTempC.value = Math.round(d.latest.tempC);
  } catch {}
}

const statusLine = computed(() => {
  const host = (location.hostname && location.hostname !== 'localhost')
    ? location.hostname
    : (store.status?.host || 'En línea');
  return gpuTempC.value != null ? `${host} · ${gpuTempC.value} °C` : `${host} · ${store.latencyMs ? `${store.latencyMs} ms` : 'OK'}`;
});

function onScanClick() {
  if (inApp) nativeSend({ type: 'scan' });
  else store.tab = 'hub';
}

onMounted(() => {
  pollGpuTemp();
  timer = setInterval(() => { if (!document.hidden) pollGpuTemp(); }, 8000);
});
onUnmounted(() => clearInterval(timer));
</script>
