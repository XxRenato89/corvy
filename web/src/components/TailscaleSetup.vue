<template>
  <section class="mb-3.5" aria-labelledby="ts-title">
    <div id="ts-title" class="text-xs muted mb-1.5">Conectar el teléfono desde cualquier lugar (Tailscale)</div>

    <p v-if="!s" class="m-0 text-xs muted">Revisando Tailscale…</p>

    <p v-else-if="done" class="m-0 text-xs">
      Listo: este PC está en tu red privada como <span class="font-mono">{{ s.name || s.ip }}</span>
      y {{ s.phones.length === 1 ? 'tu teléfono' : `${s.phones.length} teléfonos` }} también.
      Escanea el QR de abajo con el teléfono.
    </p>

    <ol v-else class="m-0 pl-4 flex flex-col gap-2 text-xs">
      <li :class="s.installed ? 'muted line-through' : ''">
        Instala Tailscale en este PC. Es gratis y crea una red privada solo entre tus equipos.
        <Button v-if="!s.installed" size="sm" class="mt-1.5" :disabled="busy" @click="act('install')">
          {{ busy === 'install' ? 'Instalando… (Windows puede pedir permiso)' : 'Instalar ahora' }}
        </Button>
      </li>
      <li :class="s.state === 'Running' ? 'muted line-through' : ''">
        Inicia sesión en Tailscale con tu cuenta de Google, Microsoft o GitHub. Se abre una página; vuelve aquí cuando termines.
        <Button v-if="s.installed && s.state !== 'Running'" size="sm" class="mt-1.5" :disabled="busy" @click="act('login')">
          {{ busy === 'login' ? 'Abriendo…' : 'Iniciar sesión' }}
        </Button>
      </li>
      <li :class="s.phones.length ? 'muted line-through' : ''">
        En el teléfono instala la app Tailscale
        (<a href="https://play.google.com/store/apps/details?id=com.tailscale.ipn" target="_blank" rel="noopener noreferrer" class="underline">Android</a>,
        <a href="https://apps.apple.com/app/tailscale/id1470499037" target="_blank" rel="noopener noreferrer" class="underline">iPhone</a>)
        y entra con la MISMA cuenta. Déjala activada.
      </li>
      <li>Escanea el QR de abajo con el teléfono.</li>
    </ol>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api, toast } from '@/store';
import Button from '@/components/ui/Button.vue';

const emit = defineEmits(['ready']);
const s = ref(null);
const busy = ref('');
let timer = null;

const done = computed(() => s.value?.state === 'Running' && s.value.phones.length > 0);

async function load() {
  try {
    s.value = await api('/api/tailscale');
    if (s.value.state === 'Running') emit('ready');
    if (done.value) clearInterval(timer);
  } catch {}
}

async function act(action) {
  busy.value = action;
  try {
    const r = await api('/api/tailscale', 'POST', { action });
    if (r.authUrl) window.open(r.authUrl, '_blank', 'noopener');
    if (r.message) toast(r.message);
  } catch (e) {
    toast(e.message);
  } finally {
    busy.value = '';
    load();
  }
}

onMounted(() => {
  load();
  // Mientras el usuario sigue los pasos, se revisa solo cada 4 s.
  timer = setInterval(load, 4000);
});
onUnmounted(() => clearInterval(timer));
</script>
