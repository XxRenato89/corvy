<template>
  <component :is="as" :class="cn(cardVariants({ tone }), props.class)">
    <slot />
  </component>
</template>

<script setup>
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const cardVariants = cva(
  'relative overflow-hidden rounded-lg p-5 border border-border transition-colors duration-150',
  {
    variants: {
      tone: {
        default: 'bg-surface-2 text-foreground',
        c1: 'card-c1 bg-surface-2 text-secondary-foreground border-border',
        c2: 'card-c2 bg-primary text-primary-foreground border-transparent',
        c3: 'card-c3 bg-surface-2 text-tertiary-foreground border-border',
        interactive: 'bg-surface-2 text-foreground hover:border-border-strong cursor-pointer active:scale-[0.995]',
      },
    },
    defaultVariants: {
      tone: 'default',
    },
  }
);

const props = defineProps({
  as: { type: String, default: 'div' },
  tone: { type: String, default: 'default' },
  class: { type: [String, Array, Object], default: '' },
});
</script>
