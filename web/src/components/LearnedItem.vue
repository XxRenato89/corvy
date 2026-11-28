<template>
  <!-- Un dato aprendido: se lee, se corrige en el lugar o se olvida (menú de tres puntos). -->
  <li class="group flex items-start gap-3 py-2.5 pl-3 pr-1 rounded-lg hover:bg-muted transition-colors">
    <span class="mt-2 w-1.5 h-1.5 shrink-0 rounded-full bg-primary/70" aria-hidden="true"></span>
    <form v-if="editing" class="flex-1 flex flex-wrap gap-2" @submit.prevent="save">
      <label :for="id" class="sr-only">Corregir este dato</label>
      <input :id="id" ref="input" v-model="draft" maxlength="400" class="flex-1 min-w-48 min-h-9 px-3 rounded-md border border-primary bg-field text-foreground text-ui outline-none" @keydown.esc="editing = false">
      <Button size="sm" type="submit" :disabled="!draft.trim() || busy">Guardar</Button>
      <Button size="sm" variant="ghost" type="button" @click="editing = false">Cancelar</Button>
    </form>
    <template v-else>
      <span class="flex-1 min-w-0 pt-0.5 text-ui leading-relaxed break-words">{{ item.text }}</span>
      <KebabMenu :label="`Opciones: ${item.text}`" class="md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
        <template #default="{ close }">
          <button type="button" role="menuitem" :class="ITEM" :disabled="busy" @click="start(); close()"><Pencil class="size-4" aria-hidden="true" /> Corregir</button>
          <button type="button" role="menuitem" :class="ITEM + ' text-bad'" :disabled="busy" @click="emit('save', { kind, item, text: '' }); close()"><Trash2 class="size-4" aria-hidden="true" /> Olvidar</button>
        </template>
      </KebabMenu>
    </template>
  </li>
</template>

<script setup>
import { nextTick, ref } from 'vue';
import { Pencil, Trash2 } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';
import KebabMenu from '@/components/ui/KebabMenu.vue';

const ITEM = 'flex items-center gap-2.5 w-full min-h-9 px-2.5 rounded-md border-0 bg-transparent text-left text-[13px] text-foreground cursor-pointer hover:bg-muted disabled:opacity-40';
const props = defineProps({ item: { type: Object, required: true }, kind: { type: String, required: true }, busy: Boolean });
const emit = defineEmits(['save']);
const editing = ref(false);
const draft = ref('');
const input = ref(null);
const id = `li-${props.kind}-${props.item.line}`;

function start() { draft.value = props.item.text; editing.value = true; nextTick(() => input.value?.focus()); }
function save() { editing.value = false; emit('save', { kind: props.kind, item: props.item, text: draft.value }); }
</script>
