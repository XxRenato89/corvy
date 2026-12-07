<template>
  <div ref="rootEl" class="relative" :class="props.class">
    <button
      type="button"
      :id="id"
      :aria-label="ariaLabel"
      :aria-expanded="open"
      :disabled="disabled"
      class="flex items-center justify-between gap-2 w-full px-3 rounded-lg border bg-field text-left text-foreground cursor-pointer transition-colors hover:border-border-strong focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-default"
      :class="[compact ? 'min-h-8 text-xs' : 'min-h-10 text-ui', open ? 'border-primary' : 'border-border']"
      @click="open = !open"
    >
      <span class="truncate">{{ activeLabel }}</span>
      <ChevronDown class="size-3.5 shrink-0 text-muted-foreground transition-transform" :class="open ? 'rotate-180 text-primary' : ''" aria-hidden="true" />
    </button>

    <div
      v-if="open"
      role="listbox"
      class="absolute left-0 right-0 mt-1.5 z-40 max-h-56 overflow-y-auto p-1 rounded-lg border border-border-strong bg-surface shadow-xl flex flex-col gap-0.5"
    >
      <button
        v-for="opt in normalized"
        :key="String(opt.value)"
        type="button"
        role="option"
        :aria-selected="opt.value === modelValue"
        class="flex items-center justify-between gap-2 w-full px-2.5 py-2 rounded-md border-0 text-left cursor-pointer transition-colors"
        :class="[
          compact ? 'text-xs' : 'text-ui',
          opt.value === modelValue
            ? 'bg-soft text-primary font-semibold'
            : 'bg-transparent text-foreground hover:bg-muted'
        ]"
        @click="pick(opt.value)"
      >
        <span class="truncate">{{ opt.label }}</span>
        <Check v-if="opt.value === modelValue" class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, default: () => [] },
  placeholder: { type: String, default: 'Seleccionar…' },
  id: { type: String, default: undefined },
  ariaLabel: { type: String, default: undefined },
  compact: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  class: { type: [String, Array, Object], default: '' }
});

const emit = defineEmits(['update:modelValue']);
const open = ref(false);
const rootEl = ref(null);

const normalized = computed(() =>
  props.options.map((o) => (typeof o === 'object' && o !== null ? { value: o.value, label: o.label ?? String(o.value) } : { value: o, label: String(o) }))
);

const activeLabel = computed(() => {
  const hit = normalized.value.find((o) => o.value === props.modelValue);
  return hit ? hit.label : props.placeholder;
});

function pick(val) {
  emit('update:modelValue', val);
  open.value = false;
}

function onDocClick(ev) {
  if (open.value && rootEl.value && !rootEl.value.contains(ev.target)) open.value = false;
}
function onKey(ev) {
  if (open.value && ev.key === 'Escape') open.value = false;
}

onMounted(() => {
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
});
onUnmounted(() => {
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onKey);
});
</script>
