<template>
  <button
    v-for="m in monitors"
    :key="m.id"
    type="button"
    :class="[btn, m.on === false ? 'border-primary bg-soft text-primary' : 'border-border text-foreground']"
    :disabled="!!busy"
    :aria-pressed="m.on === false"
    @click="toggle(m)"
  >{{ busy === m.id ? 'Cambiando…' : `${m.on === false ? 'Encender' : 'Apagar'} monitor ${m.id}` }}</button>
</template>

<script setup>
import { onActivated, onMounted, ref } from 'vue';
import { api, toast } from '@/store';

defineProps({ btn: { type: String, default: '' } });

const monitors = ref([{ id: 1, on: true }, { id: 2, on: true }]);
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
