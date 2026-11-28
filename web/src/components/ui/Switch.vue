<template>
  <SwitchRoot
    :model-value="modelValue"
    :aria-label="ariaLabel"
    @update:model-value="$emit('update:modelValue', $event)"
    :class="cn('peer inline-flex h-7.5 w-13 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent p-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring', modelValue ? 'bg-primary' : 'bg-border-strong border border-hairline', props.class)"
  >
    <SwitchThumb
      :class="cn('pointer-events-none block h-6 w-6 rounded-full shadow-md transition-transform', modelValue ? 'translate-x-5.5 bg-primary-foreground' : 'translate-x-0 bg-secondary-foreground')"
    />
  </SwitchRoot>
</template>

<script setup>
import { SwitchRoot, SwitchThumb } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  ariaLabel: { type: String, default: '' },
  class: { type: [String, Array, Object], default: '' },
});
defineEmits(['update:modelValue']);
</script>
