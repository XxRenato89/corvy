<template>
  <div class="w-full min-w-0 max-w-[96rem] mx-auto">
    <!-- Saludo del diseño: fecha, titular con tu nombre en itálica, resumen del día y acciones -->
    <div class="flex flex-col @3xl/panel:flex-row @3xl/panel:items-end justify-between gap-4 mb-4 @3xl/panel:mb-6 p-4 @xl/panel:p-6 rounded-2xl border border-border bg-linear-to-br from-surface-2 via-surface to-background">
      <div class="min-w-0">
        <span class="text-sm text-subtle capitalize">{{ todayLabel }}</span>
        <h2 class="m-0 mt-2 font-display headline text-[clamp(1.9rem,5cqi,3rem)] text-foreground">
          {{ greetingLabel }}<em v-if="st?.ownerName">, {{ st.ownerName }}.</em>
        </h2>
        <p class="m-0 mt-2 text-sm md:text-[15px] text-muted-foreground">{{ daySummary }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="relative size-11 shrink-0 grid place-items-center rounded-xl border border-border bg-surface-2 text-foreground cursor-pointer hover:border-border-strong" :aria-label="`Avisos (${st?.unread ?? 0})`" title="Avisos" @click="openInboxModal()">
          <Bell class="size-4.5" aria-hidden="true" />
          <span v-if="st?.unread" class="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 grid place-items-center rounded-full bg-primary text-primary-foreground text-2xs font-semibold tabular-nums">{{ st.unread }}</span>
        </button>
        <button
          type="button"
          class="inline-flex grow @lg/panel:grow-0 justify-center items-center gap-1.5 min-h-11 px-2.5 @lg/panel:px-3.5 rounded-xl border text-sm font-medium cursor-pointer"
          :class="store.recording ? 'border-primary bg-soft text-primary' : 'border-border bg-surface-2 text-foreground hover:border-border-strong'"
          @click="toggleVoiceNote()"
        ><Mic class="size-4" aria-hidden="true" /> {{ store.recording ? 'Detener nota' : 'Nota de voz' }}</button>
        <button type="button" class="inline-flex grow @lg/panel:grow-0 justify-center items-center gap-1.5 min-h-11 px-2.5 @lg/panel:px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold cursor-pointer hover:brightness-110" @click="focusTaskInput">
          <Plus class="size-4" aria-hidden="true" /> Nueva tarea
        </button>
      </div>
    </div>

    <!-- Inicio agrupado (rediseño 2026-11-28), el mismo en PC y celular. El detalle técnico vive en Control y Uso de IA. -->
    <div class="flex flex-col gap-4 md:gap-5">
      <!-- Tu día: un solo bloque con lo que importa hoy -->
      <section class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] @xl/panel:grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2 @lg/panel:gap-3" aria-label="Tu día">
        <button v-for="d in dayTiles" :key="d.id" type="button"
          class="flex flex-col @min-[56rem]/panel:flex-row @min-[56rem]/panel:items-center items-start gap-2.5 p-3 @lg/panel:p-4 rounded-xl border border-border bg-surface-2 text-left hover:border-border-strong transition-colors min-w-0"
          @click="d.go()">
          <span class="grid place-items-center size-9 @lg/panel:size-11 shrink-0 rounded-lg" :class="d.tone"><component :is="d.icon" class="size-5" aria-hidden="true" /></span>
          <span class="min-w-0">
            <span class="block text-sm text-subtle">{{ d.label }}</span>
            <span class="block font-display text-xl font-semibold tabular-nums" :class="d.hot ? 'text-primary' : 'text-foreground'">{{ d.value }}</span>
            <span class="block text-sm text-muted-foreground">{{ d.sub }}</span>
          </span>
        </button>
      </section>

      <div class="grid grid-cols-1 @min-[54rem]/panel:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-4 @lg/panel:gap-5 items-start">
        <!-- Pendientes y lo que Corvy aprendió -->
        <section class="p-4 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4 min-w-0" aria-labelledby="ini-tasks">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 id="ini-tasks" class="m-0 font-display text-xl font-medium tracking-[-0.02em]">Pendientes de hoy</h3>
            <span class="px-2.5 py-0.5 rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground">{{ taskList.length }} · {{ shortDateLabel }}</span>
          </div>
          <form class="flex flex-wrap gap-2" @submit.prevent="addTask">
            <label class="flex-1 basis-40 min-w-0 flex items-center gap-2 min-h-11 px-3 rounded-lg border border-border bg-field text-muted-foreground focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
              <Plus class="size-4 shrink-0" aria-hidden="true" />
              <input ref="taskInputEl" v-model="newTask" type="text" class="w-full min-w-0 bg-transparent border-0 outline-none text-base text-foreground" placeholder="Escribe un pendiente…" aria-label="Nuevo pendiente">
            </label>
            <button type="submit" :disabled="!newTask.trim()" class="min-h-11 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold cursor-pointer disabled:opacity-40">Agregar</button>
          </form>
          <div v-if="taskList.length" class="flex flex-col -mx-2">
            <div v-for="t in taskList" :key="t.id" class="flex items-start gap-2 px-2 py-1 rounded-lg hover:bg-muted">
              <button type="button" class="size-11 shrink-0 grid place-items-center rounded-lg border-0 bg-transparent hover:bg-soft" :aria-label="`Marcar hecho: ${t.text}`" @click="doneTask(t)"><span class="size-5 grid place-items-center rounded-md border border-border-strong text-primary"><Check class="size-3.5" aria-hidden="true" /></span></button>
              <div class="flex flex-1 min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                <span class="grow min-w-0 basis-28 text-sm">{{ t.text }}</span>
                <span v-if="t.when" class="px-2 py-0.5 rounded-md font-mono tabular-nums text-xs" :class="t.sentAt ? 'bg-soft text-primary' : 'bg-soft-cool text-cool'">{{ t.when }}</span>
              </div>
            </div>
          </div>
          <p v-else class="m-0 text-ui text-muted-foreground">Sin pendientes. También puedes decirle al chat "recuérdame mañana a las 9…".</p>

          <div v-if="learn.forNow.length || learn.ideas.length" class="flex flex-col gap-3 pt-4 border-t border-border">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <span class="flex items-center gap-2 text-sm font-semibold"><Sparkles class="size-4 text-primary" aria-hidden="true" /> Para ti ahora</span>
              <span class="text-2xs text-muted-foreground">Aprendido de lo que haces</span>
            </div>
            <div v-if="learn.forNow.length" class="flex flex-wrap gap-2">
              <button v-for="sg in learn.forNow" :key="sg.label" type="button" class="min-h-9 px-3.5 rounded-full border border-border bg-surface text-foreground text-xs font-medium cursor-pointer hover:border-primary" @click="runSuggestion(sg)">{{ sg.label }}</button>
            </div>
            <div v-for="i in learn.ideas" :key="i.id" class="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-surface border border-border">
              <p class="flex-1 basis-48 min-w-0 m-0 text-sm">{{ i.text }}</p>
              <button type="button" class="min-h-8 px-3 rounded-md border-0 bg-transparent text-muted-foreground text-xs cursor-pointer hover:text-foreground" @click="answerIdea(i, false)">No, gracias</button>
              <button type="button" class="min-h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="answerIdea(i, true)">{{ i.type === 'routine' ? `Sí, a las ${i.time}` : 'Sí, crear botón' }}</button>
            </div>
          </div>
        </section>

        <div class="flex flex-col gap-5 min-w-0">
          <!-- Tu PC: medidores en una tarjeta; los ajustes de GPU y luces van en el menú ··· -->
          <section class="p-4 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-4" aria-labelledby="ini-pc">
            <div class="flex items-center gap-3">
              <span class="grid place-items-center w-10 h-10 shrink-0 rounded-xl bg-soft text-primary"><Monitor class="size-5" aria-hidden="true" /></span>
              <div class="min-w-0 flex-1">
                <h3 id="ini-pc" class="m-0 font-display text-lg font-semibold truncate">{{ st?.host || 'Tu PC' }}</h3>
                <span class="text-xs text-muted-foreground">{{ st ? (hasGpu ? `${st.uptimeHours} h encendido · ${gpuState.label.toLowerCase()}` : `${st.uptimeHours} h encendido`) : 'Conectando…' }}</span>
              </div>
              <KebabMenu v-if="hasHwMenu" label="Ajustes de hardware">
                <template #default="{ close }">
                  <button v-if="hw.gpu?.ok" type="button" role="menuitem" :class="MENU_ITEM" :disabled="hwBusy" @click="hwAction('gpu_default'); close()"><Cpu class="size-4" aria-hidden="true" /> GPU en Default {{ hw.gpu?.isDefault ? '(activo)' : '' }}</button>
                  <button v-if="hw.gpu?.ok && hw.gpu?.profiles?.length" type="button" role="menuitem" :class="MENU_ITEM" :disabled="hwBusy" @click="hwAction('gpu_apply', hw.gpu.profiles[0].name); close()"><Cpu class="size-4" aria-hidden="true" /> GPU con perfil XML {{ hw.gpu && !hw.gpu.isDefault ? '(activo)' : '' }}</button>
                  <button v-if="hw.rgb?.installed" type="button" role="menuitem" :class="MENU_ITEM" :disabled="hwBusy" @click="hwAction(hw.rgb?.off ? 'rgb_on' : 'rgb_off'); close()"><Lightbulb class="size-4" aria-hidden="true" /> {{ hw.rgb?.off ? 'Encender luces iCUE' : 'Apagar luces iCUE' }}</button>
                  <form v-if="hasGpuTemp" class="flex items-center gap-2 px-2.5 py-2 mt-1 border-t border-border text-[13px]" @submit.prevent="saveGpuAlert(); close()">
                    <Thermometer class="size-4 shrink-0" aria-hidden="true" /> Avisar sobre
                    <input v-model.number="gpuAlertC" type="number" min="0" max="110" placeholder="°C" class="w-16 min-h-8 px-2 rounded-md border border-border bg-field text-right tabular-nums" aria-label="Temperatura de aviso en grados">
                    <button type="submit" class="min-h-8 px-2.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer">OK</button>
                  </form>
                </template>
              </KebabMenu>
            </div>
            <div class="flex flex-col gap-3.5">
              <div v-for="m in pcMeters" :key="m.label">
                <div class="flex items-baseline justify-between gap-2 text-xs">
                  <span class="text-muted-foreground">{{ m.label }}</span>
                  <span class="font-semibold tabular-nums text-foreground">{{ m.value }}</span>
                </div>
                <div class="mt-1.5 h-1.5 rounded-full bg-muted overflow-hidden">
                  <span class="block h-full rounded-full transition-[width]" :class="m.pct >= 85 ? 'bg-meter-bad' : m.pct >= 65 ? 'bg-meter-warn' : 'bg-primary'" :style="{ width: `${m.pct || 0}%` }"></span>
                </div>
              </div>
            </div>
            <div class="grid gap-2.5 pt-4 border-t border-border" :class="devs.headset?.level != null ? 'grid-cols-2' : 'grid-cols-1'">
              <div class="flex items-center gap-2.5 min-w-0">
                <Smartphone class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0"><span class="block text-xs text-muted-foreground">Celular</span><span class="block text-sm font-semibold tabular-nums truncate">{{ devs.phone ? `${devs.phone.level}%${devs.phone.charging ? ' · cargando' : ''}` : 'abre la app' }}</span></span>
              </div>
              <div v-if="devs.headset?.level != null" class="flex items-center gap-2.5 min-w-0">
                <Headphones class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0"><span class="block text-xs text-muted-foreground">Audífono</span><span class="block text-sm font-semibold tabular-nums truncate">{{ devs.headset.level }}%</span></span>
              </div>
            </div>
            <button type="button" class="self-start inline-flex items-center gap-1.5 text-xs font-medium text-primary bg-transparent border-0 cursor-pointer hover:underline" @click="store.tab = 'control'">Más en Control <ArrowRight class="size-3.5" aria-hidden="true" /></button>
          </section>

          <!-- IA: quién responde ahora y la cuota más ajustada -->
          <button type="button" class="flex items-center gap-3.5 p-5 rounded-xl border border-border bg-surface-2 text-left cursor-pointer hover:border-border-strong" @click="store.tab = 'cuota'">
            <span class="grid place-items-center w-10 h-10 shrink-0 rounded-xl bg-soft-cool text-cool"><Sparkles class="size-5" aria-hidden="true" /></span>
            <span class="min-w-0 flex-1">
              <span class="block text-xs text-muted-foreground">Responde ahora</span>
              <span class="block text-sm font-semibold truncate">{{ ladderNow ? ladderNow.label : 'Revisando modelos…' }}</span>
              <span class="block text-xs text-muted-foreground truncate">{{ today.quota ? `Cuota más baja: ${today.quota.pct}% · ${groupLabel(today.quota.group)}` : 'Cuota: consultando…' }}</span>
            </span>
            <ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
          </button>
          <WaAutoCard v-if="featureOn('whatsapp')" />
          <DevOpsCard />
        </div>
      </div>

      <!-- Atajos del PC: un toque, sonido y energía en un solo bloque -->
      <section class="p-4 md:p-6 rounded-xl border border-border bg-surface-2 flex flex-col gap-5" aria-labelledby="ini-quick">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="ini-quick" class="m-0 font-display text-xl font-medium tracking-[-0.02em]">Atajos del PC</h3>
          <span class="px-2.5 py-0.5 rounded-full bg-muted text-2xs font-semibold text-muted-foreground">{{ st?.queued > 0 ? `${st.queued} en cola` : (st?.activeDesc || 'Cola libre') }}</span>
        </div>
        <div class="grid grid-cols-2 @sm/panel:grid-cols-3 @xl/panel:grid-cols-4 @min-[60rem]/panel:grid-cols-8 gap-2">
          <button v-for="q in quickTiles" :key="q.label" type="button" :class="TILE" @click="q.run()"><component :is="q.icon" class="size-5" aria-hidden="true" />{{ q.label }}</button>
          <MonitorButtons icon :btn="TILE" />
        </div>
        <div class="flex flex-wrap items-center gap-x-6 gap-y-3 pt-5 border-t border-border">
          <div class="flex flex-1 basis-full flex-wrap items-center gap-2.5 min-w-0">
            <div class="flex flex-1 basis-40 items-center gap-2 min-w-0">
              <button type="button" class="size-11 shrink-0 grid place-items-center rounded-full border cursor-pointer" :class="muted ? 'border-primary bg-soft text-primary' : 'border-border bg-surface text-foreground'" :aria-label="muted ? 'Quitar silencio' : 'Silenciar'" @click="toggleMute"><component :is="muted ? VolumeX : Volume2" class="size-4" aria-hidden="true" /></button>
              <input type="range" min="0" max="100" v-model.number="vol" @input="onVolInput" class="fader flex-1 min-w-0" aria-label="Volumen del PC">
              <span class="max-w-12 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{{ muted ? 'Mute' : `${vol}%` }}</span>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button type="button" class="size-11 grid place-items-center rounded-full border border-border bg-surface cursor-pointer" aria-label="Anterior" @click="mediaKey('prev')"><SkipBack class="size-4" aria-hidden="true" /></button>
              <button type="button" class="size-11 grid place-items-center rounded-full border-0 bg-primary text-primary-foreground cursor-pointer" aria-label="Reproducir o pausar" @click="mediaKey('playpause')"><Play class="size-4" aria-hidden="true" /></button>
              <button type="button" class="size-11 grid place-items-center rounded-full border border-border bg-surface cursor-pointer" aria-label="Siguiente" @click="mediaKey('next')"><SkipForward class="size-4" aria-hidden="true" /></button>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button v-for="p in powerPlans" :key="p.guid" type="button" class="min-h-8 px-3 rounded-full border text-xs cursor-pointer" :class="p.active ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'" @click="powerAction('plan', p.guid)">{{ p.name }}</button>
            <span class="w-px h-5 mx-1 bg-border" aria-hidden="true"></span>
            <button type="button" class="min-h-8 px-3 rounded-full border text-xs cursor-pointer" :class="st?.away ? 'border-primary bg-primary text-primary-foreground font-semibold' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'" @click="powerAction(st?.away ? 'back' : 'away')">{{ st?.away ? 'Ausente: activo' : 'Modo ausente' }}</button>
            <button type="button" class="min-h-8 px-3 rounded-full border text-xs cursor-pointer" :class="st?.autoEcoMinutes ? 'border-cool bg-soft-cool text-foreground' : 'border-border bg-transparent text-muted-foreground hover:text-foreground'" @click="powerAction('autoeco', st?.autoEcoMinutes ? 0 : 60)">{{ st?.autoEcoMinutes ? `AutoEco ${st.autoEcoMinutes} min` : 'AutoEco apagado' }}</button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { api, loadStatus, openClipboardModal, openInboxModal, store, takeScreenshot, toast, toggleVoiceNote, LOCALE, featureOn } from '@/store';
