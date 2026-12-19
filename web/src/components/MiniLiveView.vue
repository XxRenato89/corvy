<template>
  <div class="flex flex-col flex-1 min-h-0 min-w-0 gap-2 [@media(max-height:440px)]:min-h-88">
    <div class="flex flex-wrap items-center justify-between gap-2 bg-surface border border-border rounded-xl px-2.5 sm:px-3 py-2 shrink-0 min-w-0">
      <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
        <Monitor class="w-4 h-4 text-primary shrink-0" />
        <select
          v-model="selectedId"
          aria-label="PC para la vista en vivo"
          class="bg-surface-2 border border-border rounded-lg px-2 py-1 text-xs text-foreground min-w-0 max-w-[130px] sm:max-w-[160px] truncate"
          :disabled="nodes.length === 0"
        >
          <option v-if="nodes.length === 0" value="">Sin PCs conectados</option>
          <option v-for="n in nodes" :key="n.id" :value="n.id">
            {{ n.hostname || n.id }} ({{ n.online ? 'ON' : 'OFF' }})
          </option>
        </select>
        <select
          v-model="preset"
          aria-label="Calidad de la vista en vivo"
          class="bg-surface-2 border border-border rounded-lg px-2 py-1 text-xs text-foreground min-w-0"
        >
          <option value="fluido">Fluido (20 fps)</option>
          <option value="ahorro">Ahorro (10 fps)</option>
        </select>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 max-w-full">
        <div
          class="inline-flex items-center bg-surface-2 border border-border rounded-lg p-0.5 shrink-0"
          role="group"
          aria-label="Modo de control"
        >
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2 py-1 rounded-md text-2xs font-medium cursor-pointer transition-colors"
            :class="controlMode === 'touch' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="controlMode === 'touch'"
            title="Modo Toque (tocar pantalla hace clic)"
            @click="toggleControlMode('touch')"
          >
            <MousePointer class="w-3 h-3 shrink-0" />
            <span>Toque</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2 py-1 rounded-md text-2xs font-medium cursor-pointer transition-colors"
            :class="controlMode === 'trackpad' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="controlMode === 'trackpad'"
            title="Modo Trackpad (arrastrar mueve el cursor)"
            @click="toggleControlMode('trackpad')"
          >
            <Touchpad class="w-3 h-3 shrink-0" />
            <span>Trackpad</span>
          </button>
        </div>

        <Button
          variant="secondary"
          size="iconSm"
          aria-label="Captura rápida"
          title="Captura rápida"
          :disabled="!selectedNode || (!streaming && !selectedNode.online) || capturing"
          @click="quickCapture"
        >
          <Camera class="w-3.5 h-3.5" />
        </Button>

        <Button
          :variant="clipboardOpen ? 'default' : 'secondary'"
          size="iconSm"
          aria-label="Portapapeles remoto"
          title="Portapapeles remoto"
          :aria-expanded="clipboardOpen"
          :disabled="!selectedNode || !selectedNode.online"
          @click="clipboardOpen = !clipboardOpen"
        >
          <Clipboard class="w-3.5 h-3.5" />
        </Button>

        <Button
          v-if="!streaming"
          variant="default"
          size="sm"
          :disabled="!selectedNode || !selectedNode.online || busy"
          @click="startStream"
        >
          <Play class="w-3.5 h-3.5" />
          <span>Iniciar</span>
        </Button>
        <Button
          v-else
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="stopStream"
        >
          <Square class="w-3.5 h-3.5" />
          <span>Detener</span>
        </Button>
        <Button
          variant="secondary"
          size="iconSm"
          aria-label="Actualizar lista"
          title="Actualizar PCs"
          @click="loadNodes"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin': loading }" />
        </Button>
      </div>
    </div>

    <div
      v-if="clipboardOpen"
      class="bg-surface border border-border rounded-xl p-2.5 flex flex-col gap-2 shrink-0 min-w-0"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Portapapeles remoto</span>
        <button
          type="button"
          class="p-1 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
          aria-label="Cerrar portapapeles"
          @click="clipboardOpen = false"
        >
          <X class="w-3.5 h-3.5" />
        </button>
      </div>
      <textarea
        v-model="clipboardText"
        rows="2"
        placeholder="Escribe texto para enviar al PC remoto o presiona Traer..."
        class="w-full min-w-0 bg-surface-2 border border-border rounded-lg px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary resize-none"
      />
      <div class="flex items-center justify-end gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          :disabled="clipBusy || !selectedNode?.online"
          @click="pullClipboard"
        >
          <Download class="w-3.5 h-3.5" />
          <span>Traer</span>
        </Button>
        <Button
          variant="default"
          size="sm"
          :disabled="clipBusy || !clipboardText || !selectedNode?.online"
          @click="pushClipboard"
        >
          <Upload class="w-3.5 h-3.5" />
          <span>Enviar</span>
        </Button>
      </div>
    </div>

    <div
      class="relative flex-1 min-h-0 min-w-0 bg-surface border border-border rounded-xl overflow-hidden flex items-center justify-center"
      :class="controlMode === 'trackpad' ? 'touch-none cursor-grab active:cursor-grabbing' : ''"
      @pointerdown="onTrackpadDown"
      @pointermove="onTrackpadMove"
      @pointerup="onTrackpadUp"
      @pointercancel="onTrackpadCancel"
    >
      <img
        v-if="streaming && streamUrl"
        ref="imgRef"
        :src="streamUrl"
        alt="Pantalla en vivo"
        draggable="false"
        class="w-full h-full object-contain select-none"
        :class="controlMode === 'touch' ? 'cursor-crosshair touch-none' : ''"
        @click="onVideoClick"
      />
      <div v-else class="flex flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground">
        <Monitor class="w-8 h-8 opacity-40" />
        <p class="text-xs">
          {{ selectedNode?.online ? 'Presiona Iniciar para ver la pantalla en tiempo real.' : 'No hay ningún PC Mini-Corvy en línea ahora.' }}
        </p>
        <p v-if="statusMsg" class="text-2xs text-primary">{{ statusMsg }}</p>
      </div>
      <div
        v-if="streaming && statusMsg"
        class="absolute bottom-2 left-2 right-2 sm:right-auto max-w-full px-2.5 py-1 rounded-lg bg-surface-2/90 border border-border text-2xs text-foreground truncate pointer-events-none"
      >
        {{ statusMsg }}
      </div>
    </div>

    <div
      v-if="controlMode === 'trackpad'"
      class="flex items-center gap-1.5 bg-surface border border-border rounded-xl p-1.5 shrink-0 min-w-0"
    >
      <Button
        variant="secondary"
        size="sm"
        class="flex-1 min-w-0"
        :disabled="!selectedNode?.online"
        @click="sendTrackpadClick('left', false)"
      >
        Clic
      </Button>
      <Button
        variant="secondary"
        size="sm"
        class="flex-1 min-w-0"
        :disabled="!selectedNode?.online"
        @click="sendTrackpadClick('right', false)"
      >
        Clic der.
      </Button>
      <Button
        variant="secondary"
        size="sm"
        class="flex-1 min-w-0"
        :disabled="!selectedNode?.online"
        @click="sendTrackpadClick('left', true)"
      >
        Doble clic
      </Button>
    </div>

    <form class="flex items-center gap-2 shrink-0 min-w-0" @submit.prevent="sendInstruction">
      <input
        v-model="instruction"
        type="text"
        placeholder="Mandar indicación al PC o a Corvy..."
        class="flex-1 min-w-0 bg-surface border border-border rounded-xl px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
      />
      <Button
        type="submit"
        variant="default"
        size="iconSm"
        aria-label="Enviar indicación"
        title="Enviar indicación"
        :disabled="!instruction.trim() || sending"
      >
        <Send class="w-3.5 h-3.5" />
      </Button>
    </form>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import {
  Monitor, Play, Square, RefreshCw, MousePointer, Touchpad,
  Camera, Clipboard, Send, X, Download, Upload,
} from 'lucide-vue-next';
import Button from '@/components/ui/Button.vue';

