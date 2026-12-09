<template>
  <Teleport to="body">
    <div
      v-if="fileViewer.open"
      class="fixed inset-0 z-[110] flex flex-col bg-[#0b0d14]/97 text-white select-none"
      role="dialog"
      aria-modal="true"
      :aria-label="`Visor de archivo: ${fileName}`"
      @touchstart.passive="onTouchStart"
      @touchend="onTouchEnd"
    >
      <!-- Barra superior -->
      <header class="flex items-center gap-2 px-2.5 sm:px-4 py-2 border-b border-white/10 bg-[#111420]/90 backdrop-blur-md shrink-0">
        <button
          type="button"
          class="size-10 shrink-0 inline-flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 border-0 text-white cursor-pointer transition-colors"
          aria-label="Cerrar visor"
          title="Cerrar (Esc)"
          @click="closeFileViewer()"
        >
          <X class="size-5" aria-hidden="true" />
        </button>

        <div class="min-w-0 flex-1 flex items-center gap-2">
          <span
            v-if="meta.badge"
            class="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase"
            :class="meta.tone"
          >{{ meta.badge }}</span>
          <span class="truncate text-sm font-medium text-white/95" :title="fileName">{{ fileName }}</span>
        </div>

        <!-- Controles de navegación (PDF / PPTX / Galería de imágenes) -->
        <div
          v-if="showPageNav && viewLayout === 'single'"
          class="hidden sm:flex items-center gap-1 px-1.5 py-1 rounded-full bg-white/10 text-xs tabular-nums"
        >
          <button
            type="button"
            class="size-7 inline-flex items-center justify-center rounded-full hover:bg-white/15 border-0 bg-transparent text-white cursor-pointer disabled:opacity-35 disabled:cursor-default"
            :disabled="!canPrev"
            aria-label="Anterior"
            @click="goPrev"
          >
            <ChevronLeft class="size-4" aria-hidden="true" />
          </button>
          <span class="px-1.5 min-w-12 text-center">{{ navCurrent }} / {{ navTotal }}</span>
          <button
            type="button"
            class="size-7 inline-flex items-center justify-center rounded-full hover:bg-white/15 border-0 bg-transparent text-white cursor-pointer disabled:opacity-35 disabled:cursor-default"
            :disabled="!canNext"
            aria-label="Siguiente"
            @click="goNext"
          >
            <ChevronRight class="size-4" aria-hidden="true" />
          </button>
        </div>

        <!-- Alternar vista Diapositiva / Cuadrícula (para PDF y Presentaciones) -->
        <button
          v-if="canToggleGrid && !loading && !error"
          type="button"
          class="inline-flex items-center gap-1.5 h-9 px-3 rounded-full border-0 text-xs font-medium cursor-pointer transition-colors"
          :class="viewLayout === 'grid' ? 'bg-primary text-primary-foreground' : 'bg-white/10 hover:bg-white/20 text-white'"
          :title="viewLayout === 'single' ? 'Ver todas en cuadrícula' : 'Volver a vista individual'"
          @click="toggleViewLayout"
        >
          <component :is="viewLayout === 'single' ? LayoutGrid : Presentation" class="size-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">{{ viewLayout === 'single' ? 'Cuadrícula' : (isDeck ? 'Diapositiva' : 'Página') }}</span>
        </button>

        <!-- Alternar motor LibreOffice / Vista rápida para DOCX y PPTX -->
        <button
          v-if="(kind === 'pptx' || kind === 'docx') && !loading"
          type="button"
          class="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full border-0 text-xs font-medium cursor-pointer transition-colors"
          :class="useLibrePdf ? 'bg-white/15 text-white' : 'bg-white/10 hover:bg-white/20 text-white/80'"
          :title="useLibrePdf ? 'Cambiar a motor rápido del navegador' : 'Renderizar con LibreOffice (fidelidad exacta)'"
          @click="toggleLibrePdf"
        >
          <span>{{ useLibrePdf ? 'LibreOffice' : 'Motor rápido' }}</span>
        </button>

        <!-- Controles de zoom (Imagen / PDF / DOCX) -->
        <div
          v-if="supportsZoom && viewLayout === 'single' && !loading && !error"
          class="hidden md:flex items-center gap-0.5 px-1 py-1 rounded-full bg-white/10 text-xs tabular-nums"
        >
          <button
            type="button"
            class="size-7 inline-flex items-center justify-center rounded-full hover:bg-white/15 border-0 bg-transparent text-white cursor-pointer disabled:opacity-35"
            :disabled="zoom <= 50"
            aria-label="Alejar"
            title="Alejar (-)"
            @click="adjustZoom(-25)"
          >
            <ZoomOut class="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="px-1.5 h-7 rounded-full hover:bg-white/15 border-0 bg-transparent text-white text-xs cursor-pointer"
            title="Restablecer zoom"
            @click="resetZoom"
          >{{ zoom }}%</button>
          <button
            type="button"
            class="size-7 inline-flex items-center justify-center rounded-full hover:bg-white/15 border-0 bg-transparent text-white cursor-pointer disabled:opacity-35"
            :disabled="zoom >= 250"
            aria-label="Acercar"
            title="Acercar (+)"
            @click="adjustZoom(25)"
          >
            <ZoomIn class="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <!-- Compartir (app móvil o Web Share) y Descargar -->
        <button
          v-if="inApp || canWebShare"
          type="button"
          class="size-10 shrink-0 inline-flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 border-0 text-white cursor-pointer transition-colors"
          aria-label="Guardar o compartir archivo"
          title="Guardar o compartir archivo"
          @click="shareCurrent"
        >
          <Share2 class="size-4.5" aria-hidden="true" />
        </button>
        <a
          v-if="!inApp"
          :href="downloadHref(currentPath)"
          :download="fileName"
          class="h-10 px-3 sm:px-3.5 shrink-0 inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-medium no-underline transition-colors"
          :aria-label="`Descargar ${fileName}`"
          title="Descargar"
        >
          <Download class="size-4" aria-hidden="true" />
          <span class="hidden sm:inline">Descargar</span>
        </a>
      </header>

      <!-- Área principal -->
      <div
        class="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden"
        @click.self="closeFileViewer()"
      >
        <!-- Estado de carga -->
        <div
          v-if="loading"
          class="flex flex-col items-center justify-center gap-3 p-6 text-center text-white/80"
        >
          <Loader2 class="size-8 animate-spin text-primary" aria-hidden="true" />
          <div class="text-sm font-medium">{{ loadingLabel }}</div>
        </div>

        <!-- Estado de error -->
        <div
          v-else-if="error"
          class="max-w-md mx-4 p-6 rounded-2xl border border-white/15 bg-white/5 text-center flex flex-col items-center gap-3"
        >
          <AlertTriangle class="size-8 text-amber-400" aria-hidden="true" />
          <div class="text-sm font-semibold text-white">No se pudo previsualizar este archivo</div>
          <p class="m-0 text-xs text-white/70 leading-relaxed">{{ error }}</p>
          <div class="flex flex-wrap items-center justify-center gap-2 mt-1">
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 border-0 text-xs font-semibold text-white cursor-pointer"
              @click="reloadCurrent"
            >Reintentar</button>
            <a
              :href="downloadHref(currentPath)"
              :download="fileName"
              class="h-9 px-4 inline-flex items-center gap-1.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold no-underline"
            >
              <Download class="size-3.5" aria-hidden="true" />
              Descargar archivo
            </a>
          </div>
        </div>

        <!-- IMAGEN -->
        <div
          v-show="!loading && !error && effectiveKind === 'image'"
          class="w-full h-full overflow-auto flex items-center justify-center p-3 sm:p-6"
          @click.self="closeFileViewer()"
        >
          <img
            v-if="effectiveKind === 'image'"
            :src="inlineHref(currentPath)"
            :alt="fileName"
            class="transition-transform duration-150 object-contain rounded-sm"
            :style="zoom === 100 ? { maxWidth: '100%', maxHeight: '100%' } : { width: `${zoom}%`, maxWidth: 'none', maxHeight: 'none' }"
            @error="onMediaError('No se pudo cargar la imagen.')"
          >
        </div>

        <!-- VIDEO -->
        <div
          v-if="!loading && !error && effectiveKind === 'video'"
          class="w-full h-full flex items-center justify-center p-3 sm:p-6"
          @click.self="closeFileViewer()"
        >
          <video
            :key="currentPath"
            :src="inlineHref(currentPath)"
            controls
            autoplay
            playsinline
            class="max-w-full max-h-full rounded-xl bg-black shadow-2xl outline-none"
            @error="onMediaError('Tu navegador no soporta este formato de video. Puedes descargarlo para verlo en el PC.')"
          />
        </div>

        <!-- PDF / PRESENTACIÓN LIBREOFFICE (Vista individual) -->
        <div
          v-show="!loading && !error && effectiveKind === 'pdf' && viewLayout === 'single'"
          class="w-full h-full overflow-auto flex justify-center items-center p-4 sm:p-6"
          @click.self="closeFileViewer()"
        >
          <canvas
            ref="pdfCanvasEl"
            class="bg-white rounded-lg shadow-[0_20px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/10 block mx-auto"
          />
        </div>

        <!-- PDF / PRESENTACIÓN LIBREOFFICE (Vista cuadrícula limpia) -->
        <div
          v-if="!loading && !error && effectiveKind === 'pdf' && viewLayout === 'grid'"
          class="w-full h-full overflow-y-auto p-4 sm:p-6"
        >
          <div class="max-w-6xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <button
              v-for="n in pdfTotal"
              :key="n"
              type="button"
              class="group flex flex-col gap-2 p-2.5 rounded-xl border bg-white/[0.04] hover:bg-white/[0.08] text-left cursor-pointer transition-all"
              :class="n === pdfPage ? 'border-primary ring-1 ring-primary/50' : 'border-white/10 hover:border-white/25'"
              @click="selectPdfPage(n, true)"
            >
              <div class="relative w-full aspect-video rounded-lg overflow-hidden bg-black/50 flex items-center justify-center">
                <img
                  v-if="pdfThumbs[n]"
                  :src="pdfThumbs[n]"
                  :alt="`${isDeck ? 'Diapositiva' : 'Página'} ${n}`"
                  class="w-full h-full object-contain"
                >
                <Loader2 v-else class="size-5 animate-spin text-white/40" aria-hidden="true" />
              </div>
              <div class="flex items-center justify-between px-1 text-xs">
                <span class="font-medium text-white/90">{{ isDeck ? 'Diapositiva' : 'Página' }} {{ n }}</span>
                <span class="text-[11px] text-white/45 tabular-nums">{{ n }} / {{ pdfTotal }}</span>
              </div>
            </button>
          </div>
        </div>

        <!-- DOCX (motor rápido del navegador) -->
        <div
          v-show="!loading && !error && effectiveKind === 'docx'"
          class="w-full h-full overflow-auto p-3 sm:p-6 select-text"
          @click.self="closeFileViewer()"
        >
          <div
            class="mx-auto origin-top transition-transform duration-150"
            :style="zoom !== 100 ? { transform: `scale(${zoom / 100})`, width: `${10000 / zoom}%` } : undefined"
          >
            <div ref="docxStyleEl" />
            <div ref="docxBodyEl" class="corvy-docx-host" />
          </div>
        </div>

        <!-- PPTX (motor rápido del navegador / respaldo sin LibreOffice) -->
        <div
          v-show="!loading && !error && effectiveKind === 'pptx'"
          class="w-full h-full overflow-auto flex justify-center p-2 sm:p-6 select-text"
          :class="viewLayout === 'grid' ? 'items-start' : 'items-center'"
          @click.self="closeFileViewer()"
        >
          <!-- Respaldo limpio con texto extraído si pptx-preview no pudo renderizar -->
          <div v-if="pptxFallbackSlides.length" class="w-full max-w-3xl mx-auto flex flex-col gap-4 py-2">
            <template v-if="viewLayout === 'single'">
              <article class="p-5 sm:p-8 rounded-2xl border border-white/15 bg-[#161a28] shadow-2xl min-h-[260px] flex flex-col gap-3">
                <div class="flex items-center justify-between text-xs text-white/50">
                  <span>Diapositiva {{ pptxSlide }} de {{ pptxFallbackSlides.length }}</span>
                  <span class="px-2 py-0.5 rounded bg-white/10 text-[10px]">Vista rápida sin LibreOffice</span>
                </div>
                <h3 v-if="pptxFallbackSlides[pptxSlide - 1]?.title" class="m-0 text-lg sm:text-xl font-bold text-white leading-snug">
                  {{ pptxFallbackSlides[pptxSlide - 1].title }}
                </h3>
                <ul v-if="pptxFallbackSlides[pptxSlide - 1]?.lines?.length" class="m-0 pl-5 flex flex-col gap-1.5 text-sm text-white/85 leading-relaxed">
                  <li v-for="(ln, idx) in pptxFallbackSlides[pptxSlide - 1].lines" :key="idx">{{ ln }}</li>
                </ul>
                <p v-else class="m-0 text-xs text-white/50 italic">(Diapositiva visual sin texto extraíble)</p>
              </article>
            </template>
            <template v-else>
              <button
                v-for="(sl, i) in pptxFallbackSlides"
                :key="i"
                type="button"
                class="w-full text-left p-4 rounded-xl border bg-[#161a28] hover:border-primary/60 cursor-pointer transition-colors"
                :class="i + 1 === pptxSlide ? 'border-primary' : 'border-white/10'"
                @click="pptxSlide = i + 1; viewLayout = 'single'"
              >
                <div class="text-[11px] text-white/50 mb-1">Diapositiva {{ i + 1 }}</div>
                <div v-if="sl.title" class="text-sm font-semibold text-white mb-1">{{ sl.title }}</div>
                <div v-for="(ln, idx) in sl.lines.slice(0, 4)" :key="idx" class="text-xs text-white/75 truncate">• {{ ln }}</div>
              </button>
            </template>
          </div>
          <div
            v-else
            ref="pptxHostEl"
            class="corvy-pptx-host max-w-full"
            :class="viewLayout === 'single' ? 'corvy-pptx-slide-mode' : 'corvy-pptx-list-mode'"
          />
        </div>

        <!-- Flechas laterales flotantes -->
        <button
          v-if="showSideArrows && canPrev"
          type="button"
          class="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 size-11 inline-flex items-center justify-center rounded-full bg-black/60 hover:bg-black/80 border border-white/15 text-white cursor-pointer transition-colors"
          aria-label="Anterior"
          @click="goPrev"
        >
          <ChevronLeft class="size-6" aria-hidden="true" />
        </button>
        <button
          v-if="showSideArrows && canNext"
          type="button"
          class="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 size-11 inline-flex items-center justify-center rounded-full bg-black/60 hover:bg-black/80 border border-white/15 text-white cursor-pointer transition-colors"
          aria-label="Siguiente"
          @click="goNext"
        >
          <ChevronRight class="size-6" aria-hidden="true" />
        </button>
      </div>

      <!-- Tira de miniaturas inferior (Imágenes o Diapositivas/Páginas PDF) -->
      <footer
        v-if="showThumbStrip || showPdfThumbStrip || showMobileFooter"
        class="shrink-0 border-t border-white/10 bg-[#111420]/90 backdrop-blur-md px-3 py-2"
      >
        <!-- Miniaturas de galería de imágenes -->
        <div v-if="showThumbStrip" class="flex gap-2 overflow-x-auto justify-start sm:justify-center">
          <button
            v-for="(f, i) in fileViewer.list"
            :key="f"
            type="button"
            class="shrink-0 size-14 rounded-md overflow-hidden border-2 bg-transparent p-0 cursor-pointer"
            :class="i === fileViewer.index ? 'border-primary' : 'border-transparent opacity-60 hover:opacity-90'"
            :aria-label="`Ver imagen ${i + 1}`"
            :aria-current="i === fileViewer.index"
            @click="fileViewer.index = i"
          >
            <img :src="inlineHref(f)" alt="" loading="lazy" class="w-full h-full object-cover">
          </button>
        </div>

        <!-- Miniaturas de diapositivas / páginas PDF -->
        <div v-else-if="showPdfThumbStrip" class="flex gap-2 overflow-x-auto pb-0.5 justify-start sm:justify-center">
          <button
            v-for="n in pdfTotal"
            :key="n"
            type="button"
            class="relative shrink-0 w-24 h-14 rounded-md overflow-hidden border-2 bg-black/60 p-0 cursor-pointer transition-all"
            :class="n === pdfPage ? 'border-primary opacity-100 scale-[1.03]' : 'border-white/10 opacity-60 hover:opacity-95'"
            :aria-label="`${isDeck ? 'Diapositiva' : 'Página'} ${n}`"
            :aria-current="n === pdfPage"
            @click="selectPdfPage(n, false)"
          >
            <img v-if="pdfThumbs[n]" :src="pdfThumbs[n]" alt="" class="w-full h-full object-contain">
            <span class="absolute bottom-0.5 right-1 px-1 rounded bg-black/75 text-[10px] font-semibold tabular-nums text-white/90">{{ n }}</span>
          </button>
        </div>

        <!-- Controles compactos móvil -->
        <div v-else-if="showMobileFooter" class="flex sm:hidden items-center justify-between gap-2 text-xs tabular-nums">
          <button
            type="button"
            class="h-9 px-3 inline-flex items-center gap-1 rounded-full bg-white/10 border-0 text-white cursor-pointer disabled:opacity-35"
            :disabled="!canPrev"
            @click="goPrev"
          >
            <ChevronLeft class="size-4" aria-hidden="true" /> Anterior
          </button>
          <span class="font-medium">{{ navCurrent }} / {{ navTotal }}</span>
          <button
            type="button"
            class="h-9 px-3 inline-flex items-center gap-1 rounded-full bg-white/10 border-0 text-white cursor-pointer disabled:opacity-35"
            :disabled="!canNext"
            @click="goNext"
          >
            Siguiente <ChevronRight class="size-4" aria-hidden="true" />
          </button>
        </div>
      </footer>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  LayoutGrid,
  Loader2,
  Presentation,
  Share2,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-vue-next';
