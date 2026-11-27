<template>
  <select
    v-bind="$attrs"
    :value="modelValue"
    @change="$emit('update:modelValue', $event.target.value)"
    :class="cn('w-full bg-black/30 border border-input rounded-[14px] px-3 py-2 text-ui text-foreground outline-none transition-colors focus:border-ring [&_option]:bg-option [&_option]:text-ink-light [&_optgroup]:bg-option [&_optgroup]:text-ink-light', props.class)"
  >
    <slot />
  </select>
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
