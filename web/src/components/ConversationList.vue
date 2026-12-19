<template>
  <div class="flex flex-col flex-1 min-h-0">
    <div class="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <h2 class="m-0 font-display text-base font-semibold tracking-tight text-foreground">Conversaciones</h2>
        <p class="m-0 text-sm text-muted-foreground">{{ threads.length }} {{ threads.length === 1 ? 'chat' : 'chats' }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          class="size-11 shrink-0 grid place-items-center rounded-xl border-0 bg-primary text-primary-foreground cursor-pointer hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label="Nueva conversación"
          title="Nueva conversación"
          @click="$emit('create')"
        ><Plus class="size-4" aria-hidden="true" /></button>
        <button
          v-if="closable"
          type="button"
          autofocus
          class="size-11 shrink-0 grid place-items-center rounded-xl border-0 bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label="Cerrar conversaciones"
          title="Cerrar"
          @click="$emit('close')"
        ><X class="size-5" aria-hidden="true" /></button>
      </div>
    </div>
    <div class="px-3 pb-2">
      <label class="flex items-center gap-2 min-h-11 px-3 rounded-xl border border-border bg-field text-muted-foreground focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
        <Search class="size-3.5 shrink-0" aria-hidden="true" />
        <input
          v-model="query"
          type="search"
          placeholder="Buscar conversación…"
          aria-label="Buscar conversación"
          class="w-full min-w-0 bg-transparent border-0 outline-none text-foreground text-sm [&::-webkit-search-cancel-button]:hidden"
        >
        <button v-if="query" type="button" class="size-11 -mr-2 shrink-0 grid place-items-center rounded-lg border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-ring" aria-label="Limpiar búsqueda" @click="query = ''">
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </label>
    </div>

    <!-- Agrupadas por fecha, como en el menú lateral del diseño -->
    <div class="flex-1 min-h-0 overflow-y-auto px-2 pb-3 flex flex-col">
      <template v-for="g in groups" :key="g.label">
        <h3 class="m-0 px-2.5 pt-4 pb-2 text-sm font-semibold text-muted-foreground">{{ g.label }}</h3>
        <div
          v-for="c in g.items"
          :key="c.id"
          class="group relative mb-1 flex items-stretch rounded-xl border"
          :class="c.id === activeId ? 'border-primary/40 bg-soft' : 'border-transparent hover:bg-muted'"
        >
          <span v-if="c.id === activeId" class="absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-full bg-primary" aria-hidden="true"></span>
          <button
            type="button"
            class="flex-1 min-w-0 min-h-11 rounded-lg text-left pl-3 pr-1 py-2.5 bg-transparent border-0 text-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
            :aria-current="c.id === activeId ? 'true' : undefined"
            @click="$emit('select', c.id)"
          >
            <span class="flex items-center gap-1.5">
              <span v-if="counts(c.id).running" class="size-1.5 shrink-0 rounded-full bg-ok motion-safe:animate-pulse" role="img" aria-label="Trabajando"></span>
              <span class="text-sm truncate flex-1" :class="c.id === activeId ? 'font-semibold' : 'font-medium'">{{ c.title || 'Chat' }}</span>
            </span>
            <span class="block text-sm text-subtle truncate mt-0.5">
              <template v-if="counts(c.id).queued">{{ counts(c.id).queued }} en cola · </template>{{ c.preview || (c.count ? `${c.count} mensajes` : 'Sin mensajes todavía') }}
            </span>
            <span v-if="whenLabel(c.updatedAt)" class="block mt-1 text-sm text-muted-foreground tabular-nums">{{ whenLabel(c.updatedAt) }}</span>
          </button>
          <button
            type="button"
            class="shrink-0 self-center mr-1 min-h-11 inline-flex items-center justify-center rounded-lg border-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
            :class="confirming === c.id
              ? 'px-2 bg-destructive text-destructive-foreground text-sm font-semibold'
              : 'w-11 bg-transparent text-muted-foreground hover:text-bad hover:bg-surface'"
            :aria-label="confirming === c.id ? `Confirmar borrar ${c.title || 'conversación'}` : `Borrar ${c.title || 'conversación'}`"
            :title="confirming === c.id ? 'Toca de nuevo para borrar' : 'Borrar'"
            @click="askDelete(c.id)"
          >
            <template v-if="confirming === c.id">¿Borrar?</template>
            <Trash2 v-else class="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </template>
      <div v-if="!filtered.length" class="text-sm text-muted-foreground p-3">
        {{ query ? 'Sin coincidencias.' : 'Sin conversaciones aún.' }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { LOCALE } from '@/store';
import { computed, onUnmounted, ref } from 'vue';
import { Plus, Search, Trash2, X } from 'lucide-vue-next';

const props = defineProps({
  threads: { type: Array, default: () => [] },
  activeId: { type: String, default: '' },
  counts: { type: Function, required: true },
  // En el cajón del celular: la X va junto al botón de nuevo chat, no en una fila aparte.
  closable: { type: Boolean, default: false }
});
const emit = defineEmits(['create', 'select', 'delete', 'close']);

const query = ref('');
const confirming = ref('');
let confirmTimer = null;

const normalize = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const filtered = computed(() => {
  const q = normalize(query.value.trim());
  return q ? props.threads.filter((c) => normalize(`${c.title} ${c.preview}`).includes(q)) : props.threads;
});

const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 99 : Math.round((dayStart(new Date()) - dayStart(date)) / 86400000);
};
// Hoy · Ayer · Esta semana · Antes, en el orden en que llegan (las más recientes primero).
const groups = computed(() => {
  const out = [{ label: 'Hoy', items: [] }, { label: 'Ayer', items: [] }, { label: 'Esta semana', items: [] }, { label: 'Antes', items: [] }];
  for (const c of filtered.value) {
    const d = daysAgo(c.updatedAt);
    out[d <= 0 ? 0 : d === 1 ? 1 : d < 7 ? 2 : 3].items.push(c);
  }
  return out.filter((g) => g.items.length);
});

function whenLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = daysAgo(value);
  if (days <= 0) return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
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