import { toast } from '@/store';
import {
  baseName,
  closeFileViewer,
  downloadHref,
  fileViewer,
  fileViewerMeta,
  getFileViewerKind,
  inlineHref,
  officePreviewHref,
  stepFileViewer
} from '@/lib/fileViewer';

const inApp = computed(() => typeof window !== 'undefined' && !!window.ReactNativeWebView);
const canWebShare = computed(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function');
let libreOfficeUnavailable = false;
const currentPath = computed(() => fileViewer.list[fileViewer.index] || '');
const fileName = computed(() => baseName(currentPath.value));
const kind = computed(() => getFileViewerKind(currentPath.value));
const meta = computed(() => fileViewerMeta(currentPath.value));
const isDeck = computed(() => /\.(pptx?|odp)$/i.test(currentPath.value));

// Para PPTX usamos LibreOffice por defecto (fidelidad exacta de diapositivas); si falla, cae a pptx-preview.
const useLibrePdf = ref(false);
const viewLayout = ref('single'); // 'single' | 'grid'

const effectiveKind = computed(() => {
  if (kind.value === 'office-pdf') return 'pdf';
  if (useLibrePdf.value && (kind.value === 'docx' || kind.value === 'pptx')) return 'pdf';
  return kind.value;
});

const loading = ref(false);
const error = ref('');
const zoom = ref(100);

// PDF state
const pdfCanvasEl = ref(null);
const pdfPage = ref(1);
const pdfTotal = ref(0);
const pdfThumbs = reactive({});
let pdfDoc = null;
let pdfRenderTask = null;

// DOCX state
const docxBodyEl = ref(null);
const docxStyleEl = ref(null);

// PPTX fallback state
const pptxHostEl = ref(null);
const pptxSlide = ref(1);
const pptxTotal = ref(0);
const pptxFallbackSlides = ref([]);
let pptxPreviewer = null;
let pptxBuffer = null;

let loadSeq = 0;
let abortCtrl = null;

const loadingLabel = computed(() => {
  if (kind.value === 'office-pdf' || useLibrePdf.value) return isDeck.value ? 'Renderizando presentación con LibreOffice…' : 'Renderizando con LibreOffice…';
  if (kind.value === 'pptx') return 'Cargando presentación…';
  if (kind.value === 'docx') return 'Cargando documento…';
  if (kind.value === 'pdf') return 'Cargando PDF…';
  return 'Cargando archivo…';
});

const supportsZoom = computed(() => effectiveKind.value === 'image' || effectiveKind.value === 'pdf' || effectiveKind.value === 'docx');
const canToggleGrid = computed(() => (effectiveKind.value === 'pdf' && pdfTotal.value > 1) || (effectiveKind.value === 'pptx' && pptxTotal.value > 1));

const showThumbStrip = computed(() => !loading.value && !error.value && effectiveKind.value === 'image' && fileViewer.list.length > 1);
const showPdfThumbStrip = computed(() => !loading.value && !error.value && effectiveKind.value === 'pdf' && viewLayout.value === 'single' && pdfTotal.value > 1);

const navTotal = computed(() => {
  if (effectiveKind.value === 'pdf') return pdfTotal.value;
  if (effectiveKind.value === 'pptx' && viewLayout.value === 'single') return pptxTotal.value;
  if (effectiveKind.value === 'image') return fileViewer.list.length;
  return 0;
});

const navCurrent = computed(() => {
  if (effectiveKind.value === 'pdf') return pdfPage.value;
  if (effectiveKind.value === 'pptx' && viewLayout.value === 'single') return pptxSlide.value;
  if (effectiveKind.value === 'image') return fileViewer.index + 1;
  return 0;
});

const showPageNav = computed(() => !loading.value && !error.value && navTotal.value > 1);
const showMobileFooter = computed(() => showPageNav.value && !showThumbStrip.value && !showPdfThumbStrip.value && viewLayout.value === 'single');
const showSideArrows = computed(() => !loading.value && !error.value && viewLayout.value === 'single' && navTotal.value > 1 && (effectiveKind.value === 'image' || effectiveKind.value === 'pdf' || effectiveKind.value === 'pptx'));

const canPrev = computed(() => navCurrent.value > 1);
const canNext = computed(() => navCurrent.value < navTotal.value);

function goPrev() {
  if (!canPrev.value) return;
  if (effectiveKind.value === 'pdf') {
    pdfPage.value -= 1;
    renderPdfPage();
  } else if (effectiveKind.value === 'pptx') {
    goToPptxSlide(pptxSlide.value - 1);
  } else if (effectiveKind.value === 'image') {
    stepFileViewer(-1);
  }
}

function goNext() {
  if (!canNext.value) return;
  if (effectiveKind.value === 'pdf') {
    pdfPage.value += 1;
    renderPdfPage();
  } else if (effectiveKind.value === 'pptx') {
    goToPptxSlide(pptxSlide.value + 1);
  } else if (effectiveKind.value === 'image') {
    stepFileViewer(1);
  }
}

function selectPdfPage(n, closeGrid) {
  pdfPage.value = n;
  if (closeGrid) viewLayout.value = 'single';
  nextTick(() => renderPdfPage());
}

async function toggleViewLayout() {
  const next = viewLayout.value === 'single' ? 'grid' : 'single';
  viewLayout.value = next;
  if (effectiveKind.value === 'pdf') {
    if (next === 'single') {
      await nextTick();
      renderPdfPage();
    }
    return;
  }
  if (effectiveKind.value === 'pptx' && pptxBuffer) {
    const seq = ++loadSeq;
    loading.value = true;
    try {
      await nextTick();
      await mountPptx(pptxBuffer, seq);
    } catch (e) {
      if (seq === loadSeq) error.value = e?.message || 'Error al cambiar de vista.';
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }
}

function adjustZoom(delta) {
  zoom.value = Math.min(250, Math.max(50, zoom.value + delta));
  if (effectiveKind.value === 'pdf' && pdfDoc) renderPdfPage();
}

function resetZoom() {
  zoom.value = 100;
  if (effectiveKind.value === 'pdf' && pdfDoc) renderPdfPage();
}

function toggleLibrePdf() {
  useLibrePdf.value = !useLibrePdf.value;
  viewLayout.value = 'single';
  loadCurrent({ preserveMode: true });
}

function cleanupRenderers() {
  if (abortCtrl) {
    abortCtrl.abort();
    abortCtrl = null;
  }
  if (pdfRenderTask) {
    try { pdfRenderTask.cancel(); } catch {}
    pdfRenderTask = null;
  }
  if (pdfDoc) {
    try { pdfDoc.destroy(); } catch {}
    pdfDoc = null;
  }
  pdfPage.value = 1;
  pdfTotal.value = 0;
  for (const k of Object.keys(pdfThumbs)) delete pdfThumbs[k];

  if (docxBodyEl.value) docxBodyEl.value.innerHTML = '';
  if (docxStyleEl.value) docxStyleEl.value.innerHTML = '';

  if (pptxPreviewer) {
    try { pptxPreviewer.destroy(); } catch {}
    pptxPreviewer = null;
  }
  if (pptxHostEl.value) pptxHostEl.value.innerHTML = '';
  pptxSlide.value = 1;
  pptxTotal.value = 0;
  pptxFallbackSlides.value = [];
  pptxBuffer = null;
}

function onMediaError(msg) {
  loading.value = false;
  error.value = msg;
}

async function fetchArrayBuffer(url, signal) {
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.message || `No se pudo cargar el archivo (HTTP ${res.status}).`);
  }
  return res.arrayBuffer();
}

