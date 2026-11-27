<template>
  <TabsContent
    :value="value"
    :force-mount="forceMount"
    :class="cn(
      'outline-none focus-visible:ring-2 focus-visible:ring-ring transition-all duration-200 animate-in fade-in-50 slide-in-from-bottom-1',
      props.class
    )"
  >
    <slot />
  </TabsContent>
</template>

<script setup>
import { TabsContent } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  value: { type: [String, Number], required: true },
  forceMount: { type: Boolean, default: false },
  class: { type: [String, Array, Object], default: '' },
});
</script>
