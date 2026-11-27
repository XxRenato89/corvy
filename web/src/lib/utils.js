import { clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Sin esto, tailwind-merge confunde text-ui con un color y lo borra al combinarlo con text-primary.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['3xs', '2xs', 'ui', 'md', 'h3', 'h2', 'h1', 'hero'],
      leading: ['heading'],
      tracking: ['heading', 'title']
    }
  }
});

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
