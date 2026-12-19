<template>
  <!-- Asistente de primera vez a pantalla completa: aparece hasta que el usuario lo termina (config.setupDone). -->
  <div class="setup fixed inset-0 z-40 flex flex-col overflow-y-auto overflow-x-hidden overscroll-contain bg-background text-foreground pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] [overflow-wrap:anywhere]" role="dialog" aria-modal="true" aria-labelledby="setup-title">
    <header class="shrink-0 flex items-center justify-between gap-4 px-6 md:px-12 pt-6 md:pt-8">
      <div class="flex items-center gap-3">
        <img :src="LOGO" alt="" class="w-9 h-9 rounded-sm" width="36" height="36">
        <span class="font-display text-lg font-semibold tracking-title">Corvy</span>
      </div>
      <span class="text-xs text-muted-foreground tabular-nums">Paso {{ step + 1 }} de {{ STEPS.length }}</span>
    </header>

    <main class="flex-1 w-full min-w-0 max-w-3xl mx-auto flex flex-col justify-center px-4 sm:px-6 md:px-12 py-6 md:py-10">
      <Transition :name="reduced ? '' : 'step'" mode="out-in">
        <!-- 1. Bienvenida y nombre -->
        <section v-if="step === 0" key="0">
          <img :src="LOGO" alt="Logo de Corvy: un cuervo con ojo cian" class="logo-hero w-28 h-28 md:w-36 md:h-36 rounded-2xl" width="144" height="144">
          <h1 id="setup-title" class="mt-8 m-0 font-display headline text-[40px] md:text-[60px]">Hola, soy <em>Corvy.</em></h1>
          <p class="mt-4 max-w-xl text-md md:text-lg text-muted-foreground">Tu asistente para este PC, el celular y el navegador. En un par de minutos dejamos todo conectado: reviso qué motores de IA ya tienes y conecto lo que falte.</p>
          <label for="setup-name" class="block mt-10 text-sm font-medium">¿Cómo te llamo? <span class="font-normal text-muted-foreground">Tu nombre o un alias</span></label>
          <input id="setup-name" ref="nameInput" v-model="name" maxlength="40" autocomplete="given-name" required aria-required="true" :aria-invalid="nameError ? 'true' : undefined" aria-describedby="setup-name-error" class="mt-2 w-full max-w-md min-h-13 px-4 rounded-md border bg-surface text-lg text-foreground focus:border-primary outline-none" :class="nameError ? 'border-bad' : 'border-border'" placeholder="Por ejemplo: Ana o Corvo" @keydown.enter="next" @input="nameError = false">
          <p id="setup-name-error" class="mt-2 min-h-5 text-sm text-bad" aria-live="polite">{{ nameError ? 'Escribe un nombre o alias para seguir: así te saludo en el panel.' : '' }}</p>
        </section>

        <!-- 2. Para qué me usarás -->
        <section v-else-if="step === 1" key="u">
          <h1 id="setup-title" class="m-0 font-display headline text-[34px] md:text-[50px]">¿Para qué me vas a usar{{ name.trim() ? `, ${name.trim()}` : '' }}?</h1>
          <p class="mt-4 max-w-xl text-md text-muted-foreground">Elige todo lo que aplique. Con esto parto adaptado a ti y priorizo esos temas; después lo cambias en "Sobre ti".</p>
          <div class="mt-8 grid sm:grid-cols-2 gap-3" role="group" aria-label="Usos de Corvy">
            <button v-for="u in catalog" :key="u.id" type="button" :aria-pressed="uses.includes(u.id)"
              class="text-left p-4 rounded-lg border cursor-pointer transition-colors"
              :class="uses.includes(u.id) ? 'border-primary bg-soft' : 'border-border bg-surface/70 hover:border-border-strong'"
              @click="toggleUse(u.id)">
              <span class="flex items-center gap-2 font-semibold"><span class="w-4 h-4 rounded-xs border grid place-items-center text-[11px]" :class="uses.includes(u.id) ? 'bg-primary border-primary text-primary-foreground' : 'border-border-strong'" aria-hidden="true">{{ uses.includes(u.id) ? '✓' : '' }}</span>{{ u.label }}</span>
              <span class="block mt-1 pl-6 text-sm text-muted-foreground">{{ u.hint }}</span>
            </button>
          </div>
        </section>

        <!-- 3. Motores de IA -->
        <section v-else-if="step === 2" key="1">
          <h1 id="setup-title" class="m-0 font-display headline text-[34px] md:text-[50px]">Conectemos tus <em>modelos de IA</em></h1>
          <p class="mt-4 max-w-xl text-md text-muted-foreground">Uso los que ya tienes en este PC. Basta con uno; con varios, si a uno se le acaba la cuota sigue el siguiente.</p>
          <p v-if="!eng" class="mt-8 text-md" aria-live="polite">Buscando agy, opencode y Ollama en este PC…</p>
          <ul v-else class="m-0 mt-8 p-0 list-none flex flex-col gap-3" aria-live="polite">
            <li v-for="e in engineRows" :key="e.id" class="flex items-center gap-4 p-4 md:p-5 rounded-lg border transition-colors" :class="e.ready ? 'border-ok/40 bg-ok/5' : 'border-border bg-surface/70'">
              <span class="w-3 h-3 rounded-full shrink-0" :class="e.ready ? 'bg-ok shadow-[0_0_10px] shadow-ok/70' : e.installed ? 'bg-meter-warn' : 'bg-border-strong'" aria-hidden="true"></span>
              <div class="flex-1 min-w-0">
                <div class="font-semibold">{{ e.name }} <span class="font-normal text-muted-foreground">· {{ e.what }}</span></div>
                <div class="text-sm mt-0.5" :class="e.ready ? 'text-ok' : 'text-muted-foreground'">{{ e.state }}</div>
              </div>
              <Button v-if="e.action" variant="secondary" :disabled="!!busy" @click="act(e.action)">{{ busy === e.action ? e.busyLabel : e.actionLabel }}</Button>
            </li>
          </ul>
          <div class="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            <button type="button" class="text-sm font-semibold text-primary bg-transparent border-0 p-0 cursor-pointer hover:underline" :disabled="detecting" @click="detect">{{ detecting ? 'Revisando…' : 'Volver a revisar' }}</button>
            <span v-if="eng && !eng.ready" class="text-sm text-meter-warn">Conecta al menos uno para que pueda responderte.</span>
          </div>
        </section>

        <!-- 4. Navegador -->
        <section v-else-if="step === 3" key="2">
          <h1 id="setup-title" class="m-0 font-display headline text-[34px] md:text-[50px]">Dame acceso a <em>tu navegador</em></h1>
          <p class="mt-4 max-w-xl text-md text-muted-foreground">Con la extensión leo páginas, manejo WhatsApp Web y hago clics por ti. Es opcional y nunca toca sitios de bancos ni pagos.</p>
          <p v-if="eng?.extension.connected" class="mt-8 flex items-center gap-3 text-lg text-ok"><span class="w-3 h-3 rounded-full bg-ok shadow-[0_0_10px] shadow-ok/70" aria-hidden="true"></span>Extensión conectada.</p>
          <ol v-else class="mt-8 pl-5 flex flex-col gap-3 text-md">
            <li>En Chrome, Brave o Edge abre <span class="font-mono text-sm">chrome://extensions</span> (o <span class="font-mono text-sm">brave://extensions</span>).</li>
            <li>Activa el <b>Modo de desarrollador</b>.</li>
            <li>Toca <b>Cargar descomprimida</b> y elige la carpeta <span class="font-mono text-sm break-all">{{ eng?.extension.folder || 'extension' }}</span>.
              <div><Button variant="secondary" class="mt-2" :disabled="!!busy" @click="act('extension-folder')">Abrir la carpeta</Button></div>
            </li>
            <li>Se conecta sola: esta pantalla cambia cuando la detecte.</li>
          </ol>
        </section>

        <!-- 5. Celular -->
        <section v-else-if="step === 4" key="3">
          <h1 id="setup-title" class="m-0 font-display headline text-[34px] md:text-[50px]">Llévame en <em>el celular</em></h1>
          <p class="mt-4 max-w-xl text-md text-muted-foreground">Instala la app corvyOS (Android) y escanea un QR: queda vinculada a este PC sin escribir nada. Para usarla fuera de casa te guío con Tailscale. También puedes hacerlo después desde el ícono del teléfono en el panel.</p>
          <Button class="mt-8" variant="secondary" size="lg" @click="openMobileModal()">Vincular ahora</Button>
        </section>

        <!-- 6. Listo -->
        <section v-else key="4">
          <img :src="LOGO" alt="" class="logo-hero w-20 h-20 rounded-xl" width="80" height="80">
          <h1 id="setup-title" class="mt-6 m-0 font-display headline text-[40px] md:text-[60px]">Todo listo{{ name.trim() ? `, ${name.trim()}` : '' }}.</h1>
          <ul class="mt-8 p-0 list-none grid sm:grid-cols-2 gap-2.5 text-md">
            <li v-for="r in summary" :key="r.label" class="flex items-center gap-3 px-4 py-3 rounded-md border border-border bg-surface/70">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="r.ok ? 'bg-ok' : 'bg-border-strong'" aria-hidden="true"></span>
              <span>{{ r.label }}</span><span class="ml-auto text-sm" :class="r.ok ? 'text-ok' : 'text-muted-foreground'">{{ r.ok ? 'conectado' : 'pendiente' }}</span>
            </li>
          </ul>
          <p class="mt-6 text-md text-muted-foreground">Prueba escribiéndome en el Chat: "¿cómo está mi PC?" o "pásame el último PDF que bajé".</p>
        </section>
      </Transition>
    </main>

    <footer class="shrink-0 w-full max-w-3xl mx-auto px-6 md:px-12 pb-8">
      <div class="flex gap-1.5 mb-6" aria-hidden="true">
        <span v-for="(s, i) in STEPS" :key="s" class="h-1 flex-1 rounded-full transition-colors duration-300" :class="i <= step ? 'bg-primary' : 'bg-border'"></span>
      </div>
      <div class="flex items-center justify-between gap-3">
        <Button v-if="step > 0" variant="ghost" @click="step--">Atrás</Button><span v-else></span>
        <div class="flex gap-2">
          <Button v-if="step === 3 || step === 4" variant="ghost" @click="next">Saltar</Button>
          <Button v-if="step < STEPS.length - 1" size="lg" :disabled="step === 2 && !eng" @click="next">Continuar</Button>
          <Button v-else size="lg" :disabled="saving" @click="finish">{{ saving ? 'Guardando…' : 'Empezar a usar Corvy' }}</Button>
        </div>
      </div>
    </footer>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { api, openMobileModal, toast } from '@/store';
