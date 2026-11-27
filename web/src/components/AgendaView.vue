<template>
  <div class="flex flex-col gap-3.5 md:gap-5">
    <!-- Cabecera (.screen-head Console) -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="text-xs text-muted-foreground">Google Calendar, Inacap y Tareas</div>
        <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
          Agenda & Calendario
        </h2>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="min-h-9.5 px-3.5 rounded-sm border border-border bg-surface md:bg-surface-2 text-foreground text-ui font-medium cursor-pointer"
          :disabled="loading"
          @click="loadAgenda(true)"
        >
          {{ loading ? 'Cargando…' : 'Actualizar' }}
        </button>
        <button
          type="button"
          class="min-h-9.5 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
          @click="openAddModal = true"
        >
          Nuevo evento
        </button>
      </div>
    </div>

    <!-- Grid superior Console: Calendario (Lu Ma Mi Ju Vi Sá Do) + Próximo compromiso -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-4">
      <!-- Calendario mensual Console -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h3 class="m-0 text-md md:text-base font-semibold lowercase">{{ calMonthLabel }}</h3>
          <div class="flex items-center gap-1">
            <button type="button" class="min-h-7 px-2 rounded-sm border border-border bg-background text-xs font-mono tabular-nums cursor-pointer" @click="shiftMonth(-1)">‹</button>
            <button type="button" class="min-h-7 px-2.5 rounded-sm border border-border bg-background text-xs cursor-pointer" @click="resetMonth">Hoy</button>
            <button type="button" class="min-h-7 px-2 rounded-sm border border-border bg-background text-xs font-mono tabular-nums cursor-pointer" @click="shiftMonth(1)">›</button>
          </div>
        </div>

        <div class="grid grid-cols-7 gap-1.5 text-center text-xs text-muted-foreground font-medium pb-1.5">
          <div v-for="d in ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do']" :key="d">{{ d }}</div>
        </div>

        <div class="grid grid-cols-7 gap-1.5 text-center text-ui">
          <button
            v-for="cell in calendarCells"
            :key="cell.key"
            type="button"
            class="min-h-8.5 flex flex-col items-center justify-center rounded-sm tabular-nums cursor-pointer transition-colors"
            :class="[
              cell.outside ? 'opacity-30' : '',
              cell.isToday
                ? 'bg-primary text-primary-foreground font-semibold border border-primary'
                : selectedDayKey === cell.dateKey
                  ? 'bg-soft border border-primary text-foreground font-semibold'
                  : cell.count
                    ? 'bg-transparent border border-cool text-foreground'
                    : 'bg-transparent border border-transparent text-foreground hover:bg-background'
            ]"
            @click="selectedDayKey = selectedDayKey === cell.dateKey ? '' : cell.dateKey"
          >
            <span>{{ cell.day }}</span>
          </button>
        </div>
      </div>

      <!-- Próximo compromiso Hero -->
      <div class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg flex flex-col justify-between gap-3">
        <div class="flex items-center justify-between gap-3">
          <h3 class="m-0 text-md md:text-base font-semibold">Próximo compromiso</h3>
          <span v-if="nextEvent" class="tabular-nums text-ui font-semibold text-primary">
            {{ countdownLabel(nextEvent) }}
          </span>
        </div>

        <template v-if="nextEvent">
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-2">
              <span class="text-2xs font-semibold tabular-nums px-2 py-0.5 rounded-full bg-soft-cool text-cool">
                {{ nextEvent.badge }}
              </span>
              <span v-if="nextEvent.course" class="text-xs text-muted-foreground truncate">{{ nextEvent.course }}</span>
            </div>
            <div class="text-lg font-semibold leading-snug mt-1">{{ nextEvent.title }}</div>
            <div class="text-ui text-muted-foreground tabular-nums">
              {{ formatEventTime(nextEvent) }}{{ nextEvent.location ? ` · ${nextEvent.location}` : '' }}
            </div>
          </div>

          <div class="flex items-center gap-2 pt-2 border-t border-border">
            <a
              v-if="nextEvent.link"
              :href="nextEvent.link"
              target="_blank"
              class="min-h-9 px-3.5 rounded-sm border border-border bg-surface-2 md:bg-background text-foreground text-ui font-medium inline-flex items-center no-underline"
            >Abrir enlace</a>
            <button
              v-if="nextEvent.source === 'tasks'"
              type="button"
              class="min-h-9 px-3.5 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer"
              @click="markDone(nextEvent)"
            >Completar tarea</button>
          </div>
        </template>
        <div v-else class="text-ui text-muted-foreground my-auto">
          No hay compromisos próximos en Google Calendar ni evaluaciones en Inacap.
        </div>
      </div>
    </div>

    <!-- Filtros por origen (Todos, Google Calendar, Inacap, Tareas) -->
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <div class="flex gap-1.5 overflow-x-auto pb-0.5">
        <button
          v-for="f in filters"
          :key="f.id"
          type="button"
          class="min-h-8.5 px-3 rounded-sm border text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
          :class="activeFilter === f.id
            ? 'border-primary bg-soft text-primary font-semibold'
            : 'border-border bg-surface md:bg-surface-2 text-subtle'"
          @click="activeFilter = f.id"
        >
          <span>{{ f.label }}</span>
          <span class="font-mono tabular-nums text-2xs opacity-80">{{ f.count }}</span>
        </button>
      </div>
      <button
        v-if="selectedDayKey"
        type="button"
        class="min-h-8 px-3 rounded-sm border border-primary bg-soft text-foreground text-xs tabular-nums cursor-pointer"
        @click="selectedDayKey = ''"
      >
        Día {{ selectedDayKey }} ×
      </button>
    </div>

    <!-- Lista cronológica de compromisos agrupados por fecha -->
    <div v-if="groupedEvents.length" class="flex flex-col gap-3.5">
      <section
        v-for="group in groupedEvents"
        :key="group.dateKey"
        class="p-3.5 md:p-5 bg-surface md:bg-surface-2 text-foreground border border-border rounded-lg"
      >
        <div class="flex items-center justify-between gap-3 mb-2.5 pb-2 border-b border-border">
          <strong class="text-sm md:text-md font-semibold first-letter:uppercase">{{ group.dateLabel }}</strong>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">
            {{ group.items.length }} {{ group.items.length === 1 ? 'evento' : 'eventos' }}
          </span>
        </div>

        <div class="flex flex-col">
          <div
            v-for="item in group.items"
            :key="item.id"
            class="flex items-center justify-between gap-3 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
            :class="item.isDone ? 'opacity-50' : ''"
          >
            <div class="flex items-start gap-2.5 min-w-0 flex-1">
              <button
                v-if="item.source === 'tasks'"
                type="button"
                class="mt-0.5 w-4 h-4 rounded-xs border border-primary shrink-0 cursor-pointer bg-transparent"
                :class="item.isDone ? 'bg-primary' : ''"
                @click="markDone(item)"
              ></button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-sm font-medium truncate">{{ item.title }}</span>
                  <span class="text-2xs font-semibold tabular-nums px-2 py-0.5 rounded-full bg-background text-muted-foreground">
                    {{ item.badge }}
                  </span>
                </div>
                <div class="text-xs text-muted-foreground tabular-nums mt-0.5">
                  {{ formatEventTime(item) }}
                  <span v-if="item.location"> · {{ item.location }}</span>
                  <span v-if="item.course" class="text-primary"> · {{ item.course }}</span>
                </div>
                <p v-if="item.description" class="m-0 mt-1 text-xs text-muted-foreground line-clamp-2">
                  {{ item.description }}
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <span
                v-if="item.daysLeft != null"
                class="font-mono tabular-nums text-xs"
                :class="item.daysLeft <= 1 ? 'text-primary font-semibold' : 'text-cool'"
              >
                {{ item.daysLeft === 0 ? 'Hoy' : item.daysLeft === 1 ? 'Mañana' : `${item.daysLeft}d` }}
              </span>
              <a
                v-if="item.link"
                :href="item.link"
                target="_blank"
                class="min-h-7.5 px-2.5 rounded-sm border border-border bg-background text-foreground text-xs inline-flex items-center no-underline"
              >Abrir</a>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div v-else class="p-6 bg-surface md:bg-surface-2 border border-border rounded-lg text-center flex flex-col items-center gap-2">
      <div class="text-md font-semibold">Sin eventos pendientes</div>
      <p class="m-0 text-ui text-muted-foreground">
        {{ activeFilter === 'all' ? 'No hay compromisos próximos en Google Calendar ni evaluaciones de Inacap.' : 'No hay elementos con este filtro.' }}
      </p>
    </div>

    <!-- MODAL PARA AGENDAR EN GOOGLE CALENDAR -->
    <div
      v-if="openAddModal"
      class="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
      @click.self="openAddModal = false"
    >
      <div class="w-full max-w-lg p-5 bg-surface-2 border border-border rounded-lg flex flex-col gap-3.5">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="m-0 text-base font-semibold">Nuevo evento</h3>
            <div class="text-xs text-muted-foreground">Google Calendar</div>
          </div>
          <button type="button" class="text-muted-foreground hover:text-foreground bg-transparent border-0 cursor-pointer text-lg" @click="openAddModal = false">×</button>
        </div>

        <form class="flex flex-col gap-3" @submit.prevent="submitNewEvent">
          <div class="flex flex-col gap-1">
            <label class="text-xs text-muted-foreground">Título del evento</label>
            <input
              v-model="newEvent.summary"
              type="text"
              required
              placeholder="Ej: Reunión con profesor, Estudiar para certamen..."
              class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
            >
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="flex flex-col gap-1">
              <label class="text-xs text-muted-foreground">Inicio</label>
              <input
                v-model="newEvent.start"
                type="datetime-local"
                required
                class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none"
              >
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-xs text-muted-foreground">Fin</label>
              <input
                v-model="newEvent.end"
                type="datetime-local"
                required
                class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none"
              >
            </div>
          </div>
          <div class="flex flex-col gap-1">
            <label class="text-xs text-muted-foreground">Ubicación (opcional)</label>
            <input
              v-model="newEvent.location"
              type="text"
              placeholder="Ej: Inacap Sala 302, Google Meet..."
              class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
            >
          </div>
          <div class="flex flex-col gap-1">
            <label class="text-xs text-muted-foreground">Descripción o notas (opcional)</label>
            <input
              v-model="newEvent.description"
              type="text"
              placeholder="Detalles adicionales..."
              class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
            >
          </div>
          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              class="min-h-10 px-4 rounded-sm border border-border bg-surface text-foreground text-sm font-medium cursor-pointer"
              @click="openAddModal = false"
            >Cancelar</button>
            <button
              type="submit"
              :disabled="savingEvent || !newEvent.summary.trim()"
              class="min-h-10 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-sm font-semibold cursor-pointer disabled:opacity-50"
            >{{ savingEvent ? 'Guardando…' : 'Crear evento' }}</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api, toast } from '@/store';