async function renderPdfPage() {
  if (!pdfDoc || !pdfCanvasEl.value || viewLayout.value !== 'single') return;
  if (pdfRenderTask) {
    try { pdfRenderTask.cancel(); } catch {}
    pdfRenderTask = null;
  }
  const page = await pdfDoc.getPage(pdfPage.value);
  const baseViewport = page.getViewport({ scale: 1 });
  const maxW = Math.max(320, window.innerWidth - 72);
  const maxH = Math.max(260, window.innerHeight - (pdfTotal.value > 1 ? 170 : 110));
  const fitScale = Math.min(maxW / baseViewport.width, maxH / baseViewport.height, 2.0);
  const scale = fitScale * (zoom.value / 100);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: scale * dpr });

  const canvas = pdfCanvasEl.value;
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

  const ctx = canvas.getContext('2d');
  pdfRenderTask = page.render({ canvasContext: ctx, viewport });
  try {
    await pdfRenderTask.promise;
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') throw e;
  } finally {
    pdfRenderTask = null;
  }
}

async function generatePdfThumbs(doc, seq) {
  const limit = Math.min(doc.numPages, 60);
  const offCanvas = document.createElement('canvas');
  const ctx = offCanvas.getContext('2d');
  for (let i = 1; i <= limit; i++) {
    if (seq !== loadSeq || !pdfDoc) return;
    try {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const thumbScale = Math.min(360 / base.width, 220 / base.height);
      const vp = page.getViewport({ scale: thumbScale });
      offCanvas.width = Math.max(1, Math.floor(vp.width));
      offCanvas.height = Math.max(1, Math.floor(vp.height));
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (seq !== loadSeq) return;
      pdfThumbs[i] = offCanvas.toDataURL('image/jpeg', 0.78);
    } catch {}
  }
}