import Button from '@/components/ui/Button.vue';
// Lo sirve el servidor de Corvy (carpeta assets/), no Vite.
const LOGO = '/assets/corvy.jpg';

// preview: ?setup=nuevo, el asistente como lo ve alguien nuevo; parte vacío y no guarda nada (tus datos quedan intactos).
const props = defineProps({ ownerName: { type: String, default: '' }, preview: { type: Boolean, default: false } });
const emit = defineEmits(['done']);
const STEPS = ['nombre', 'usos', 'motores', 'navegador', 'celular', 'listo'];
const step = ref(0);
const name = ref(props.ownerName);
const nameInput = ref(null);
const nameError = ref(false);
const hasName = computed(() => name.value.trim().length > 0);
const eng = ref(null);
const catalog = ref([]);
const uses = ref([]);
let usesLoaded = false;
const toggleUse = (id) => { uses.value = uses.value.includes(id) ? uses.value.filter((u) => u !== id) : [...uses.value, id]; };
const busy = ref('');
const detecting = ref(false);
const saving = ref(false);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let timer = null;

const engineRows = computed(() => {
  const e = eng.value;
  if (!e) return [];
  return [
    {
      id: 'agy', name: 'Antigravity (agy)', what: 'Gemini y Claude, con navegador y PC', ...e.agy,
      state: e.agy.ready ? `Conectado: ${e.agy.models} modelos (${e.agy.sample.join(', ')})` : e.agy.installed ? 'Instalado, falta iniciar sesión con tu cuenta de Google' : 'No instalado',
      action: e.agy.ready ? null : 'agy-login', actionLabel: e.agy.installed ? 'Iniciar sesión' : 'Descargar', busyLabel: 'Abriendo…'
    },
    {
      id: 'opencode', name: 'opencode', what: 'modelos gratuitos sin clave', ...e.opencode,
      state: e.opencode.ready ? `Conectado: ${e.opencode.models} modelos` : e.opencode.installed ? 'Instalado, sin modelos todavía (revisa tu conexión)' : 'No instalado',
      action: e.opencode.installed ? null : 'opencode-install', actionLabel: 'Instalar', busyLabel: 'Instalando… (1-2 min)'
    },
    {
      id: 'ollama', name: 'Ollama', what: 'modelos en tu propio PC', ...e.ollama,
      state: e.ollama.ready ? `Conectado: ${e.ollama.sample.join(', ')}` : e.ollama.installed ? 'Abierto, pero sin modelos: ollama pull qwen3:8b' : 'No instalado o cerrado',
      action: e.ollama.ready ? null : 'ollama-install', actionLabel: 'Descargar', busyLabel: 'Abriendo…'
    }
  ];
});

