<template>
  <Primitive
    :as="as"
    :as-child="asChild"
    :class="cn(buttonVariants({ variant, size }), props.class)"
  >
    <slot />
  </Primitive>
</template>

<script setup>
import { Primitive } from 'reka-ui';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold transition-all duration-200 cursor-pointer disabled:pointer-events-none disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] active:duration-75 select-none shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:brightness-105 rounded-sm',
        secondary: 'bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-sm',
        col3: 'bg-tertiary text-tertiary-foreground hover:brightness-110 rounded-sm',
        destructive: 'bg-red-500/15 text-red-300 border border-red-500/35 hover:bg-red-500/25 rounded-sm',
        outline: 'bg-transparent text-foreground border border-border hover:bg-surface-2 hover:border-border-strong rounded-sm',
        ghost: 'bg-transparent text-foreground hover:bg-white/[0.06] hover:text-primary rounded-sm',
        chip: 'bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-sm',
        chipActive: 'bg-primary text-primary-foreground border border-primary rounded-sm',
      },
      size: {
        default: 'min-h-10 px-4 py-2 text-ui',
        sm: 'h-8 px-3 text-xs',
        lg: 'min-h-12 px-5 text-sm',
        chip: 'px-3.5 py-2 text-ui font-semibold',
        icon: 'h-10 w-10 p-0',
        iconSm: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

const props = defineProps({
  as: { type: [String, Object], default: 'button' },
  asChild: { type: Boolean, default: false },
  variant: { type: String, default: 'default' },
  size: { type: String, default: 'default' },
  class: { type: [String, Array, Object], default: '' },
});
</script>