async function apiJson(url, method = 'GET', body = null) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

const nodes = ref([]);
const selectedId = ref('');
const preset = ref('fluido');
const streaming = ref(false);
const streamNonce = ref(0);
const controlMode = ref(''); // '' | 'touch' | 'trackpad'
const loading = ref(false);
const busy = ref(false);
const capturing = ref(false);
const clipboardOpen = ref(false);
const clipboardText = ref('');
const clipBusy = ref(false);
const statusMsg = ref('');
const instruction = ref('');
const sending = ref(false);
const imgRef = ref(null);

let statusTimer = null;
function setStatus(msg) {
  statusMsg.value = msg;
  clearTimeout(statusTimer);
  if (msg) {
    statusTimer = setTimeout(() => { statusMsg.value = ''; }, 4000);
  }
}

const selectedNode = computed(() => nodes.value.find((n) => n.id === selectedId.value) || null);

const streamUrl = computed(() => {
  if (!streaming.value || !selectedId.value) return '';
  return `/api/mini/stream/${encodeURIComponent(selectedId.value)}?t=${streamNonce.value}`;
});

function toggleControlMode(mode) {
  controlMode.value = controlMode.value === mode ? '' : mode;
}

async function loadNodes() {
  loading.value = true;
  try {
    const res = await apiJson('/api/mini');
    nodes.value = res.nodes || [];
    if (!selectedId.value && nodes.value.length > 0) {
      const online = nodes.value.find((n) => n.online);
      selectedId.value = (online || nodes.value[0]).id;
    }
  } catch (e) {
    setStatus(e.message || 'Error al cargar nodos');
  } finally {
    loading.value = false;
  }
}