const summary = computed(() => [
  ...engineRows.value.map((e) => ({ label: e.name, ok: e.ready })),
  { label: 'Extensión del navegador', ok: !!eng.value?.extension.connected }
]);

async function detect() {
  detecting.value = true;
  try {
    const r = await api('/api/setup?detect=1');
    eng.value = r.engines;
    catalog.value = r.usesCatalog || [];
    if (!usesLoaded) { uses.value = props.preview ? [] : (r.uses || []); usesLoaded = true; }
  } catch (e) { toast(e.message); } finally { detecting.value = false; }
}

async function act(action) {
  busy.value = action;
  try {
    const r = await api('/api/setup', 'POST', { action });
    if (r.message) toast(r.message);
  } catch (e) { toast(e.message); } finally { busy.value = ''; detect(); }
}

function next() {
  if (step.value === 0) {
    // El nombre o alias es obligatorio: sin él no se avanza.
    if (!hasName.value) { nameError.value = true; nameInput.value?.focus(); return; }
    if (!props.preview) api('/api/setup', 'POST', { ownerName: name.value }).catch(() => {});
  }
  if (step.value === 1 && !props.preview) api('/api/setup', 'POST', { uses: uses.value }).catch(() => {});
  step.value++;
}

async function finish() {
  if (!hasName.value) { step.value = 0; nameError.value = true; return; }
  if (props.preview) { toast('Modo de prueba: no se guardó nada'); emit('done', ''); return; }
  saving.value = true;
  try {
    await api('/api/setup', 'POST', { ownerName: name.value, uses: uses.value, done: true });
    emit('done', name.value.trim());
  } catch (e) { toast(e.message); } finally { saving.value = false; }
}

// En los pasos de motores y navegador se revisa solo cada 6 s mientras el usuario instala o inicia sesión.
watch(step, (s) => {
  clearInterval(timer);
  if (s === 2 || s === 3) timer = setInterval(() => { if (!detecting.value && !busy.value) detect(); }, 6000);
});
onMounted(() => { detect(); nextTick(() => nameInput.value?.focus()); });
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
/* Brillos suaves de la paleta salvia sobre el fondo del tema */
.setup {
  background:
    radial-gradient(900px 520px at 12% -10%, color-mix(in srgb, var(--col-3) 70%, transparent), transparent 60%),
    radial-gradient(800px 600px at 100% 110%, color-mix(in srgb, var(--color-accent-soft) 80%, transparent), transparent 60%),
    var(--bg);
}
.logo-hero { box-shadow: 0 0 0 1px var(--border-strong), 0 20px 50px -14px color-mix(in srgb, var(--col-2) 35%, transparent); }
.step-enter-active, .step-leave-active { transition: opacity 0.28s ease, transform 0.28s cubic-bezier(0.2, 0.7, 0.1, 1); }
.step-enter-from { opacity: 0; transform: translateY(14px); }
.step-leave-to { opacity: 0; transform: translateY(-8px); }
</style>
