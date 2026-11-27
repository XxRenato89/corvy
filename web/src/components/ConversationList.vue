<template>
  <div class="flex flex-col flex-1 min-h-0">
    <div class="px-3 py-2 border-b border-border flex items-center justify-between gap-2">
      <span class="text-sm font-semibold text-foreground">Conversaciones</span>
      <Button size="iconSm" type="button" aria-label="Nueva conversación" title="Nueva conversación" @click="$emit('create')">
        <Plus class="size-4" aria-hidden="true" />
      </Button>
    </div>
    <div class="px-2.5 pt-2.5 pb-1">
      <div class="relative flex items-center">
        <Search class="absolute left-2.5 size-3.5 text-muted-foreground pointer-events-none" aria-hidden="true" />
        <input
          v-model="query"
          type="search"
          placeholder="Buscar conversación…"
          aria-label="Buscar conversación"
          class="w-full min-h-9 pl-8 pr-8 rounded-sm border border-border bg-background text-foreground text-xs focus:border-primary outline-none [&::-webkit-search-cancel-button]:hidden"
        >
        <button
          v-if="query"
          type="button"
          class="absolute right-1 size-7 rounded-sm inline-flex items-center justify-center text-muted-foreground hover:text-foreground bg-transparent border-0 cursor-pointer"
          aria-label="Limpiar búsqueda"
          @click="query = ''"
        >
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
    <div class="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-0.5">
      <div
        v-for="c in filtered"
        :key="c.id"
        class="group relative flex items-stretch rounded-sm border"
        :class="c.id === activeId ? 'bg-soft border-primary/50' : 'border-transparent hover:bg-surface'"
      >
        <button
          type="button"
          class="flex-1 min-w-0 text-left pl-2.5 pr-1 py-2 bg-transparent border-0 text-foreground cursor-pointer"
          :aria-current="c.id === activeId ? 'true' : undefined"
          @click="$emit('select', c.id)"
        >
          <span class="flex items-center gap-1.5">
            <span
              v-if="counts(c.id).running"
              class="size-2 shrink-0 rounded-full bg-primary animate-pulse"
              role="img"
              aria-label="Trabajando"
            ></span>
            <span class="text-xs font-semibold truncate flex-1">{{ c.title || 'Chat' }}</span>
            <span class="shrink-0 text-3xs text-muted-foreground tabular-nums">{{ whenLabel(c.updatedAt) }}</span>
          </span>
          <span class="block text-2xs text-muted-foreground truncate mt-0.5">
            <template v-if="counts(c.id).queued">{{ counts(c.id).queued }} en cola · </template>{{ c.preview || `${c.count || 0} mensajes` }}
          </span>
        </button>
        <button
          type="button"
          class="shrink-0 self-center mr-1 h-8 inline-flex items-center justify-center rounded-sm border-0 cursor-pointer transition-opacity"
          :class="confirming === c.id
            ? 'px-2 bg-bad text-background text-2xs font-semibold opacity-100'
            : 'w-8 bg-transparent text-muted-foreground hover:text-bad md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'"
          :aria-label="confirming === c.id ? `Confirmar borrar ${c.title || 'conversación'}` : `Borrar ${c.title || 'conversación'}`"
          :title="confirming === c.id ? 'Toca de nuevo para borrar' : 'Borrar'"
          @click="askDelete(c.id)"
        >
          <template v-if="confirming === c.id">¿Borrar?</template>
          <Trash2 v-else class="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <div v-if="!filtered.length" class="text-xs text-muted-foreground p-2.5">
        {{ query ? 'Sin coincidencias.' : 'Sin conversaciones aún.' }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { LOCALE } from '@/store';
import { computed, onUnmounted, ref } from 'vue';
import { Plus, Search, Trash2, X } from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';

const props = defineProps({
  threads: { type: Array, default: () => [] },
  activeId: { type: String, default: '' },
  counts: { type: Function, required: true }
});
const emit = defineEmits(['create', 'select', 'delete']);

const query = ref('');
const confirming = ref('');
let confirmTimer = null;

const normalize = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const filtered = computed(() => {
  const q = normalize(query.value.trim());
  return q ? props.threads.filter((c) => normalize(`${c.title} ${c.preview}`).includes(q)) : props.threads;
});

function whenLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(date)) / 86400000);
  if (days === 0) return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (days === 1) return 'Ayer';
  return date.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
}

// Borrar no se puede deshacer: pide un segundo toque.
function askDelete(id) {
  clearTimeout(confirmTimer);
  if (confirming.value === id) {
    confirming.value = '';
    emit('delete', id);
    return;
  }
  confirming.value = id;
  confirmTimer = setTimeout(() => { confirming.value = ''; }, 4000);
}

onUnmounted(() => clearTimeout(confirmTimer));
</script>