async function startStream() {
  if (!selectedId.value) return;
  busy.value = true;
  setStatus('');
  try {
    const opts = preset.value === 'fluido'
      ? { fps: 20, width: 1280, quality: 6 }
      : { fps: 10, width: 960, quality: 10 };
    await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'stream_start',
      payload: opts,
    });
    streamNonce.value = Date.now();
    streaming.value = true;
  } catch (e) {
    setStatus(e.message || 'No se pudo iniciar el stream');
  } finally {
    busy.value = false;
  }
}

async function stopStream() {
  if (!selectedId.value) return;
  busy.value = true;
  streaming.value = false;
  try {
    await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'stream_stop',
      payload: {},
    });
  } catch {}
  busy.value = false;
}

// Estado del cursor virtual para modo Trackpad
const cursorPos = ref({ x: 960, y: 540 });
let trackPointerId = null;
let lastPointer = null;
let totalDragDist = 0;
let lastMoveSentAt = 0;
let pendingMoveTimer = null;

function flushMouseMove() {
  if (!selectedId.value) return;
  lastMoveSentAt = Date.now();
  apiJson('/api/mini', 'POST', {
    action: 'exec',
    nodeId: selectedId.value,
    type: 'mouse_move',
    payload: { x: cursorPos.value.x, y: cursorPos.value.y },
  }).catch(() => {});
}

function onTrackpadDown(ev) {
  if (controlMode.value !== 'trackpad' || !selectedId.value) return;
  trackPointerId = ev.pointerId;
  lastPointer = { x: ev.clientX, y: ev.clientY };
  totalDragDist = 0;
  ev.currentTarget?.setPointerCapture?.(ev.pointerId);
}

function onTrackpadMove(ev) {
  if (controlMode.value !== 'trackpad' || ev.pointerId !== trackPointerId || !lastPointer) return;
  const dx = ev.clientX - lastPointer.x;
  const dy = ev.clientY - lastPointer.y;
  lastPointer = { x: ev.clientX, y: ev.clientY };
  totalDragDist += Math.hypot(dx, dy);

  const sensitivity = 2;
  cursorPos.value = {
    x: Math.max(0, Math.min(1920, Math.round(cursorPos.value.x + dx * sensitivity))),
    y: Math.max(0, Math.min(1080, Math.round(cursorPos.value.y + dy * sensitivity))),
  };

  const now = Date.now();
  if (now - lastMoveSentAt >= 70) {
    clearTimeout(pendingMoveTimer);
    pendingMoveTimer = null;
    flushMouseMove();
  } else if (!pendingMoveTimer) {
    pendingMoveTimer = setTimeout(() => {
      pendingMoveTimer = null;
      flushMouseMove();
    }, 70 - (now - lastMoveSentAt));
  }
}

