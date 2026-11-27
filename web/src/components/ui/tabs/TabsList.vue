<template>
  <TabsList
    :class="cn(
      'relative inline-flex items-center gap-1 rounded-2xl bg-black/30 p-1 text-muted-foreground border border-white/10 backdrop-blur-xs select-none',
      props.class
    )"
  >
    <slot />
  </TabsList>
</template>

<script setup>
import { TabsList } from 'reka-ui';
import { cn } from '@/lib/utils';

const props = defineProps({
  class: { type: [String, Array, Object], default: '' },
});
</script>
