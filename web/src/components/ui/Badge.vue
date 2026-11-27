<template>
  <span :class="cn(badgeVariants({ variant }), props.class)">
    <slot />
  </span>
</template>

<script setup>
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-sm text-xs font-semibold whitespace-nowrap border transition-colors',
  {
    variants: {
      variant: {
        default: 'px-2.5 py-0.5 bg-secondary text-secondary-foreground border-border',
        accent: 'px-2.5 py-0.5 bg-primary text-primary-foreground border-transparent',
        secondary: 'px-2.5 py-0.5 bg-white/[0.06] text-muted-foreground border-border',
        success: 'px-2.5 py-0.5 bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        warning: 'px-2.5 py-0.5 bg-amber-500/15 text-amber-300 border-amber-500/30',
        destructive: 'px-2.5 py-0.5 bg-red-500/15 text-red-300 border-red-500/30',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

const props = defineProps({
  variant: { type: String, default: 'default' },
  class: { type: [String, Array, Object], default: '' },
});
</script>