function onTrackpadUp(ev) {
  if (controlMode.value !== 'trackpad' || ev.pointerId !== trackPointerId) return;
  trackPointerId = null;
  lastPointer = null;
  if (pendingMoveTimer) {
    clearTimeout(pendingMoveTimer);
    pendingMoveTimer = null;
    flushMouseMove();
  }
  if (totalDragDist < 6) {
    sendTrackpadClick('left', false);
  }
}

function onTrackpadCancel(ev) {
  if (ev.pointerId === trackPointerId) {
    trackPointerId = null;
    lastPointer = null;
  }
}

async function sendTrackpadClick(button = 'left', doubleClick = false) {
  if (!selectedId.value) return;
  try {
    await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'mouse_click',
      payload: { button, double: doubleClick },
    });
  } catch {}
}

async function onVideoClick(ev) {
  if (controlMode.value !== 'touch' || !imgRef.value || !selectedId.value) return;
  const rect = imgRef.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const rx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
  const x = Math.round(rx * 1920);
  const y = Math.round(ry * 1080);
  cursorPos.value = { x, y };
  try {
    await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'mouse_click',
      payload: { x, y, button: 'left' },
    });
  } catch {}
}

async function quickCapture() {
  if (!selectedId.value) return;
  capturing.value = true;
  try {
    const img = imgRef.value;
    if (streaming.value && img && img.complete && img.naturalWidth > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `captura-${selectedId.value}-${Date.now()}.png`;
      a.click();
      setStatus('Frame descargado.');
      return;
    }
    const res = await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'screenshot',
      payload: {},
      wait: true,
      timeoutMs: 15000,
    });
    setStatus(res.result?.message || 'Captura guardada en Corvy.');
  } catch (e) {
    setStatus(e.message || 'No se pudo capturar la pantalla');
  } finally {
    capturing.value = false;
  }
}

async function pullClipboard() {
  if (!selectedId.value) return;
  clipBusy.value = true;
  try {
    const res = await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'clipboard_get',
      payload: {},
      wait: true,
      timeoutMs: 8000,
    });
    const text = res.result?.stdout ?? '';
    clipboardText.value = text;
    if (text && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setStatus(text ? 'Portapapeles remoto copiado.' : 'El portapapeles remoto está vacío.');
  } catch (e) {
    setStatus(e.message || 'Error al leer portapapeles');
  } finally {
    clipBusy.value = false;
  }
}

async function pushClipboard() {
  if (!selectedId.value || !clipboardText.value) return;
  clipBusy.value = true;
  try {
    await apiJson('/api/mini', 'POST', {
      action: 'exec',
      nodeId: selectedId.value,
      type: 'clipboard_set',
      payload: { text: clipboardText.value },
      wait: true,
      timeoutMs: 8000,
    });
    setStatus('Texto enviado al portapapeles remoto.');
  } catch (e) {
    setStatus(e.message || 'Error al enviar al portapapeles');
  } finally {
    clipBusy.value = false;
  }
}

async function sendInstruction() {
  const text = instruction.value.trim();
  if (!text) return;
  sending.value = true;
  try {
    await apiJson('/api/chat', 'POST', { message: text });
    instruction.value = '';
    setStatus('Indicación enviada a Corvy.');
  } catch (e) {
    setStatus(e.message || 'Error al enviar indicación');
  } finally {
    sending.value = false;
  }
}

onMounted(loadNodes);
onBeforeUnmount(() => {
  clearTimeout(statusTimer);
  clearTimeout(pendingMoveTimer);
  if (streaming.value) stopStream();
});
</script>