async function extractPptxFallbackSlides(buffer) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer.slice(0));
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] || 0) - Number(b.match(/(\d+)\.xml$/)?.[1] || 0));
  const parser = new DOMParser();
  const slides = [];
  for (const name of slideNames) {
    const xml = await zip.files[name].async('string');
    const doc = parser.parseFromString(xml, 'application/xml');
    const paras = Array.from(doc.getElementsByTagNameNS('*', 'p'))
      .map((p) => Array.from(p.getElementsByTagNameNS('*', 't')).map((t) => t.textContent || '').join('').trim())
      .filter(Boolean);
    const [title = '', ...lines] = paras;
    slides.push({ title, lines });
  }
  return slides;
}

async function mountPptx(buffer, seq) {
  if (seq !== loadSeq) return;
  if (pptxPreviewer) {
    try { pptxPreviewer.destroy(); } catch {}
    pptxPreviewer = null;
  }
  pptxFallbackSlides.value = [];
  if (pptxHostEl.value) pptxHostEl.value.innerHTML = '';

  try {
    if (!pptxHostEl.value) return;
    const { init } = await import('pptx-preview');
    if (seq !== loadSeq || !pptxHostEl.value) return;

    const isSingle = viewLayout.value === 'single';
    const isNarrow = window.innerWidth < 640;
    const padX = isNarrow ? 16 : 96;
    const padY = isNarrow ? 140 : 130;
    const availW = Math.max(260, Math.min(window.innerWidth - padX, isSingle ? 1080 : 880));
    const availH = Math.max(180, Math.min(window.innerHeight - padY, 620));
    let width = availW;
    let height = Math.round((width * 9) / 16);
    if (isSingle && height > availH) {
      height = availH;
      width = Math.round((height * 16) / 9);
    }

    pptxPreviewer = init(pptxHostEl.value, {
      width,
      height,
      mode: isSingle ? 'slide' : 'list'
    });

    await pptxPreviewer.preview(buffer.slice(0));
    if (seq !== loadSeq) return;

    const count = Number(pptxPreviewer.slideCount || 0);
    if (count > 0) {
      pptxTotal.value = count;
      pptxSlide.value = 1;
      return;
    }
  } catch {
    if (seq !== loadSeq) return;
  }

  // Respaldo garantizado sin LibreOffice: extrae diapositivas directo del ZIP (.pptx)
  const slides = await extractPptxFallbackSlides(buffer);
  if (seq !== loadSeq) return;
  if (!slides.length) throw new Error('No se encontraron diapositivas en la presentación.');
  pptxFallbackSlides.value = slides;
  pptxTotal.value = slides.length;
  pptxSlide.value = 1;
}