const loading = ref(false);
const savingEvent = ref(false);
const openAddModal = ref(false);
const activeFilter = ref('all');
const selectedDayKey = ref('');
const calCursor = ref(new Date(new Date().getFullYear(), new Date().getMonth(), 1));

const counts = reactive({ total: 0, calendar: 0, inacap: 0, tasks: 0 });
const rawEvents = ref([]);
const newEvent = reactive({ summary: '', start: '', end: '', location: '', description: '' });

const toDateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const calMonthLabel = computed(() => calCursor.value.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }));

function shiftMonth(delta) {
  calCursor.value = new Date(calCursor.value.getFullYear(), calCursor.value.getMonth() + delta, 1);
}
function resetMonth() {
  const now = new Date();
  calCursor.value = new Date(now.getFullYear(), now.getMonth(), 1);
  selectedDayKey.value = '';
}

const calendarCells = computed(() => {
  const year = calCursor.value.getFullYear();
  const month = calCursor.value.getMonth();
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7;
  const startDate = new Date(year, month, 1 - startOffset);
  const todayKey = toDateKey(new Date());

  const byDay = new Map();
  for (const ev of rawEvents.value) {
    if (!ev.start) continue;
    const d = new Date(ev.start);
    if (Number.isNaN(d.getTime())) continue;
    const k = toDateKey(d);
    byDay.set(k, (byDay.get(k) || 0) + 1);
  }

  const cells = [];
  for (let i = 0; i < 35; i++) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    const dateKey = toDateKey(d);
    cells.push({
      key: `${dateKey}-${i}`,
      dateKey,
      day: d.getDate(),
      outside: d.getMonth() !== month,
      isToday: dateKey === todayKey,
      count: byDay.get(dateKey) || 0
    });
  }
  return cells;
});

