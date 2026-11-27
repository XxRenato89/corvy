<template>
  <TabsTrigger
    :value="value"
    :disabled="disabled"
    :class="cn(
      'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[13px] px-3.5 py-2 text-xs font-semibold cursor-pointer outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 select-none active:scale-[0.95] hover:text-foreground hover:bg-white/5 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:font-bold data-[state=active]:shadow-sm data-[state=active]:scale-[1.01]',
      props.class
    )"
  >
    <slot />
  </TabsTrigger>
</template>

<script setup>
import { TabsTrigger } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  value: { type: [String, Number], required: true },
  disabled: { type: Boolean, default: false },
  class: { type: [String, Array, Object], default: '' },
});
</script>