function goToPptxSlide(targetOneBased) {
  if (viewLayout.value !== 'single') return;
  const clamped = Math.min(pptxTotal.value, Math.max(1, targetOneBased));
  if (clamped === pptxSlide.value) return;
  if (pptxFallbackSlides.value.length) {
    pptxSlide.value = clamped;
    return;
  }
  if (!pptxPreviewer) return;
  pptxPreviewer.renderSingleSlide(clamped - 1);
  pptxSlide.value = clamped;
}

async function openPdfBuffer(buffer, seq) {
  const pdfjsLib = await import('pdfjs-dist');
  const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  if (seq !== loadSeq) {
    try { doc.destroy(); } catch {}
    return;
  }
  pdfDoc = doc;
  pdfTotal.value = doc.numPages;
  pdfPage.value = 1;
  loading.value = false;
  await nextTick();
  await renderPdfPage();
  if (doc.numPages > 1) generatePdfThumbs(doc, seq);
}

async function loadCurrent({ preserveMode = false } = {}) {
  cleanupRenderers();
  zoom.value = 100;
  error.value = '';
  viewLayout.value = 'single';
  const p = currentPath.value;
  const k = getFileViewerKind(p);

  if (!preserveMode) {
    // En celular o sin LibreOffice, PPTX usa el motor rápido JS directo (0 dependencia de LibreOffice).
    const isMobile = typeof window !== 'undefined' && (window.innerWidth < 768 || inApp.value);
    useLibrePdf.value = k === 'pptx' && !isMobile && !libreOfficeUnavailable;
  }

  if (!fileViewer.open || !p) {
    loading.value = false;
    return;
  }

  if (k === 'image' || k === 'video') {
    loading.value = false;
    return;
  }

  if (!k) {
    loading.value = false;
    error.value = 'Este tipo de archivo no tiene vista previa integrada.';
    return;
  }

  const seq = ++loadSeq;
  abortCtrl = new AbortController();
  loading.value = true;

  try {
    const wantsLibrePdf = k === 'office-pdf' || (useLibrePdf.value && (k === 'docx' || k === 'pptx'));

    if (k === 'pdf') {
      const buffer = await fetchArrayBuffer(downloadHref(p), abortCtrl.signal);
      if (seq !== loadSeq) return;
      await openPdfBuffer(buffer, seq);
      return;
    }

    if (wantsLibrePdf) {
      try {
        const buffer = await fetchArrayBuffer(officePreviewHref(p), abortCtrl.signal);
        if (seq !== loadSeq) return;
        await openPdfBuffer(buffer, seq);
        return;
      } catch (loErr) {
        if (loErr?.name === 'AbortError' || seq !== loadSeq) return;
        if (/libreoffice|soffice/i.test(loErr?.message || '')) libreOfficeUnavailable = true;
        // Si LibreOffice no está disponible, caemos automáticamente al visor JS para PPTX/DOCX
        if (k === 'pptx' || k === 'docx') {
          useLibrePdf.value = false;
        } else {
          throw loErr;
        }
      }
    }

    const buffer = await fetchArrayBuffer(downloadHref(p), abortCtrl.signal);
    if (seq !== loadSeq) return;

    if (k === 'docx') {
      const { renderAsync } = await import('docx-preview');
      if (seq !== loadSeq) return;
      loading.value = false;
      await nextTick();
      if (!docxBodyEl.value) return;
      await renderAsync(buffer, docxBodyEl.value, docxStyleEl.value || undefined, {
        inWrapper: true,
        ignoreWidth: false,
        ignoreHeight: false,
        breakPages: true,
        useBase64URL: true
      });
      return;
    }

    if (k === 'pptx') {
      pptxBuffer = buffer;
      loading.value = false;
      await nextTick();
      await mountPptx(buffer, seq);
      return;
    }
  } catch (e) {
    if (e?.name === 'AbortError' || seq !== loadSeq) return;
    error.value = e?.message || 'Error inesperado al cargar el archivo.';
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

function reloadCurrent() {
  loadCurrent({ preserveMode: true });
}

async function shareCurrent() {
  if (!currentPath.value) return;
  if (inApp.value) {
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'share_file',
      url: new URL(downloadHref(currentPath.value), location.href).href,
      name: fileName.value
    }));
    toast('Preparando archivo para guardar o compartir…');
    return;
  }
  if (canWebShare.value) {
    try {
      toast('Preparando archivo…');
      const res = await fetch(downloadHref(currentPath.value), { credentials: 'same-origin' });
      const blob = await res.blob();
      const file = new File([blob], fileName.value, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName.value });
        return;
      }
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = downloadHref(currentPath.value);
  a.download = fileName.value;
  a.click();
}