import { bucketLabel, groupLabel } from '@/lib/quota';
import MonitorButtons from '@/components/MonitorButtons.vue';
import WaAutoCard from '@/components/WaAutoCard.vue';
import DevOpsCard from '@/components/DevOpsCard.vue';
import KebabMenu from '@/components/ui/KebabMenu.vue';
import { ArrowRight, Bell, CalendarDays, Camera, Check, ClipboardList, Cpu, FolderGit2, Headphones, Lightbulb, ListTodo, Lock, Mail, Mic, Monitor, MonitorOff, Play, Plus, SkipBack, SkipForward, Smartphone, Sparkles, SquareTerminal, Thermometer, Volume2, VolumeX } from 'lucide-vue-next';

const TILE = 'flex min-w-0 flex-col items-start gap-2 min-h-20 p-3 rounded-lg border border-border bg-surface text-left text-sm font-medium text-foreground cursor-pointer hover:border-border-strong transition-colors disabled:opacity-60';
const MENU_ITEM = 'flex items-center gap-2.5 w-full min-h-9 px-2.5 rounded-md border-0 bg-transparent text-left text-[13px] text-foreground cursor-pointer hover:bg-muted disabled:opacity-40';

const greetingLabel = computed(() => {
  const h = new Date().getHours();
  if (h >= 6 && h < 12) return 'Buenos días';
  if (h >= 12 && h < 20) return 'Buenas tardes';
  return 'Buenas noches';
});

