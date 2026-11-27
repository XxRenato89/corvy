<template>
  <input
    v-bind="$attrs"
    :value="modelValue"
    @input="$emit('update:modelValue', $event.target.type === 'number' ? ($event.target.value === '' ? '' : Number($event.target.value)) : $event.target.value)"
    :class="cn('w-full bg-surface-2 border border-border rounded-sm px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-colors duration-150 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50', props.class)"
  >
</template>

<script setup>
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  class: { type: [String, Array, Object], default: '' },
});
defineEmits(['update:modelValue']);
</script>