// Swipe táctil para navegar imágenes o diapositivas
let touchX = null;
let touchY = null;
function onTouchStart(e) {
  if (e.touches.length !== 1 || viewLayout.value !== 'single') { touchX = null; return; }
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
}
function onTouchEnd(e) {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  const dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  touchY = null;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    if (dx < 0) goNext();
    else goPrev();
  }
}

function onPopState() {
  if (fileViewer.open) closeFileViewer(true);
}

function onKeyDown(e) {
  if (!fileViewer.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (viewLayout.value === 'grid') {
      viewLayout.value = 'single';
      nextTick(() => renderPdfPage());
    } else {
      closeFileViewer();
    }
  } else if (e.key === 'ArrowLeft' && viewLayout.value === 'single') {
    e.preventDefault();
    goPrev();
  } else if (e.key === 'ArrowRight' && viewLayout.value === 'single') {
    e.preventDefault();
    goNext();
  } else if ((e.key === '+' || e.key === '=') && supportsZoom.value && viewLayout.value === 'single') {
    e.preventDefault();
    adjustZoom(25);
  } else if (e.key === '-' && supportsZoom.value && viewLayout.value === 'single') {
    e.preventDefault();
    adjustZoom(-25);
  }
}

watch(
  () => [fileViewer.open, currentPath.value],
  () => {
    if (fileViewer.open) loadCurrent();
    else cleanupRenderers();
  }
);

