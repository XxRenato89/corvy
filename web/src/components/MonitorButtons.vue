<template>
  <button
    v-for="m in monitors"
    :key="m.id"
    type="button"
    :class="[btn, m.on === false ? 'border-primary bg-soft text-primary' : 'border-border text-foreground']"
    :disabled="!!busy"
    :aria-pressed="m.on === false"
    @click="toggle(m)"
  >
    <component :is="m.on === false ? Monitor : MonitorOff" v-if="icon" class="size-5" aria-hidden="true" />
    <span>{{ busy === m.id ? 'Cambiando…' : `${m.on === false ? 'Encender' : 'Apagar'} monitor ${m.id}` }}</span>
  </button>
</template>

<script setup>
import { onActivated, onMounted, ref } from 'vue';
import { Monitor, MonitorOff } from 'lucide-vue-next';
import { api, toast } from '@/store';

// icon: baldosa con ícono (Control); sin icon, botón de texto (Inicio).
defineProps({ btn: { type: String, default: '' }, icon: { type: Boolean, default: false } });

// Solo los monitores que el PC informa (/api/monitors): nada se asume antes de saberlo.
const monitors = ref([]);
const busy = ref(0);

async function refresh() {
  try {
    const r = await api('/api/monitors');
    if (r.monitors) monitors.value = r.monitors;
  } catch {}
}

async function toggle(m) {
  busy.value = m.id;
  try {
    const r = await api('/api/action', 'POST', { type: 'monitor', value: { id: m.id, on: m.on === false } });
    toast(r.message);
  } catch (e) {
    toast(e.message);
  } finally {
    await refresh();
    busy.value = 0;
  }
}

onMounted(refresh);
onActivated(refresh);
</script>
