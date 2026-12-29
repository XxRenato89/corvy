<template>
  <Content />
</template>

<script setup>
import { computed, h } from 'vue';
import { Copy } from 'lucide-vue-next';
import { parseBlocks } from '@/markdown';
import { copyToClipboard, toast } from '@/store';

const props = defineProps({
  text: { type: String, default: '' },
  streaming: { type: Boolean, default: false }
});

const blocks = computed(() => parseBlocks(props.text));

function inlineNode(node, key) {
  if (node.type === 'code') return h('code', { key, class: 'px-1.5 py-0.5 rounded-md bg-primary/10 text-primary font-mono text-[0.88em]' }, node.value);
  if (node.type === 'file') return h('span', { key, class: 'px-1.5 py-0.5 rounded-md bg-primary/10 text-primary font-mono text-[0.88em]' }, node.line ? `${node.name} · ${node.line}` : node.name);
  if (node.type === 'bold') return h('strong', { key, class: 'font-semibold' }, inline(node.children));
  if (node.type === 'italic') return h('em', { key }, inline(node.children));
  if (node.type === 'link') return h('a', { key, href: node.href, target: '_blank', rel: 'noopener noreferrer', class: 'text-primary underline underline-offset-2 break-all' }, node.label);
  return node.value;
}
const inline = (nodes) => nodes.map(inlineNode);

async function copyCode(value) {
  toast(await copyToClipboard(value) ? 'Código copiado' : 'No pude copiar');
}

const HEADING_CLASS = {
  1: 'text-lg font-semibold mt-1',
  2: 'text-md font-semibold mt-1',
  3: 'text-sm font-semibold mt-0.5',
  4: 'text-sm font-semibold text-muted-foreground'
};

function blockNode(block, key) {
  if (block.type === 'heading') return h(`h${block.level + 1}`, { key, class: `m-0 font-display ${HEADING_CLASS[block.level]}` }, inline(block.children));
  if (block.type === 'rule') return h('hr', { key, class: 'w-full border-0 border-t border-border my-1' });
  if (block.type === 'quote') return h('blockquote', { key, class: 'm-0 px-3.5 py-2 rounded-r-xl border-l-2 border-primary bg-primary/5 text-muted-foreground whitespace-pre-wrap' }, inline(block.children));
  if (block.type === 'ul' || block.type === 'ol') {
    const list = block.type === 'ul' ? 'list-disc' : 'list-decimal';
    return h(block.type, { key, start: block.type === 'ol' ? block.start : undefined, class: `m-0 pl-5 ${list} flex flex-col gap-1 marker:text-muted-foreground` },
      block.items.map((item, i) => h('li', { key: i, class: 'pl-0.5 whitespace-pre-wrap' }, inline(item))));
  }
  if (block.type === 'code') {
    return h('div', { key, class: 'min-w-0 rounded-xl border border-border bg-surface overflow-hidden' }, [
      h('div', { class: 'flex items-center justify-between gap-2 pl-3 pr-1 border-b border-border bg-surface-2/60 text-xs text-muted-foreground font-mono' }, [
        h('span', { class: 'truncate' }, block.lang || 'código'),
        h('button', {
          type: 'button',
          class: 'inline-flex shrink-0 items-center gap-1 min-h-11 px-2.5 rounded-lg bg-transparent border-0 text-subtle hover:text-foreground hover:bg-surface cursor-pointer',
          'aria-label': 'Copiar código',
          onClick: () => copyCode(block.value)
        }, [h(Copy, { class: 'size-3.5', 'aria-hidden': 'true' }), 'Copiar'])
      ]),
      h('pre', { tabindex: 0, 'aria-label': `Bloque de ${block.lang || 'código'}`, class: 'm-0 p-3 overflow-x-auto overscroll-x-contain font-mono text-sm leading-relaxed whitespace-pre [overflow-wrap:normal] focus-visible:-outline-offset-2' }, h('code', block.value))
    ]);
  }
  return h('p', { key, class: 'm-0 whitespace-pre-wrap' }, inline(block.children));
}

const Content = () => h('div', { class: ['min-w-0 flex flex-col gap-2.5', props.streaming && 'caret-md'] }, blocks.value.map(blockNode));
</script>