onMounted(() => {
  window.addEventListener('popstate', onPopState);
  window.addEventListener('keydown', onKeyDown);
  window.corvyBack = () => closeFileViewer();
});

onUnmounted(() => {
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('keydown', onKeyDown);
  cleanupRenderers();
});
</script>

<style scoped>
.corvy-docx-host :deep(.docx-wrapper) {
  background: transparent !important;
  padding: 0 !important;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.corvy-docx-host :deep(.docx-wrapper > section.docx) {
  background: #ffffff;
  color: #111827;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  border-radius: 6px;
  max-width: 100%;
  box-sizing: border-box;
}

.corvy-pptx-host :deep(.pptx-preview-wrapper) {
  background: transparent !important;
  box-shadow: none !important;
  overflow: visible !important;
}

.corvy-pptx-host :deep(.pptx-preview-slide-wrapper) {
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

/* Ocultar solo los botones propios de pptx-preview (NUNCA el slide-wrapper) */
.corvy-pptx-slide-mode :deep(.pptx-preview-wrapper-next),
.corvy-pptx-slide-mode :deep(.pptx-preview-wrapper-pagination) {
  display: none !important;
}

.corvy-pptx-list-mode :deep(.pptx-preview-wrapper) {
  display: flex;
  flex-direction: column;
  gap: 20px;
  align-items: center;
  padding-bottom: 32px;
}
</style>
