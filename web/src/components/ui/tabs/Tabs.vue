<template>
  <TabsRoot
    v-bind="props"
    :class="cn('flex flex-col gap-2', props.class)"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <slot />
  </TabsRoot>
</template>

<script setup>
import { TabsRoot } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  modelValue: { type: [String, Number], default: undefined },
  defaultValue: { type: [String, Number], default: undefined },
  orientation: { type: String, default: 'horizontal' },
  dir: { type: String, default: 'ltr' },
  activationMode: { type: String, default: 'automatic' },
  class: { type: [String, Array, Object], default: '' },
});

defineEmits(['update:modelValue']);
</script>
