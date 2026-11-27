<template>
  <!-- Un dato aprendido: se lee, se corrige en el lugar o se olvida. -->
  <li class="flex items-start gap-2 py-2.5">
    <form v-if="editing" class="flex-1 flex flex-wrap gap-2" @submit.prevent="save">
      <label :for="id" class="sr-only">Corregir este dato</label>
      <input :id="id" ref="input" v-model="draft" maxlength="400" class="flex-1 min-w-48 min-h-9 px-3 rounded-sm border border-primary bg-surface text-foreground text-ui" @keydown.esc="editing = false">
      <Button size="sm" type="submit" :disabled="!draft.trim() || busy">Guardar</Button>
      <Button size="sm" variant="ghost" type="button" @click="editing = false">Cancelar</Button>
    </form>
    <template v-else>
      <span class="flex-1 min-w-0 text-ui leading-relaxed break-words">{{ item.text }}</span>
      <Button size="sm" variant="ghost" :disabled="busy" :aria-label="`Corregir: ${item.text}`" @click="start">Corregir</Button>
      <Button size="sm" variant="ghost" :disabled="busy" :aria-label="`Olvidar: ${item.text}`" @click="emit('save', { kind, item, text: '' })">Olvidar</Button>
    </template>
  </li>
</template>

<script setup>
import { nextTick, ref } from 'vue';
import Button from '@/components/ui/Button.vue';

const props = defineProps({ item: { type: Object, required: true }, kind: { type: String, required: true }, busy: Boolean });
const emit = defineEmits(['save']);
const editing = ref(false);
const draft = ref('');
const input = ref(null);
const id = `li-${props.kind}-${props.item.line}`;

function start() { draft.value = props.item.text; editing.value = true; nextTick(() => input.value?.focus()); }
function save() { editing.value = false; emit('save', { kind: props.kind, item: props.item, text: draft.value }); }
</script>
