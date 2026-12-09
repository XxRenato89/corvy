<template>
  <section v-if="loaded && (hasEmus || hasSites)" class="p-4 md:p-5 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-labelledby="devops-title">
    <div class="flex items-center justify-between gap-2">
      <button type="button" class="flex items-center gap-2.5 min-w-0 bg-transparent border-0 p-0 text-left cursor-pointer xl:cursor-default" @click="mobileOpen = !mobileOpen">
        <span class="grid place-items-center w-9 h-9 shrink-0 rounded-xl bg-soft-cool text-cool">
          <Smartphone class="size-4.5" aria-hidden="true" />
        </span>
        <div class="min-w-0">
          <h3 id="devops-title" class="m-0 font-display text-base font-medium tracking-[-0.01em] truncate">{{ cardTitle }}</h3>
          <p class="m-0 text-2xs text-muted-foreground">{{ cardSubtitle }}</p>
        </div>
      </button>
      <div class="flex items-center gap-1.5">
        <button
          v-if="hasSites"
          type="button"
          class="min-h-8 px-2.5 rounded-lg border border-border bg-surface text-2xs text-foreground cursor-pointer hover:border-border-strong"
          :disabled="checking"
          @click="checkNow"
        >{{ checking ? 'Revisando…' : 'Revisar webs' }}</button>
        <button
          type="button"
          class="xl:hidden min-h-8 px-2 rounded-lg border border-border bg-surface text-2xs text-muted-foreground cursor-pointer"
          :aria-expanded="mobileOpen"
          @click="mobileOpen = !mobileOpen"
        >{{ mobileOpen ? 'Ocultar' : 'Ver' }}</button>
      </div>
    </div>

    <div :class="mobileOpen ? 'flex flex-col gap-4' : 'hidden xl:flex xl:flex-col xl:gap-4'">

    <!-- Emuladores Android -->
    <div v-if="hasEmus" class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-muted-foreground">Emuladores ({{ emu.running.length }} activos)</span>
        <button
          type="button"
          class="min-h-7 px-2 rounded-md border text-2xs cursor-pointer"
          :class="freeRam ? 'border-primary bg-soft text-primary font-semibold' : 'border-border bg-transparent text-muted-foreground'"
          @click="freeRam = !freeRam"
        >{{ freeRam ? 'Cerrar Discord/Riot: Sí' : 'Cerrar Discord/Riot: No' }}</button>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="p in emu.profiles"
          :key="p.id"
          type="button"
          class="flex flex-col items-start gap-0.5 p-2.5 rounded-lg border border-border bg-surface text-left cursor-pointer hover:border-primary"
          @click="launchEmu(p.id)"
        >
          <span class="text-xs font-semibold text-foreground">{{ p.label }}</span>
          <span class="text-2xs text-muted-foreground">{{ p.note }}</span>
        </button>
      </div>
      <button
        v-if="emu.running.length"
        type="button"
        class="min-h-8 px-3 rounded-lg border border-border bg-surface text-xs text-muted-foreground cursor-pointer hover:text-foreground"
        @click="killEmus"
      >Detener emuladores (adb emu kill)</button>
    </div>

    <!-- Salud de Producción -->
    <div v-if="hasSites" class="flex flex-col gap-2" :class="hasEmus ? 'pt-3 border-t border-border' : ''">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-muted-foreground">Producción</span>
        <button
          type="button"
          class="min-h-7 px-2.5 rounded-md border text-2xs cursor-pointer"
          :class="health.keepWarm ? 'border-primary bg-soft text-primary font-semibold' : 'border-border bg-transparent text-muted-foreground'"
          @click="toggleWarm"
        >{{ health.keepWarm ? 'Modo demo: ON' : 'Modo demo: OFF' }}</button>
      </div>
      <div class="flex flex-col gap-1.5">
        <div v-for="s in health.sites" :key="s.id" class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface border border-border text-xs">
          <span class="flex items-center gap-2 min-w-0">
            <span class="w-2 h-2 rounded-full shrink-0" :class="s.up === true ? 'bg-[#22c55e]' : s.up === false ? 'bg-primary' : 'bg-muted-foreground/40'"></span>
            <span class="truncate font-medium">{{ s.name }}</span>
          </span>
          <span class="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
            {{ s.up === true ? `${s.ms} ms` : s.up === false ? (s.error || 'Caída') : 'Sin revisar' }}
          </span>
        </div>
      </div>
    </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api, toast } from '@/store';
import { Smartphone } from 'lucide-vue-next';

const loaded = ref(false);
const checking = ref(false);
const freeRam = ref(true);
const mobileOpen = ref(false);

const emu = reactive({ running: [], profiles: [] });
const health = reactive({ keepWarm: false, sites: [] });

const hasEmus = computed(() => emu.profiles.length > 0 || emu.running.length > 0);
const hasSites = computed(() => health.sites.length > 0);
const cardTitle = computed(() => (hasEmus.value && hasSites.value ? 'Emuladores y Producción' : hasEmus.value ? 'Emuladores Android' : 'Salud de Producción'));
const cardSubtitle = computed(() => (hasEmus.value && hasSites.value ? 'Emuladores locales · salud de sitios' : hasEmus.value ? 'Emuladores locales' : 'Monitoreo de sitios'));

async function refresh() {
  try {
    const [e, h] = await Promise.all([api('/api/emulators'), api('/api/prod-health')]);
    emu.running = e.running || [];
    emu.profiles = e.profiles || [];
    health.keepWarm = Boolean(h.keepWarm);
    health.sites = h.sites || [];
    loaded.value = true;
  } catch {}
}

async function launchEmu(avd) {
  try {
    const r = await api('/api/emulators', 'POST', { action: 'launch', avd, freeRam: freeRam.value });
    emu.running = r.running || [];
    toast(r.message || `Emulador ${avd} iniciado`);
  } catch (e) { toast(e.message); }
}

async function killEmus() {
  try {
    const r = await api('/api/emulators', 'POST', { action: 'kill' });
    emu.running = r.running || [];
    toast(r.message || 'Emuladores detenidos');
  } catch (e) { toast(e.message); }
}

async function checkNow() {
  checking.value = true;
  try {
    const r = await api('/api/prod-health', 'POST', { action: 'check' });
    health.sites = r.sites || [];
    toast('Revisión de producción lista');
  } catch (e) { toast(e.message); }
  finally { checking.value = false; }
}

async function toggleWarm() {
  try {
    const r = await api('/api/prod-health', 'POST', { action: 'toggle_keep_warm', keepWarm: !health.keepWarm });
    health.keepWarm = Boolean(r.keepWarm);
    toast(health.keepWarm ? 'Modo demo activado (keep-warm)' : 'Modo demo desactivado');
  } catch (e) { toast(e.message); }
}

onMounted(refresh);
</script>