function initDefaultDates() {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const end = new Date(now.getTime() + 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  newEvent.start = toLocalIso(now);
  newEvent.end = toLocalIso(end);
}

const filters = computed(() => [
  { id: 'all', label: 'Todos', count: counts.total },
  { id: 'calendar', label: 'Google Calendar', count: counts.calendar },
  { id: 'inacap', label: 'Inacap', count: counts.inacap },
  { id: 'tasks', label: 'Tareas', count: counts.tasks }
]);

const filteredEvents = computed(() => {
  let list = activeFilter.value === 'all' ? rawEvents.value : rawEvents.value.filter((e) => e.source === activeFilter.value);
  if (selectedDayKey.value) {
    list = list.filter((e) => {
      const d = e.start ? new Date(e.start) : new Date();
      return !Number.isNaN(d.getTime()) && toDateKey(d) === selectedDayKey.value;
    });
  }
  return list;
});

const nextEvent = computed(() => rawEvents.value.find((e) => !e.isDone) || null);

const groupedEvents = computed(() => {
  const groups = [];
  const map = new Map();
  const now = new Date();
  const todayKey = toDateKey(now);
  const tomKey = toDateKey(new Date(now.getTime() + 86400000));

  for (const ev of filteredEvents.value) {
    const d = ev.start ? new Date(ev.start) : new Date();
    const dateKey = toDateKey(d);
    if (!map.has(dateKey)) {
      let dateLabel = d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
      if (dateKey === todayKey) dateLabel = `Hoy · ${dateLabel}`;
      else if (dateKey === tomKey) dateLabel = `Mañana · ${dateLabel}`;
      const group = { dateKey, dateLabel, items: [] };
      map.set(dateKey, group);
      groups.push(group);
    }
    map.get(dateKey).items.push(ev);
  }
  return groups;
});

function countdownLabel(ev) {
  if (ev.daysLeft == null) return '';
  if (ev.daysLeft <= 0) return 'Hoy';
  if (ev.daysLeft === 1) return 'Mañana';
  return `En ${ev.daysLeft} días`;
}

function formatEventTime(ev) {
  if (ev.allDay) return 'Todo el día';
  if (!ev.start) return 'Sin hora';
  const s = new Date(ev.start);
  const sFmt = s.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  if (!ev.end) return sFmt;
  const e = new Date(ev.end);
  const eFmt = e.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  return `${sFmt} – ${eFmt}`;
}

const calcDaysLeft = (iso) => {
  if (!iso) return null;
  const nowDay = new Date(); nowDay.setHours(0, 0, 0, 0);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return Math.round((d.getTime() - nowDay.getTime()) / 86400000);
};

async function loadAgenda(showToast = false) {
  loading.value = true;
  try {
    const res = await api('/api/agenda');
    if (res.ok) {
      const calItems = (res.google?.events || []).map((e) => ({
        ...e,
        source: 'calendar',
        badge: 'Google Calendar',
        allDay: !!e.isAllDay,
        daysLeft: calcDaysLeft(e.start)
      }));
      const inaItems = (res.inacap?.items || []).map((e) => ({
        ...e,
        title: e.title || e.summary,
        source: 'inacap',
        badge: 'Inacap',
        allDay: !!e.isAllDay,
        daysLeft: calcDaysLeft(e.start)
      }));
      const taskItems = (res.tasks || []).map((t) => ({
        id: t.id,
        rawId: t.raw?.id || String(t.id).replace(/^task-/, ''),
        source: 'tasks',
        badge: 'Tarea',
        title: t.title,
        start: t.due || new Date().toISOString(),
        allDay: !t.due,
        isDone: false,
        daysLeft: t.due ? calcDaysLeft(t.due) : 0
      }));

      const merged = [...calItems, ...inaItems, ...taskItems].sort((a, b) => {
        const ta = a.start ? new Date(a.start).getTime() : Infinity;
        const tb = b.start ? new Date(b.start).getTime() : Infinity;
        return ta - tb;
      });

      rawEvents.value = merged;
      counts.calendar = calItems.length;
      counts.inacap = inaItems.length;
      counts.tasks = taskItems.length;
      counts.total = merged.length;
      if (showToast) toast(`Agenda al día (${counts.total} eventos)`);
    }
  } catch (err) {
    toast(`Error al cargar agenda: ${err.message}`);
  } finally {
    loading.value = false;
  }
}

async function submitNewEvent() {
  if (!newEvent.summary.trim()) return;
  savingEvent.value = true;
  try {
    const res = await api('/api/calendar/add', 'POST', {
      summary: newEvent.summary.trim(),
      start: new Date(newEvent.start).toISOString(),
      end: new Date(newEvent.end).toISOString(),
      location: newEvent.location.trim() || undefined,
      description: newEvent.description.trim() || undefined
    });
    if (res.ok) {
      toast('Evento agregado a Google Calendar');
      openAddModal.value = false;
      newEvent.summary = '';
      newEvent.location = '';
      newEvent.description = '';
      initDefaultDates();
      await loadAgenda(false);
    }
  } catch (err) {
    toast(`Error al crear evento: ${err.message}`);
  } finally {
    savingEvent.value = false;
  }
}

async function markDone(item) {
  if (item.source !== 'tasks') return;
  try {
    await api('/api/tasks', 'POST', { action: 'done', id: item.rawId || item.id });
    item.isDone = true;
    toast('Tarea completada');
    setTimeout(() => loadAgenda(false), 400);
  } catch (err) {
    toast(`Error: ${err.message}`);
  }
}

onMounted(() => {
  initDefaultDates();
  loadAgenda(false);
});
</script>
