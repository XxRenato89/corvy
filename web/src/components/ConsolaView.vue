<template>
  <div class="flex flex-col gap-2 @xl/panel:gap-4 flex-1 min-h-0 min-w-0 [@media(max-height:440px)]:min-h-72">
    <!-- Subnavegación móvil (.m-subnav de v1.html) -->
    <div class="lg:hidden flex flex-wrap gap-1.5 shrink-0">
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'hub'"
      >Hub</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'cuota'"
      >Uso de IA</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-primary bg-soft text-primary text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="store.tab = 'consola'"
      >Consola</button>
      <button
        type="button"
        class="min-h-8 px-3 rounded-sm border border-border bg-surface text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
        @click="openMobileModal()"
      >Conexión</button>
    </div>

    <!-- Cabecera y selector de shell -->
    <div class="flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div class="min-w-0 max-w-full">
        <h2 class="m-0 font-display headline text-h2 md:text-[36px]">
          Consola <em>del PC</em>
        </h2>
        <div class="text-xs font-mono tabular-nums text-muted-foreground truncate mt-0.5">{{ cwd }}</div>
      </div>
      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          v-for="s in shells"
          :key="s.id"
          type="button"
          class="min-h-8.5 px-3 rounded-sm border text-xs font-medium cursor-pointer"
          :class="shell === s.id
            ? 'border-primary bg-soft text-foreground font-semibold'
            : 'border-border bg-surface md:bg-surface-2 text-subtle'"
          @click="setShell(s.id)"
        >{{ s.label }}</button>
      </div>
    </div>

    <!-- Salida de terminal -->
    <div
      ref="outEl"
      role="log"
      class="flex-1 min-h-0 min-w-0 p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg font-mono tabular-nums text-sm leading-[1.65] whitespace-pre-wrap overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
    >{{ output }}</div>

    <!-- Atajos rápidos -->
    <div class="flex gap-1.5 overflow-x-auto shrink-0">
      <button type="button" class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface md:bg-surface-2 font-mono tabular-nums text-xs cursor-pointer" @click="runPreset('git status')">git status</button>
      <button type="button" class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface md:bg-surface-2 font-mono tabular-nums text-xs cursor-pointer" @click="runPreset('cd ..')">cd ..</button>
      <button type="button" class="min-h-7.5 px-2.5 rounded-sm border border-border bg-surface md:bg-surface-2 text-xs cursor-pointer" @click="output = ''">Limpiar salida</button>
    </div>

    <!-- Entrada de comando -->
    <form class="flex items-center gap-2 shrink-0" @submit.prevent="exec">
      <div class="relative flex-1 min-w-0 flex items-center min-h-10.5 px-3 rounded-sm bg-background border border-border focus-within:border-primary font-mono tabular-nums text-ui">
        <span class="text-primary font-semibold mr-2 shrink-0">{{ promptLabel }}</span>
        <input
          ref="inpEl"
          v-model="cmd"
          @keydown="onKey"
          type="text"
          class="flex-1 min-w-0 bg-transparent border-0 outline-none text-foreground pr-7"
          placeholder="Escribe un comando…"
          aria-label="Comando"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
        >
        <button
          v-if="cmd"
          type="button"
          class="absolute right-1.5 w-6 h-6 rounded-xs border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer"
          @click="cmd = ''; inpEl?.focus()"
        >×</button>
      </div>
      <button
        type="submit"
        class="shrink-0 min-h-10.5 px-3 md:px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
      >Ejecutar</button>
    </form>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { api, openMobileModal, store } from '@/store';

const shells = [
  { id: 'powershell', label: 'PowerShell', prompt: 'PS >' },
  { id: 'cmd', label: 'CMD', prompt: 'CMD >' },
  { id: 'bash', label: 'Git Bash', prompt: '$' },
  { id: 'wsl', label: 'WSL Linux', prompt: 'wsl $' }
];
const shell = ref('powershell');
const cwd = ref('C:\\');
const cmd = ref('');
const output = ref('Consola lista. Elige el shell y escribe.');
const history = ref([]);
const histIdx = ref(-1);
const outEl = ref(null);
const inpEl = ref(null);

const promptLabel = computed(() => shells.find((s) => s.id === shell.value)?.prompt || '>');
function setShell(id) { shell.value = id; inpEl.value?.focus(); }
function runPreset(text) { cmd.value = text; exec(); }
function onKey(e) {
  if (e.key === 'ArrowUp' && history.value.length) {
    histIdx.value = Math.min(history.value.length - 1, histIdx.value + 1);
    cmd.value = history.value[histIdx.value];
    e.preventDefault();
  } else if (e.key === 'ArrowDown') {
    histIdx.value = Math.max(-1, histIdx.value - 1);
    cmd.value = histIdx.value === -1 ? '' : history.value[histIdx.value];
    e.preventDefault();
  }
}

async function exec() {
  const c = cmd.value.trim();
  if (!c) return;
  history.value.unshift(c);
  histIdx.value = -1;
  cmd.value = '';
  output.value += `\n\n[${shell.value}] ${c}\n`;
  await nextTick();
  if (outEl.value) outEl.value.scrollTop = outEl.value.scrollHeight;
  try {
    const res = await api('/api/shell', 'POST', { shell: shell.value, command: c, cwd: cwd.value });
    if (res.cwd) cwd.value = res.cwd;
    output.value += [res.stdout, res.stderr].filter(Boolean).join('\n') || `(OK · ${res.durationMs}ms)`;
  } catch (err) { output.value += `Error: ${err.message}`; }
  await nextTick();
  if (outEl.value) outEl.value.scrollTop = outEl.value.scrollHeight;
}

onMounted(() => { if (store.projectsDir) cwd.value = store.projectsDir; });
</script>