const todayLabel = computed(() => new Date().toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDateLabel = computed(() => new Date().toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }).replace('.', ''));

const devs = reactive({ headset: null, phone: null });
const agoMin = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'un momento' : m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };
async function loadDevices() { try { const d = await api('/api/devices'); devs.headset = d.headset; devs.phone = d.phone; } catch {} }

const taskList = ref([]);
const newTask = ref('');
const taskInputEl = ref(null);
function focusTaskInput() { taskInputEl.value?.focus(); }
async function loadTasks() { try { taskList.value = (await api('/api/tasks')).tasks || []; } catch {} }
async function addTask() {
  const text = newTask.value.trim();
  if (!text) return;
  try { const r = await api('/api/tasks', 'POST', { action: 'add', text }); toast(r.message); newTask.value = ''; } catch (e) { toast(e.message); }
  loadTasks();
}
async function doneTask(t) {
  taskList.value = taskList.value.filter((x) => x.id !== t.id);
  try { await api('/api/tasks', 'POST', { action: 'done', id: t.id }); toast(`Hecho: ${t.text}`); } catch (e) { toast(e.message); loadTasks(); }
}
watch(() => store.tasksVersion, loadTasks);

const today = reactive({ evalNext: null, mail: null, quota: null });
const nowTick = ref(Date.now());
const fmtDays = (d, iso) => {
  const h = iso ? (Date.parse(iso) - nowTick.value) / 3600000 : null;
  if (h != null && h > 0 && h < 48) return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.floor(h)} h`;
  return d <= 0 ? 'Hoy' : d === 1 ? 'Mañana' : `${d} días`;
};

const learn = reactive({ forNow: [], ideas: [] });
async function loadLearn() { try { const d = await api('/api/brain/suggest'); learn.forNow = d.forNow || []; learn.ideas = d.ideas || []; } catch {} }
async function runSuggestion(s) {
  if (s.kind === 'ask') { store.chatPrefill = { text: s.value, send: true }; store.tab = 'chat'; return; }
  const { type, value } = s.value || {};
  if (type === 'clipboard') return openClipboardModal();
  if (type === 'screenshot') return takeScreenshot();
  await powerAction(type, value);
}
async function answerIdea(i, yes) {
  try { const r = await api('/api/brain', 'POST', { action: yes ? 'accept_idea' : 'dismiss_idea', id: i.id }); toast(r.message); } catch (e) { toast(e.message); }
  loadLearn();
}
function goHub(sub) { store.hubSub = sub; store.tab = 'hub'; }
async function loadToday() {
  const [ag, gm, q] = await Promise.allSettled([
    featureOn('agenda') ? api('/api/agenda?days=7') : Promise.reject(),
    featureOn('correo') ? api('/api/gmail?limit=0') : Promise.reject(),
    api('/api/quota')
  ]);
  if (ag.status === 'fulfilled') {
    const n = ag.value.nextUp;
    const day = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
    today.evalNext = n ? { summary: n.title, dueIso: n.start, daysLeft: Math.round((day(n.start) - day(Date.now())) / 86400000) } : null;
  }
  if (gm.status === 'fulfilled') today.mail = gm.value.error ? null : gm.value.count;
  if (q.status === 'fulfilled') {
    let low = null;
    for (const g of q.value.groups || []) for (const b of g.buckets || []) if (!low || b.pct < low.pct) low = { group: g.name, label: b.label, pct: b.pct };
    today.quota = low;
  }
}

const st = computed(() => store.status);

// "Tu día": pendientes, agenda, correo y avisos en un solo bloque (agenda y correo solo si están prendidos).
const dayTiles = computed(() => [
  { id: 'tasks', icon: ListTodo, tone: 'bg-soft text-primary', label: 'Pendientes', value: String(taskList.value.length), sub: taskList.value.length ? 'para hoy' : 'Todo al día', go: focusTaskInput },
  ...(featureOn('agenda') ? [{ id: 'agenda', icon: CalendarDays, tone: 'bg-soft-cool text-cool', label: 'Próximo en la agenda', value: today.evalNext ? fmtDays(today.evalNext.daysLeft, today.evalNext.dueIso) : '—', sub: today.evalNext ? today.evalNext.summary : 'Sin compromisos próximos', hot: today.evalNext?.daysLeft <= 2, go: () => { store.tab = 'agenda'; } }] : []),
  ...(featureOn('correo') ? [{ id: 'mail', icon: Mail, tone: 'bg-tertiary text-tertiary-foreground', label: 'Correo', value: today.mail == null ? '—' : String(today.mail), sub: today.mail == null ? 'Sin datos' : today.mail === 1 ? 'sin leer' : 'sin leer', go: () => goHub('correo') }] : []),
  { id: 'inbox', icon: Bell, tone: 'bg-soft text-primary', label: 'Avisos', value: String(st.value?.unread ?? 0), sub: st.value?.unread ? 'sin leer' : 'Todo leído', hot: !!st.value?.unread, go: () => openInboxModal() }
]);
const hasGpu = computed(() => gpu.value?.available !== false && Boolean(gpu.value?.latest?.name));
const hasGpuTemp = computed(() => hasGpu.value && gpu.value?.latest?.tempC != null);
const hasHwMenu = computed(() => Boolean(hw.gpu?.ok || hw.rgb?.installed || hasGpuTemp.value));

const daySummary = computed(() => {
  const parts = [];
  const n = taskList.value.length;
  parts.push(n ? `${n} ${n === 1 ? 'pendiente' : 'pendientes'}` : 'sin pendientes');
  if (st.value?.unread) parts.push(`${st.value.unread} ${st.value.unread === 1 ? 'aviso' : 'avisos'}`);
  const busyNow = hasGpu.value ? gpuState.value.label === 'Al máximo' : (st.value?.cpuPct ?? 0) >= 80;
  return `Hoy tienes ${parts.join(' y ')}. Tu PC está ${busyNow ? 'trabajando fuerte' : 'tranquilo'}.`;
});
const pcMeters = computed(() => {
  const g = gpu.value?.latest;
  const rows = [
    { label: 'Procesador', value: st.value?.cpuPct != null ? `${st.value.cpuPct}%` : '—', pct: st.value?.cpuPct },
    { label: 'Memoria RAM', value: st.value ? `${st.value.ramUsedGb} de ${st.value.ramTotalGb} GB` : '—', pct: st.value?.ramPct },
    { label: 'Disco', value: st.value ? `${st.value.diskFreeGb} GB libres` : '—', pct: st.value?.diskPct }
  ];
  if (hasGpu.value && g) {
    const load = Math.round(g.load ?? 0);
    rows.push({
      label: 'Tarjeta de video',
      value: g.tempC != null ? `${Math.round(g.tempC)} °C · ${load}% uso` : `${load}% uso`,
      pct: g.tempC != null ? Math.min(100, Math.round(g.tempC)) : Math.min(100, load)
    });
  }
  return rows;
});
const quickTiles = [
  { icon: Camera, label: 'Captura', run: () => takeScreenshot() },
  { icon: ClipboardList, label: 'Portapapeles', run: () => openClipboardModal() },
  { icon: Lock, label: 'Bloquear', run: () => powerAction('lock') },
  { icon: MonitorOff, label: 'Pantalla off', run: () => powerAction('screenoff') },
  { icon: SquareTerminal, label: 'Terminal', run: () => { store.tab = 'consola'; } },
  { icon: FolderGit2, label: 'Proyectos', run: () => openFolder('proyectos') }
];
// Quién responde ahora: el primer escalón listo y activo de la escalera de modelos.
const ladderNow = ref(null);
async function loadLadderNow() {
  try {
    const d = await api('/api/ladder');
    const t = (d.status || []).find((x) => x.ready && x.enabled !== false);
    const tier = t && (d.tiers || []).find((x) => x.id === t.id);
    ladderNow.value = t ? { label: `${tier?.label || t.id}${t.model ? ` · ${t.model}` : ''}` } : null;
  } catch {}
}
// Windows puede tener dos planes de energía con el mismo nombre (otro GUID): se muestra uno, el activo si lo hay.
const powerPlans = computed(() => {
  const byName = new Map();
  for (const p of st.value?.plans || []) if (!byName.has(p.name) || p.active) byName.set(p.name, p);
  return [...byName.values()];
});
const vol = ref(65);
const muted = ref(false);
const gpu = ref(null);
const gpuAlertC = ref('');
const chartMode = ref('tempC');
const hw = reactive({ gpu: null, rgb: null });
const hwBusy = ref(false);
let gpuLoadedOnce = false;
let volTimer = null;
let gpuTimer = null;
let todayTimer = null;

const gpuState = computed(() => {
  const l = gpu.value?.latest?.load;
  if (l == null) return { label: 'Leyendo…' };
  if (l >= 85) return { label: 'Al máximo' };
  if (l >= 40) return { label: 'Trabajando' };
  return { label: 'Tranquila' };
});
const tempClass = computed(() => { const t = gpu.value?.latest?.tempC; return t == null ? '' : t >= 85 ? 'text-bad' : t >= 75 ? 'text-primary' : ''; });
const gpuFan = computed(() => { const s = gpu.value?.latest; return !s ? '—' : s.fanRpm != null ? `${Math.round(s.fanRpm)} RPM` : s.fanPct != null ? `${Math.round(s.fanPct)}%` : '0 RPM'; });
const vramPct = computed(() => { const s = gpu.value?.latest; return s?.vramTotalMb ? Math.round((s.vramUsedMb / s.vramTotalMb) * 100) : 0; });
const vramTxt = computed(() => { const s = gpu.value?.latest; return s?.vramTotalMb ? `${(s.vramUsedMb / 1024).toFixed(1)}/${(s.vramTotalMb / 1024).toFixed(0)} GB (${vramPct.value}%)` : '—'; });

const gpuDelta = computed(() => {
  const key = chartMode.value;
  const h = (gpu.value?.history || []).map((p) => p?.[key]).filter((v) => v != null);
  if (h.length < 2) return { short: '5m en vivo', long: 'Últimos 5 min', cls: 'text-muted-foreground' };
  const diff = Math.round(h[h.length - 1] - h[0]);
  const unit = key === 'tempC' ? '°C' : '%';
  if (diff === 0) return { short: `0 ${unit}`, long: `= 0 ${unit} vs inicio`, cls: 'text-muted-foreground' };
  if (diff < 0) return { short: `▼ ${diff} ${unit}`, long: `▼ ${diff} ${unit} vs inicio`, cls: 'text-ok' };
  return { short: `▲ +${diff} ${unit}`, long: `▲ +${diff} ${unit} vs inicio`, cls: 'text-primary' };
});

const chartSvg = computed(() => {
  const key = chartMode.value;
  const h = (gpu.value?.history || []).map((p) => p?.[key]).filter((v) => v != null);
  if (h.length <= 1) return { points: '', baseY: 60, dotX: 320, dotY: 60, hasPoints: false };
  const pts = h.map((v, i) => ({
    x: Number(((i / (h.length - 1)) * 320).toFixed(1)),
    y: Number((92 - Math.min(1, Math.max(0, v) / 100) * 80).toFixed(1))
  }));
  const last = pts[pts.length - 1];
  return {
    points: pts.map((p) => `${p.x},${p.y}`).join(' '),
    baseY: pts[0].y,
    dotX: last.x,
    dotY: last.y,
    hasPoints: true
  };
});

async function loadAudio() { try { const a = await api('/api/audio'); muted.value = !!a.muted; vol.value = a.level; } catch {} }
function onVolInput() {
  clearTimeout(volTimer);
  volTimer = setTimeout(async () => {
    try {
      const a = await api('/api/audio', 'POST', { action: 'set', level: vol.value });
      muted.value = !!a.muted;
      vol.value = a.level;
    } catch {}
  }, 60);
}
async function toggleMute() { const a = await api('/api/audio', 'POST', { action: 'toggle_mute' }); muted.value = !!a.muted; vol.value = a.level; }
async function mediaKey(cmd) { await api('/api/audio', 'POST', { action: 'media', cmd }); toast(`Multimedia: ${cmd}`); }
async function loadGpu() { try { const d = await api('/api/gpu'); gpu.value = d; if (!gpuLoadedOnce) { gpuAlertC.value = d.alertC || ''; gpuLoadedOnce = true; } } catch {} }
async function loadHardware() { try { const d = await api('/api/hardware'); if (d.ok) { hw.gpu = d.gpu; hw.rgb = d.rgb; } } catch {} }
async function hwAction(action, file) {
  hwBusy.value = true;
  try {
    const r = await api('/api/hardware', 'POST', file ? { action, file } : { action });
    toast(r.message || 'Listo');
    await Promise.all([loadHardware(), loadGpu(), loadStatus()]);
  } catch (e) { toast(e.message); }
  finally { hwBusy.value = false; }
}
async function saveGpuAlert() { const r = await api('/api/gpu', 'POST', { alertC: Number(gpuAlertC.value) || 0 }); toast(r.message); }
async function powerAction(type, value) { const r = await api('/api/action', 'POST', { type, value }); toast(r.message); loadStatus(); if (type === 'away' || type === 'back') loadHardware(); }
async function openFolder(value) { const r = await api('/api/action', 'POST', { type: 'open_folder', value }); toast(r.message); }

onMounted(() => {
  loadAudio(); loadGpu(); loadHardware(); loadToday(); loadLearn(); loadTasks(); loadDevices(); loadLadderNow();
  gpuTimer = setInterval(() => {
    if (document.hidden || store.tab !== 'inicio') return;
    if (gpu.value?.available !== false) loadGpu();
    if (Date.now() - nowTick.value >= 60000) { nowTick.value = Date.now(); loadLearn(); loadTasks(); loadDevices(); }
  }, 3000);
  todayTimer = setInterval(() => { if (!document.hidden && store.tab === 'inicio') loadToday(); }, 10 * 60 * 1000);
});
onUnmounted(() => { clearInterval(gpuTimer); clearInterval(todayTimer); });
</script>
