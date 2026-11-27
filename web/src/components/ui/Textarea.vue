<template>
  <textarea
    v-bind="$attrs"
    :value="modelValue"
    @input="$emit('update:modelValue', $event.target.value)"
    :class="cn('w-full bg-black/30 border border-input rounded-[14px] px-3.5 py-2 text-ui text-foreground placeholder:text-muted-foreground outline-none transition-all duration-200 focus:border-ring focus:ring-2 focus:ring-ring/25 focus:bg-black/45 disabled:opacity-50 resize-y', props.class)"
  ></textarea>
</template>

<script setup>
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });
const props = defineProps({
  modelValue: { type: String, default: '' },
  class: { type: [String, Array, Object], default: '' },
});
defineEmits(['update:modelValue']);
</script>
