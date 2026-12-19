<template>
  <div
    class="@container/chat relative flex flex-1 min-h-0 min-w-0 gap-3 [@media(max-height:440px)]:min-h-64"
    @paste="onPaste"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="onDragOver"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div
      v-if="draggingFiles"
      class="absolute inset-0 z-30 rounded-lg border-2 border-dashed border-primary bg-background/85 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none"
    >
      <Paperclip class="size-7 text-primary" aria-hidden="true" />
      <div class="text-sm font-semibold text-foreground text-center px-4">Suelta archivos, imágenes o documentos aquí</div>
    </div>
    <!-- Conversaciones: columna al lado del chat en pantallas grandes; cajón en las chicas (o con la lupa del menú) -->
    <aside class="hidden @min-[61rem]/chat:flex w-60 @min-[75rem]/chat:w-72 shrink-0 min-h-0 flex-col rounded-xl border border-border bg-surface-2 overflow-hidden" aria-label="Conversaciones">
      <ConversationList :threads="threads" :active-id="activeId" :counts="threadCounts" @create="newThread()" @select="selectThread" @delete="deleteThread" />
    </aside>
    <dialog
      ref="sideDialog"
      class="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-[min(22rem,calc(100vw-2rem))] max-w-none border-r border-border bg-surface text-foreground shadow-xl backdrop:bg-black/65"
      aria-label="Conversaciones"
      @close="sideOpen = false"
      @click.self="sideOpen = false"
    >
      <div class="flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        <button type="button" autofocus :class="[ICON_BTN, 'self-end m-1']" aria-label="Cerrar conversaciones" @click="sideOpen = false"><X class="size-5" aria-hidden="true" /></button>
        <ConversationList :threads="threads" :active-id="activeId" :counts="threadCounts" @create="newThread()" @select="selectThread" @delete="deleteThread" />
      </div>
    </dialog>

    <!-- CAJÓN INSPECTOR DE CONTEXTO -->
    <dialog
      ref="inspectorDialog"
      class="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(22rem,calc(100vw-2rem))] max-w-none border-l border-border bg-surface-2 text-foreground shadow-xl backdrop:bg-black/65"
      aria-labelledby="chat-context-title"
      @close="inspectorOpen = false"
      @click.self="inspectorOpen = false"
    >
      <div class="flex min-h-full flex-col gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div class="flex items-center justify-between">
        <h2 id="chat-context-title" class="m-0 text-base font-semibold">Contexto del hilo</h2>
        <Button variant="ghost" size="iconSm" class="size-11 shrink-0" type="button" autofocus aria-label="Cerrar contexto" title="Cerrar" @click="inspectorOpen = false">
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div class="p-3 rounded-md bg-background border border-border">
        <div class="text-xs font-semibold text-primary mb-1">Motor</div>
        <div class="font-mono tabular-nums text-2xs text-muted-foreground break-words">{{ defaultEngineLabel }}</div>
      </div>
      <div class="p-3 rounded-md bg-background border border-border">
        <div class="text-xs font-semibold text-primary mb-1.5">Memoria de acción ({{ threadActions.length }})</div>
        <div v-if="threadActions.length" class="flex flex-col gap-1 font-mono tabular-nums text-2xs text-muted-foreground break-words">
          <div v-for="(a, i) in threadActions" :key="i">• {{ a }}</div>
        </div>
        <div v-else class="font-mono tabular-nums text-2xs text-muted-foreground">Sin herramientas ejecutadas todavía.</div>
      </div>
      <div class="p-3 rounded-md bg-background border border-border">
        <div class="text-xs font-semibold text-primary mb-1.5">Archivos vinculados ({{ threadFiles.length }})</div>
        <div v-if="threadFiles.length" class="flex flex-col gap-1.5">
          <a
            v-for="f in threadFiles"
            :key="f"
            :href="downloadHref(f)"
            :download="isPreviewableFile(f) ? undefined : baseName(f)"
            class="font-mono tabular-nums text-2xs text-primary underline break-all cursor-pointer"
          @click="inspectorOpen = false; onFileLinkClick($event, f)"
          >{{ baseName(f) }}</a>
        </div>
        <div v-else class="font-mono tabular-nums text-2xs text-muted-foreground">Ningún archivo vinculado aún.</div>
      </div>
      <button
        v-if="activeId"
        type="button"
        class="min-h-9 px-3 rounded-sm border text-xs font-medium cursor-pointer"
        :class="clearConfirm ? 'border-bad bg-bad text-background font-semibold' : 'border-bad/40 bg-transparent text-bad'"
        @click="askClearThread"
      >{{ clearConfirm ? 'Toca de nuevo para vaciar' : 'Vaciar historial de este hilo' }}</button>
      </div>
    </dialog>

    <section class="@container/thread flex flex-col gap-2 @lg/thread:gap-3 flex-1 min-h-0 min-w-0">
    <!-- Cabecera compacta: una sola fila; el motor pasa a Contexto en pantallas chicas -->
    <header class="flex items-center gap-0.5 shrink-0 min-w-0 rounded-xl border border-border bg-surface px-1 @lg/thread:px-3">
      <Button variant="ghost" size="iconSm" class="size-11 shrink-0 @min-[61rem]/chat:hidden" type="button" aria-haspopup="dialog" :aria-expanded="sideOpen" :aria-label="`Conversaciones (${threads.length})`" title="Conversaciones" @click="sideOpen = true">
        <Menu class="size-4.5" aria-hidden="true" />
      </Button>
      <input
        v-if="renaming"
        ref="titleInput"
        v-model="titleDraft"
        maxlength="60"
        aria-label="Nombre de la conversación"
        class="flex-1 min-w-0 min-h-9 px-2 rounded-sm border border-primary bg-background text-foreground text-sm outline-none"
        @keydown.enter.prevent="saveTitle"
        @keydown.esc.stop="renaming = false"
        @blur="saveTitle"
      >
      <button
        v-else
        type="button"
        class="flex-1 min-w-0 min-h-11 text-left px-2 py-1 rounded-lg hover:bg-surface-2 bg-transparent border-0 text-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
        @click="renameThread"
        title="Toca para renombrar"
      >
        <h2 class="m-0 font-display text-base md:text-lg font-medium tracking-tight leading-tight truncate">
          {{ activeTitle }}
        </h2>
      </button>
      <span class="hidden @2xl/thread:block max-w-44 truncate font-mono tabular-nums text-xs text-cool px-1.5">{{ defaultEngineLabel }}</span>
      <Button
        variant="ghost"
        size="iconSm"
        type="button"
        class="size-11 shrink-0"
        :class="ttsEnabled ? 'bg-soft text-primary' : 'text-muted-foreground'"
        :aria-pressed="ttsEnabled"
        aria-label="Leer respuestas en voz"
        title="Leer respuestas en voz"
        @click="toggleTts"
      >
        <component :is="ttsEnabled ? Volume2 : VolumeX" class="size-4.5" aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="iconSm" type="button" class="size-11 shrink-0 text-muted-foreground" aria-haspopup="dialog" :aria-expanded="inspectorOpen" :aria-label="`Contexto del hilo (${threadActions.length} acciones)`" title="Contexto del hilo" @click="inspectorOpen = true">
        <Info class="size-4.5" aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="iconSm" class="size-11 shrink-0" type="button" aria-label="Nuevo chat" title="Nuevo chat" @click="newThread()">
        <SquarePen class="size-4.5" aria-hidden="true" />
      </Button>
    </header>

    <!-- Feed de mensajes: el único bloque que hace scroll -->
    <div class="relative min-w-0 flex flex-1 min-h-0">
    <div
      ref="logEl"
      class="flex-1 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-1.5 @lg/thread:p-4 text-foreground"
      tabindex="0"
      aria-label="Historial de mensajes"
      @scroll.passive="onLogScroll"
    >
    <div class="w-full max-w-4xl min-h-full mx-auto flex flex-col gap-4 @lg/thread:gap-6">
      <!-- Bienvenida del diseño: emblema, titular con itálica serif y tarjetas para empezar -->
      <div v-if="isEmpty" class="m-auto max-w-3xl w-full text-center py-3 @lg/thread:py-8 flex flex-col items-center gap-3">
        <div class="relative w-36 h-28 hidden @lg/thread:block" aria-hidden="true">
          <span class="absolute left-0 top-7 w-34 h-16 rounded-[50%] border border-border -rotate-[35deg]"></span>
          <span class="absolute left-3 top-9 w-30 h-12 rounded-[50%] border border-border rotate-[20deg]"></span>
          <!-- El logo de Corvy en el emblema (va derecho aunque el cuadro esté girado) -->
          <span class="absolute left-9.5 top-6 grid place-items-center w-17 h-17 rounded-[23px] -rotate-[9deg] overflow-hidden bg-tertiary shadow-[inset_0_0_0_1px_var(--border-strong)]">
            <Sparkles class="size-7 text-primary" />
            <img v-if="!logoFailed" :src="LOGO" alt="" class="absolute inset-0 w-full h-full object-cover rotate-[9deg] scale-110" @error="logoFailed = true">
          </span>
          <span class="absolute right-3 top-3 w-2 h-2 rounded-full bg-[#c4a8d8]"></span>
          <span class="absolute left-2 bottom-8 w-1.5 h-1.5 rounded-full bg-serif"></span>
          <span class="absolute right-6 bottom-3 text-sm leading-none text-serif">+</span>
        </div>
        <span class="eyebrow">Un espacio, infinitas ideas</span>
        <h1 class="headline m-0 text-[clamp(1.85rem,6cqi,3.75rem)] text-foreground">
          Tu próxima gran idea.<br><em>Empieza por aquí.</em>
        </h1>
        <p class="m-0 max-w-lg text-sm md:text-[15px] leading-relaxed text-muted-foreground">
          Hola{{ store.ownerName ? `, ${store.ownerName.split(' ')[0]}` : '' }}. Una pregunta, un plan o eso que todavía no tiene nombre.<br class="hidden md:inline">
          Tú pones la chispa. Juntos hacemos el resto.
        </p>
        <section class="mt-2 @lg/thread:mt-4 w-full text-left" aria-label="Para empezar">
          <h2 class="m-0 mb-2 text-sm font-semibold text-muted-foreground">Ideas para empezar</h2>
          <div class="grid grid-cols-1 @2xl/thread:grid-cols-3 gap-2">
            <button
              v-for="st in starters"
              :key="st.title"
              type="button"
              class="group flex items-center gap-2.5 min-w-0 min-h-11 rounded-xl border border-border bg-surface-2 p-2.5 text-left hover:border-border-strong @2xl/thread:flex-col @2xl/thread:items-start @2xl/thread:p-4"
              @click="sendQuick(st.prompt)"
            >
              <span class="grid place-items-center size-8 shrink-0 rounded-lg" :class="st.tone"><component :is="st.icon" class="size-4" aria-hidden="true" /></span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold text-foreground">{{ st.title }}</span>
                <span class="hidden @2xl/thread:block mt-1 text-sm text-muted-foreground">{{ st.text }}</span>
              </span>
              <ArrowUpRight class="size-4 shrink-0 text-muted-foreground group-hover:text-foreground @2xl/thread:hidden" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>

      <article
        v-for="(m, idx) in displayedMessages"
        :key="msgKey(m, idx)"
        class="shrink-0 min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]"
        :aria-label="m.role === 'user' ? 'Tu mensaje' : 'Respuesta de Corvy'"
        :class="m.role === 'user' ? 'self-end max-w-[95%] @xl/thread:max-w-[75%]' : 'self-start w-full'"
      >
        <div v-if="m.role === 'user'" class="mb-1.5 flex flex-wrap items-baseline justify-end gap-x-2 px-1 text-sm">
          <span v-if="m.meta" class="text-muted-foreground tabular-nums">{{ m.meta }}</span>
          <span class="font-semibold text-foreground">Tú</span>
        </div>
        <div
          class="min-w-0"
          :class="m.role === 'bot' ? 'rounded-2xl rounded-tl-md border border-border bg-surface p-3 @xl/thread:p-5' : 'flex flex-col items-end rounded-2xl rounded-tr-md border border-primary/30 bg-soft px-3 py-2 @xl/thread:px-4'"
        >
        <!-- Cabecera de Corvy: nombre del agente activo en tiempo real, modelo y tipo de trabajo -->
        <div v-if="m.role === 'bot'" class="mb-3 flex flex-wrap items-center gap-2 border-b border-border pb-3 text-sm">
          <span class="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-soft text-primary" aria-hidden="true">
            <Sparkles class="size-4" />
            <img v-if="!logoFailed" :src="LOGO" alt="" class="absolute inset-0 size-full object-cover" @error="logoFailed = true">
          </span>
          <span class="font-semibold text-foreground">{{ m.streaming && m.activeAgent?.title ? m.activeAgent.title : 'Corvy' }}</span>
          <span
            v-if="m.streaming && m.activeAgent?.slug && m.activeAgent.slug !== 'corvy'"
            class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-soft text-primary text-xs font-semibold"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden="true"></span>
            Agente activo
          </span>
          <span v-if="metaModel(m)" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-soft text-primary text-xs font-medium">
            <Sparkles class="size-3" aria-hidden="true" />{{ metaModel(m) }}
          </span>
          <span v-if="metaTask(m)" class="rounded-full border border-border px-2 py-0.5 text-xs text-subtle">{{ metaTask(m) }}</span>
        </div>

        <div v-if="m.role === 'user' && m.displayText" class="max-w-full self-start text-foreground">
          <template v-if="m.displayText">
            <div
              class="whitespace-pre-wrap"
              :class="isLong(m) && !expanded.has(msgKey(m, idx)) && 'max-h-44 overflow-hidden [mask-image:linear-gradient(to_bottom,black_65%,transparent)]'"
            >{{ m.displayText }}</div>
            <button
              v-if="isLong(m)"
              type="button"
              class="min-h-11 rounded-sm px-1 bg-transparent border-0 text-sm font-semibold text-serif cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
              :aria-expanded="expanded.has(msgKey(m, idx))"
              @click="toggleExpanded(msgKey(m, idx))"
            >{{ expanded.has(msgKey(m, idx)) ? 'Ver menos' : 'Ver más' }}</button>
          </template>
        </div>
        <MissionCard v-if="m.role === 'bot' && (m.mission || m.missionId)" :mission="m.mission" :mission-id="m.missionId" />

        <!-- Estado mientras trabaja: muestra qué agente está activo y su acción actual en tiempo real -->
        <div v-if="m.step" class="mt-2 mb-2 inline-flex flex-wrap w-fit max-w-full items-center gap-2 pl-2.5 pr-2 py-1.5 rounded-lg bg-surface border border-border text-xs" :title="m.step" role="status">
          <span class="relative flex size-3 shrink-0 items-center justify-center" aria-hidden="true">
            <span v-if="m.jobStatus === 'running'" class="absolute inset-0 rounded-full bg-primary/40 motion-safe:animate-ping"></span>
            <span class="relative size-2 rounded-full" :class="m.jobStatus === 'running' ? 'bg-primary' : 'bg-muted-foreground'"></span>
          </span>
          <span v-if="m.activeAgent?.title" class="shrink-0 px-1.5 py-0.5 rounded bg-soft text-primary text-2xs font-semibold font-mono">{{ m.activeAgent.title }}</span>
          <span class="min-w-0 truncate font-medium" :class="m.jobStatus === 'running' && 'shimmer-text'">{{ stepParts(m.step)[0] }}</span>
          <span v-if="stepParts(m.step)[1]" class="shrink-0 tabular-nums text-muted-foreground">{{ stepParts(m.step)[1] }}</span>
          <button
            v-if="m.jobId && m.jobStatus === 'queued'"
            type="button"
            class="shrink-0 min-h-7 px-3 rounded-full bg-surface-2 text-muted-foreground hover:text-foreground text-2xs font-semibold border-0 cursor-pointer"
            @click="cancelJob(m.jobId)"
          >Cancelar</button>
          <button
            v-if="m.jobId && m.jobStatus === 'running'"
            type="button"
            class="shrink-0 min-h-7 inline-flex items-center gap-1.5 px-3 rounded-full text-2xs font-semibold border-0 cursor-pointer disabled:opacity-60 transition-colors"
            :class="stopConfirm === m.jobId ? 'bg-bad text-background' : 'bg-bad/10 text-bad hover:bg-bad/20'"
            :disabled="stoppingId === m.jobId"
            @click="stopJob(m.jobId)"
          >
            <Square class="size-2.5 fill-current" aria-hidden="true" />
            {{ stoppingId === m.jobId ? 'Deteniendo…' : stopConfirm === m.jobId ? '¿Detener?' : 'Detener' }}
          </button>
        </div>

        <ChatMarkdown
          v-if="m.role === 'bot' && m.displayText && !((m.mission || m.missionId) && /^Plan (completado|pausado|detenido|listo):/i.test(m.displayText.trim()))"
          :text="m.displayText"
          :streaming="m.streaming"
        />

        <div v-if="imagesOf(m).length" class="mt-2.5 grid gap-2 whitespace-normal" :class="imagesOf(m).length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-105'">
          <a v-for="f in imagesOf(m)" :key="f" :href="imageHref(f)" target="_blank" class="block rounded-xl overflow-hidden border border-border bg-background" :aria-label="`Ver imagen ${baseName(f)}`" @click.prevent="openViewer(f)">
            <img :src="imageHref(f)" :alt="baseName(f)" loading="lazy" class="w-full max-h-[45dvh] object-contain">
          </a>
        </div>

        <AudioCard v-for="a in (m.streaming ? [] : m.audios || [])" :key="a.path" :path="a.path" :quote="a.quote" />

        <div v-if="chipFiles(m).length" class="flex flex-wrap gap-2 mt-2.5" :class="m.role === 'user' && 'justify-end'">
          <template v-for="f in chipFiles(m)" :key="f">
            <div
              v-if="isPreviewableFile(f)"
              class="inline-flex max-w-full min-w-0 items-stretch rounded-xl border border-border bg-surface hover:border-primary/50 overflow-hidden transition-colors"
            >
              <button
                type="button"
                class="inline-flex min-w-0 items-center gap-2.5 pl-1.5 pr-3 py-1.5 bg-transparent border-0 text-left text-foreground cursor-pointer hover:bg-muted/50 transition-colors"
                :aria-label="`${fileViewerMeta(f).action}: ${baseName(f)}`"
                :title="`${fileViewerMeta(f).action}: ${baseName(f)}`"
                @click="openViewer(f)"
              >
                <span class="size-8 shrink-0 inline-flex items-center justify-center rounded-lg" :class="fileViewerMeta(f).tone">
                  <component :is="fileChipIcon(f)" class="size-4" aria-hidden="true" />
                </span>
                <span class="min-w-0 flex flex-col leading-tight">
                  <span class="truncate text-xs font-medium">{{ baseName(f) }}</span>
                  <span class="text-2xs text-primary inline-flex items-center gap-1">
                    <component :is="getFileViewerKind(f) === 'video' ? Play : Eye" class="size-3" aria-hidden="true" />
                    {{ fileViewerMeta(f).action }}
                  </span>
                </span>
              </button>
              <button
                v-if="inApp"
                type="button"
                class="inline-flex items-center justify-center px-3 border-l border-border bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50 border-y-0 border-r-0 cursor-pointer transition-colors"
                :aria-label="`Guardar o compartir ${baseName(f)}`"
                :title="`Guardar o compartir ${baseName(f)}`"
                @click="shareToPhone(f)"
              >
                <Share2 class="size-4" aria-hidden="true" />
              </button>
              <a
                v-else
                :href="downloadHref(f)"
                :download="baseName(f)"
                class="inline-flex items-center justify-center px-2.5 border-l border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 no-underline transition-colors"
                :aria-label="`Descargar ${baseName(f)}`"
                :title="`Descargar ${baseName(f)}`"
              >
                <Download class="size-3.5" aria-hidden="true" />
              </a>
            </div>
            <div
              v-else
              class="inline-flex max-w-full min-w-0 items-stretch rounded-xl border border-border bg-surface hover:border-primary/50 overflow-hidden transition-colors"
            >
              <a
                v-if="!inApp"
                :href="downloadHref(f)"
                :download="baseName(f)"
                class="inline-flex max-w-full min-w-0 items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 text-foreground no-underline transition-colors hover:bg-muted/50"
                :aria-label="`Descargar ${baseName(f)}`"
                :title="`Descargar ${baseName(f)}`"
              >
                <span class="size-8 shrink-0 inline-flex items-center justify-center rounded-lg bg-primary/10 text-primary"><FileText class="size-4" aria-hidden="true" /></span>
                <span class="min-w-0 flex flex-col leading-tight">
                  <span class="truncate text-xs font-medium">{{ baseName(f) }}</span>
                  <span class="text-2xs text-muted-foreground inline-flex items-center gap-1"><Download class="size-3" aria-hidden="true" />Descargar</span>
                </span>
              </a>
              <button
                v-else
                type="button"
                class="inline-flex max-w-full min-w-0 items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 bg-transparent border-0 text-left text-foreground cursor-pointer hover:bg-muted/50 transition-colors"
                :aria-label="`Guardar o compartir ${baseName(f)}`"
                @click="shareToPhone(f)"
              >
                <span class="size-8 shrink-0 inline-flex items-center justify-center rounded-lg bg-primary/10 text-primary"><FileText class="size-4" aria-hidden="true" /></span>
                <span class="min-w-0 flex flex-col leading-tight">
                  <span class="truncate text-xs font-medium">{{ baseName(f) }}</span>
                  <span class="text-2xs text-primary inline-flex items-center gap-1"><Share2 class="size-3" aria-hidden="true" />Guardar / compartir</span>
                </span>
              </button>
            </div>
          </template>
        </div>

        <div v-if="m.options?.length && !m.streaming" class="mt-3 grid grid-cols-1 @sm/thread:grid-cols-2 @2xl/thread:grid-cols-3 gap-2 whitespace-normal">
          <button
            v-for="o in m.options"
            :key="o.url"
            type="button"
            class="text-left rounded-xl overflow-hidden border bg-surface cursor-pointer hover:border-primary/50 transition-colors"
            :class="o.chosen ? 'col-span-full border-primary ring-1 ring-primary/40' : 'border-border'"
            :disabled="o.opening"
            @click="playOption(o)"
          >
            <span class="relative block aspect-video bg-black/40">
              <img v-if="o.thumb" :src="o.thumb" alt="" loading="lazy" class="w-full h-full object-cover">
            </span>
            <span class="block p-2.5">
              <span class="block text-xs font-semibold line-clamp-2">{{ o.title }}</span>
              <span v-if="o.detail" class="block text-2xs text-muted-foreground truncate mt-0.5">{{ o.detail }}</span>
            </span>
          </button>
        </div>

        <div v-if="m.role === 'user' && m.links?.length" class="flex flex-wrap justify-end gap-2 mt-2">
          <a v-for="u in m.links" :key="u" :href="u" target="_blank" class="text-primary underline text-xs break-all">{{ u }}</a>
        </div>

        <!-- Grill-me: preguntas con opciones (lista limpia de filas seleccionables, sin píldoras) -->
        <div
          v-if="m.questions?.length && !m.streaming"
          class="mt-3 flex flex-col gap-4 p-4 rounded-xl border border-border bg-surface whitespace-normal"
        >
          <div class="flex items-center justify-between gap-2 pb-2 border-b border-border/70">
            <span class="eyebrow">{{ qLocked(m, idx) ? 'Respondido' : 'Elige una opción' }}</span>
            <span v-if="m.questions.length > 1" class="text-2xs font-mono tabular-nums text-muted-foreground">{{ m.questions.length }} preguntas</span>
          </div>
          <div v-for="(qq, qi) in m.questions" :key="qi" class="flex flex-col gap-2">
            <div class="flex items-baseline justify-between gap-2">
              <div class="text-[14px] font-semibold leading-snug text-foreground">{{ qq.q }}</div>
              <span v-if="qq.multi" class="shrink-0 text-2xs text-muted-foreground">Varias opciones</span>
            </div>
            <div class="flex flex-col gap-1.5">
              <button
                v-for="(o, oi) in qq.options"
                :key="o.label"
                type="button"
                class="group/opt flex items-center gap-3 w-full min-h-10 px-3 py-2 rounded-lg text-left text-sm border cursor-pointer transition-colors disabled:cursor-default"
                :class="[
                  m.answers[qi].picked.includes(o.label)
                    ? 'bg-soft border-primary text-foreground font-medium'
                    : 'bg-surface-2/60 border-border text-foreground hover:bg-surface-2 hover:border-border-strong',
                  o.recommended && !m.answers[qi].picked.includes(o.label) ? 'border-l-2 border-l-primary' : ''
                ]"
                :disabled="qLocked(m, idx)"
                @click="pickOption(m, idx, qi, o.label)"
              >
                <span
                  class="shrink-0 w-4 h-4 grid place-items-center border transition-colors"
                  :class="[
                    qq.multi ? 'rounded' : 'rounded-full',
                    m.answers[qi].picked.includes(o.label)
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border-strong bg-transparent'
                  ]"
                  aria-hidden="true"
                >
                  <Check v-if="qq.multi && m.answers[qi].picked.includes(o.label)" class="size-3" />
                  <span v-else-if="!qq.multi && m.answers[qi].picked.includes(o.label)" class="w-1.5 h-1.5 rounded-full bg-primary-foreground"></span>
                </span>
                <span class="flex-1 min-w-0 leading-snug">{{ o.label }}<span v-if="o.recommended" class="block mt-0.5 text-xs font-medium text-primary">Recomendado</span></span>
                <span class="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground/70">{{ oi + 1 }}</span>
              </button>
              <label
                v-if="!qLocked(m, idx)"
                class="flex items-center gap-3 w-full min-h-10 px-3 rounded-lg border transition-colors"
                :class="m.answers[qi].other ? 'border-primary bg-field' : 'border-dashed border-border bg-field/60 focus-within:border-primary'"
              >
                <span class="shrink-0 w-4 h-4 grid place-items-center text-muted-foreground font-mono text-xs" aria-hidden="true">✎</span>
                <input
                  v-model="m.answers[qi].other"
                  type="text"
                  class="flex-1 min-w-0 bg-transparent border-0 outline-none text-foreground text-sm placeholder:text-muted-foreground"
                  :placeholder="qq.multi ? 'Agregar otra respuesta (opcional)…' : 'Escribir otra respuesta…'"
                  @input="!qq.multi && m.answers[qi].other && (m.answers[qi].picked = [])"
                  @keydown.enter.prevent="answerQuestions(m, idx)"
                >
              </label>
            </div>
          </div>
          <div v-if="!qLocked(m, idx)" class="flex items-center justify-end gap-2 pt-2 border-t border-border/70">
            <button
              type="button"
              :disabled="!canAnswer(m)"
              class="inline-flex items-center gap-1.5 min-h-9 px-4 rounded-lg border-0 bg-primary text-primary-foreground text-sm font-semibold cursor-pointer hover:brightness-110 disabled:opacity-40"
              @click="answerQuestions(m, idx)"
            >Enviar respuesta <ArrowUp class="size-3.5" aria-hidden="true" /></button>
          </div>
        </div>

        <!-- Botón rápido Continuar si el último mensaje del bot se cortó por tiempo o límite -->
        <div
          v-if="m.role === 'bot' && !m.streaming && idx === displayedMessages.length - 1 && /tiempo agotado|no pude completar|se detuvo|l[ií]mite/i.test(m.displayText || '')"
          class="mt-2 flex"
        >
          <button
            type="button"
            class="inline-flex items-center gap-1.5 min-h-8 px-3 rounded-lg border border-primary/50 bg-soft text-primary text-xs font-semibold cursor-pointer hover:bg-primary hover:text-primary-foreground transition-colors"
            @click="sendQuick('Continua')"
          >Continuar donde quedó →</button>
        </div>

        <details v-if="m.actions?.length" class="group/acc mt-2.5 w-fit max-w-full rounded-xl border border-border bg-surface/60 text-xs">
          <summary class="list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 min-h-9 px-3 cursor-pointer text-muted-foreground hover:text-foreground">
            <Zap class="size-3.5 text-primary" aria-hidden="true" />
            <span class="font-medium">{{ m.actions.length }} acci{{ m.actions.length > 1 ? 'ones' : 'ón' }} en tu PC</span>
            <ChevronDown class="size-3.5 transition-transform group-open/acc:rotate-180" aria-hidden="true" />
          </summary>
          <ul class="m-0 px-3 pb-2.5 pt-0.5 max-h-40 overflow-y-auto list-none flex flex-col gap-1 font-mono text-2xs text-muted-foreground whitespace-normal">
            <li v-for="(a, i) in m.actions" :key="i" class="flex gap-2"><span class="text-primary/70">›</span><span class="min-w-0 break-all">{{ a }}</span></li>
          </ul>
        </details>

        <div v-if="!m.streaming" class="mt-2 flex flex-wrap items-center gap-1" :class="m.role === 'user' ? 'justify-end' : 'border-t border-border pt-2'">
          <span class="inline-flex max-w-full flex-wrap items-center">
            <button
              v-if="m.role === 'user' && m.displayText"
              type="button"
              :class="ICON_BTN"
              aria-label="Editar y volver a enviar"
              title="Editar y volver a enviar"
              @click="reuseMessage(m)"
            >
              <Pencil class="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              :class="ICON_BTN"
              :aria-label="m.role === 'bot' ? 'Copiar respuesta' : 'Copiar mensaje'"
              title="Copiar"
              @click="copyText(m.role === 'bot' ? m.raw : m.displayText)"
            >
              <Copy class="size-3.5" aria-hidden="true" />
            </button>
            <button
              v-if="m.role === 'bot' && m.raw"
              type="button"
              :class="[ICON_BTN, playingMsgId === m.id && '!text-primary']"
              aria-label="Escuchar respuesta"
              :aria-pressed="playingMsgId === m.id"
              title="Escuchar respuesta"
              @click="speakBotMessage(m)"
            >
              <Volume2 class="size-3.5" aria-hidden="true" />
            </button>
            <template v-if="m.role === 'bot' && m.seq">
              <button
                v-for="r in ['up', 'down']"
                :key="r"
                type="button"
                :class="[ICON_BTN, m.rating === r && (r === 'up' ? '!text-primary' : '!text-bad')]"
                :aria-label="r === 'up' ? 'Buena respuesta' : 'Mala respuesta'"
                :title="r === 'up' ? 'Buena respuesta' : 'Mala respuesta'"
                :aria-pressed="m.rating === r"
                @click="rate(m, m.rating === r ? null : r)"
              >
                <component :is="r === 'up' ? ThumbsUp : ThumbsDown" class="size-3.5" aria-hidden="true" />
              </button>
            </template>
          </span>
        </div>
        <form v-if="m.noteOpen" class="mt-1.5 flex items-center gap-1.5" @submit.prevent="rate(m, 'down', m.note)">
          <input
            v-model="m.note"
            type="text"
            maxlength="500"
            class="flex-1 min-w-0 min-h-10 px-3.5 rounded-full border border-border bg-field text-foreground text-ui"
            placeholder="¿Qué falló? (opcional, Corvy lo aprende)"
            aria-label="Qué falló en esta respuesta"
          >
          <button type="submit" class="min-h-10 px-4 rounded-full border-0 bg-primary text-primary-foreground text-xs font-semibold cursor-pointer">Guardar</button>
          <button type="button" :class="ICON_BTN" aria-label="Cerrar" title="Cerrar" @click="m.noteOpen = false">
            <X class="size-3.5" aria-hidden="true" />
          </button>
        </form>
        </div>
      </article>
    </div>
    </div>
    <button
      v-if="!atBottom"
      type="button"
      class="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border border-border-strong bg-surface text-foreground text-xs font-semibold shadow-lg cursor-pointer"
      aria-label="Ir al último mensaje"
      @click="scrollBottom(true)"
    >
      <ArrowDown class="size-3.5" aria-hidden="true" />
      {{ activeThreadJobs.length ? 'Ver avance' : 'Ir al final' }}
    </button>
    </div>

    <!-- Archivos adjuntos pendientes -->
    <input ref="fileInput" type="file" multiple hidden @change="onFilesSelected">
    <div v-if="pendingFiles.length || uploading" class="w-full max-w-4xl mx-auto flex flex-wrap gap-1.5 shrink-0 max-h-[min(6rem,20dvh)] overflow-y-auto">
      <span v-if="uploading" class="px-2.5 py-1 rounded-sm text-xs font-medium bg-surface border border-border text-muted-foreground inline-flex items-center gap-1.5" role="status">
        <span class="w-3 h-3 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin" aria-hidden="true"></span>
        Subiendo…
      </span>
      <span v-for="(f, i) in pendingFiles" :key="f.path" class="max-w-full min-w-0 pl-1.5 pr-1 py-1 rounded-sm text-xs font-medium bg-soft border border-primary text-foreground inline-flex items-center gap-1.5">
        <img v-if="IMG_RE.test(f.path)" :src="imageHref(f.path)" :alt="f.name" class="size-6 rounded-xs object-cover shrink-0 border border-border bg-background">
        <FileText v-else class="size-3.5 shrink-0 text-primary ml-1" aria-hidden="true" />
        <span class="truncate">{{ f.name }}</span>
        <button type="button" class="size-11 shrink-0 inline-flex items-center justify-center rounded-lg bg-transparent border-0 text-foreground cursor-pointer" :aria-label="`Quitar ${f.name}`" @click="pendingFiles.splice(i, 1)">
          <X class="size-3.5" aria-hidden="true" />
        </button>
      </span>
    </div>

    <!-- Compositor: clip, micrófono, texto multilínea y enviar -->
    <div class="w-full max-w-4xl mx-auto shrink-0 flex flex-col gap-1">
    <!-- Caja de mensaje del diseño: texto arriba, herramientas abajo y enviar en verde lima -->
    <form class="flex flex-col gap-1 min-w-0 px-2 @lg/thread:px-3 pt-1.5 @lg/thread:pt-3 pb-1.5 rounded-2xl border border-input bg-surface focus-within:border-primary focus-within:ring-1 focus-within:ring-primary transition-colors" @submit.prevent="send" @keydown.esc="closeComposerMenu">
      <div class="flex items-start gap-1 min-w-0">
      <textarea
        ref="inputEl"
        v-model="draft"
        rows="1"
        class="flex-1 min-w-0 min-h-10 @lg/thread:min-h-14 max-h-[min(10rem,26dvh)] px-2 py-2 border-0 bg-transparent text-foreground text-base leading-normal outline-none resize-none overflow-y-auto placeholder:text-muted-foreground"
        :placeholder="recording ? 'Escuchando… toca el micrófono al terminar' : transcribing ? 'Transcribiendo…' : '¿Qué tienes en mente?'"
        aria-label="Mensaje para Corvy"
        @input="autoGrow"
        @keydown.enter="onEnterKey"
      ></textarea>
        <Button v-if="draft" variant="ghost" size="iconSm" type="button" class="size-11 shrink-0 text-muted-foreground" aria-label="Borrar texto" title="Borrar" @click="clearDraft">
          <X class="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div class="relative flex flex-wrap items-center gap-0.5 @lg/thread:gap-1 min-w-0 border-t border-border pt-1">
        <!-- Modelo: Automático deja que Corvy elija (su orquestador); los demás fuerzan uno para el próximo mensaje -->
        <div class="min-w-0">
          <button
            ref="modelTrigger"
            type="button"
            class="inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 px-2 rounded-lg border border-border bg-surface-2 text-sm font-medium text-subtle cursor-pointer hover:border-border-strong"
            :aria-expanded="modelOpen"
            :aria-label="`Elegir modelo (${currentModel.label})`"
            :title="`Modelo: ${currentModel.label}`"
            @click="modelOpen = !modelOpen; targetOpen = false"
          >
            <span class="grid place-items-center w-5 h-5 shrink-0 rounded-[5px] text-[11px] font-bold" :class="currentModel.tone">{{ currentModel.symbol }}</span>
            <span class="hidden @min-[24rem]/thread:inline max-w-28 @2xl/thread:max-w-40 truncate">{{ currentModel.label }}</span>
            <ChevronDown class="hidden @min-[24rem]/thread:inline size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
          <div v-if="modelOpen" class="absolute left-0 bottom-full mb-1 z-30 w-80 max-w-full max-h-[min(20rem,40dvh)] overflow-y-auto overscroll-contain p-2 rounded-xl border border-border bg-surface shadow-xl" role="group" aria-label="Elige tu modelo">
            <div class="px-2 pt-1 pb-2 flex flex-wrap items-baseline justify-between gap-1 text-sm font-semibold text-muted-foreground">
              Elige tu modelo <span class="normal-case tracking-normal font-normal">Para el próximo mensaje</span>
            </div>
            <button
              v-for="m in modelChoices"
              :key="m.id || 'auto'"
              type="button"
              :aria-pressed="selectedEngine === m.id"
              class="w-full min-h-11 flex items-center gap-2.5 px-2 py-2 rounded-md border-0 text-left cursor-pointer"
              :class="selectedEngine === m.id ? 'bg-soft' : 'bg-transparent hover:bg-muted'"
              @click="selectedEngine = m.id; modelOpen = false; modelTrigger?.focus()"
            >
              <span class="grid place-items-center w-7 h-7 shrink-0 rounded-md text-[12px] font-bold" :class="m.tone">{{ m.symbol }}</span>
              <span class="min-w-0 flex flex-col">
                <span class="text-[13px] font-medium text-foreground truncate">{{ m.label }}</span>
                <span class="text-[11px] text-muted-foreground truncate">{{ m.detail }}</span>
              </span>
              <Check v-if="selectedEngine === m.id" class="ml-auto size-4 text-primary" aria-hidden="true" />
            </button>
          </div>
        </div>
        <!-- Equipo: Este PC o un nodo remoto de Mini-Corvy -->
        <div class="min-w-0">
          <button
            ref="targetTrigger"
            type="button"
            class="inline-flex justify-center items-center gap-1.5 min-h-11 min-w-11 px-2 rounded-lg border border-border bg-surface-2 text-sm font-medium cursor-pointer hover:border-border-strong"
            :class="selectedTarget ? 'text-primary border-primary/40 bg-soft' : 'text-subtle'"
            :aria-expanded="targetOpen"
            :title="`Equipo: ${selectedTarget || 'Este PC'}`"
            :aria-label="`Elegir equipo (${selectedTarget || 'Este PC'})`"
            @click="targetOpen = !targetOpen; modelOpen = false; if (targetOpen) loadMiniNodes()"
          >
            <Monitor class="size-3.5 shrink-0" aria-hidden="true" />
            <span class="hidden @xl/thread:inline max-w-28 truncate">{{ selectedTarget || 'Este PC' }}</span>
            <ChevronDown class="hidden @xl/thread:inline size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
          </button>
          <div v-if="targetOpen" class="absolute left-0 bottom-full mb-1 z-30 w-80 max-w-full max-h-[min(20rem,40dvh)] overflow-y-auto overscroll-contain p-2 rounded-xl border border-border bg-surface shadow-xl" role="group" aria-label="Elige el equipo">
            <div class="px-2 pt-1 pb-2 flex flex-wrap items-baseline justify-between gap-1 text-sm font-semibold text-muted-foreground">
              Equipo destino <span class="normal-case tracking-normal font-normal">Para el chat</span>
            </div>
            <button
              type="button"
              :aria-pressed="!selectedTarget"
              class="w-full flex items-center gap-2 px-2 py-2 rounded-md border-0 text-left cursor-pointer"
              :class="!selectedTarget ? 'bg-soft' : 'bg-transparent hover:bg-muted'"
              @click="selectTarget('')"
            >
              <span class="w-2 h-2 rounded-full bg-primary shrink-0" aria-hidden="true" />
              <span class="min-w-0 flex flex-col">
                <span class="text-[13px] font-medium text-foreground truncate">Este PC</span>
                <span class="text-[11px] text-muted-foreground truncate">Equipo principal de Corvy</span>
              </span>
              <Check v-if="!selectedTarget" class="ml-auto size-4 text-primary shrink-0" aria-hidden="true" />
            </button>
            <button
              v-for="n in miniNodes"
              :key="n.id || n.nodeId"
              type="button"
              :aria-pressed="selectedTarget === (n.id || n.nodeId)"
              class="w-full flex items-center gap-2 px-2 py-2 rounded-md border-0 text-left cursor-pointer"
              :class="selectedTarget === (n.id || n.nodeId) ? 'bg-soft' : 'bg-transparent hover:bg-muted'"
              @click="selectTarget(n.id || n.nodeId)"
            >
              <span class="w-2 h-2 rounded-full shrink-0" :class="n.online ? 'bg-primary' : 'bg-border-strong'" aria-hidden="true" />
              <span class="min-w-0 flex flex-col">
                <span class="text-[13px] font-medium text-foreground truncate">{{ n.hostname || n.name || n.id || n.nodeId }}</span>
                <span class="text-2xs text-muted-foreground truncate font-mono tabular-nums">
                  <template v-if="n.online">
                    {{ formatNodeStats(n.stats) ? `En línea · ${formatNodeStats(n.stats)}` : 'Mini-Corvy en línea' }}
                  </template>
                  <template v-else>Sin conexión</template>
                </span>
              </span>
              <Check v-if="selectedTarget === (n.id || n.nodeId)" class="ml-auto size-4 text-primary shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
        <Button variant="ghost" size="iconSm" type="button" class="size-11 shrink-0 text-muted-foreground" :disabled="uploading" aria-label="Adjuntar archivo" title="Adjuntar archivo" @click="fileInput?.click()">
          <Paperclip class="size-4.5" aria-hidden="true" />
        </Button>
        <Button
          :variant="recording ? 'destructive' : 'ghost'"
          size="iconSm"
          type="button"
          class="size-11 shrink-0"
          :class="recording ? 'motion-safe:animate-pulse' : 'text-muted-foreground'"
          :disabled="transcribing"
          :aria-pressed="recording"
          :aria-label="recording ? 'Terminar dictado' : 'Dictar por voz'"
          :title="recording ? 'Terminar dictado' : 'Dictar por voz'"
          @click="toggleMic"
        >
          <Mic class="size-4.5" aria-hidden="true" />
        </Button>
        <button
          type="button"
          class="inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 px-2 rounded-lg border-0 text-sm cursor-pointer transition-colors"
          :class="webSearch ? 'bg-soft text-primary font-medium' : 'bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground'"
          :aria-pressed="webSearch"
          aria-label="Buscar en la web"
          title="Pedirle a Corvy que busque en internet y cite fuentes"
          @click="webSearch = !webSearch"
        >
          <Globe class="size-4" aria-hidden="true" />
          <span class="hidden @2xl/thread:inline">Buscar en la web</span>
        </button>
        <button
          type="submit"
          class="ml-auto shrink-0 grid place-items-center size-11 rounded-xl border-0 bg-primary text-primary-foreground cursor-pointer transition hover:brightness-110 disabled:bg-surface-2 disabled:text-muted-foreground disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          :disabled="uploading || (!draft.trim() && !pendingFiles.length)"
          :aria-label="activeThreadJobs.length ? 'Agregar a la cola' : 'Enviar'"
          :title="activeThreadJobs.length ? 'Agregar a la cola' : 'Enviar'"
        >
          <component :is="activeThreadJobs.length ? ListPlus : ArrowUp" class="size-5" aria-hidden="true" />
        </button>
      </div>
    </form>
    <p class="hidden @2xl/thread:flex [@media(max-height:440px)]:hidden m-0 px-1 justify-between text-sm text-muted-foreground">
      <span class="inline-flex items-center gap-1.5"><span class="w-1 h-1 rounded-full bg-serif" aria-hidden="true"></span>Tu espacio, tus ideas. Siempre en tu PC.</span>
      <span>↵ para enviar</span>
    </p>
    </div>
    </section>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { ArrowDown, ArrowUp, ArrowUpRight, CalendarDays, Check, ChevronDown, Globe, Copy, Sparkles, Cpu, Eye, Film, FolderGit2, Image as ImageIcon, Mail, Monitor, Play, Presentation, Zap, Download, FileText, Info, ListPlus, Menu, Mic, Paperclip, Pencil, Share2, Square, SquarePen, ThumbsDown, ThumbsUp, Volume2, VolumeX, X } from 'lucide-vue-next';
import { IMG_RE, baseName, downloadHref, fileViewerMeta, getFileViewerKind, inlineHref, isPreviewableFile, openFileViewer } from '@/lib/fileViewer';
import { api, copyToClipboard, groupFamilies, inApp, nativeSend, showOsNotification, store, toast, LOCALE, featureOn, loadStatus } from '@/store';
import { answersToText, parseOptions, parseQuestions } from '@/questions';
import { FATAL_SPEECH, cleanDictation, fixTerms, joinText, mergeResults, needsSmartFormat, punctuate } from '@/dictation';
import AudioCard from '@/components/AudioCard.vue';
import MissionCard from '@/components/MissionCard.vue';
import ChatMarkdown from '@/components/ChatMarkdown.vue';
import ConversationList from '@/components/ConversationList.vue';
import Button from '@/components/ui/Button.vue';
import Input from '@/components/ui/Input.vue';
import Select from '@/components/ui/Select.vue';

const threads = ref([]);
const activeId = ref(localStorage.getItem('corvy_active_chat') || '');
const activeTitle = ref('Corvy');
const persistedMessages = ref([]);
const liveJobs = reactive(new Map()); // jobId -> { id, chatId, chatTitle, text, shownText, attachments, engine, task, status, queuePos, partial, step, stepDetail, createdAt, pendingPost }
const nowTick = ref(Date.now());
// Lo sirve el servidor de Corvy (carpeta assets/), no Vite.
const LOGO = '/assets/corvy.jpg';
const logoFailed = ref(false);
const ICON_BTN = 'size-11 shrink-0 inline-flex items-center justify-center rounded-lg bg-transparent border-0 text-subtle hover:text-foreground hover:bg-surface-2 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-background';
// "gemini-4-hydrogen-medium · code" -> modelo legible y tipo de trabajo en palabras.
const TASK_NAMES = { chat: 'Charla', code: 'Código', media: 'Multimedia', web: 'Navegador', pc: 'Tu PC', files: 'Archivos', research: 'Investigación', summary: 'Resumen', heavy: 'Trabajo pesado' };
function prettyModel(id) {
  const s = String(id || '').split('/').pop().replace(/^ollama:/, '').replace(/-(low|medium|high)$/, '');
  if (!s || s === 'Corvy') return '';
  return s.replace(/(\d)-(?=\d)/g, '$1.').split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
const metaModel = (m) => prettyModel(String(m.meta || '').split(' · ')[0]);
const metaTask = (m) => TASK_NAMES[String(m.meta || '').split(' · ')[1]] || '';
// "Pensando… · 0:03" -> ['Pensando…', '0:03']
const stepParts = (s) => { const i = String(s).lastIndexOf(' · '); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 3)]; };
// ?demo=chat: muestra todos los tipos de mensaje en un chat de ejemplo (no se guarda nada).
const DEMO = new URLSearchParams(location.search).get('demo') === 'chat';
const selectedEngine = ref('');
const modelOpen = ref(false);
const modelTrigger = ref(null);
const selectedTarget = ref(localStorage.getItem('corvy.chatTarget') || '');
const targetOpen = ref(false);
const targetTrigger = ref(null);
const miniNodes = ref([]);
async function loadMiniNodes() {
  try {
    const r = await api('/api/mini');
    miniNodes.value = Array.isArray(r?.nodes) ? r.nodes : [];
  } catch {}
}
function formatNodeStats(s) {
  if (!s || typeof s !== 'object') return '';
  const parts = [];
  if (s.cpu != null) parts.push(`CPU ${s.cpu}%`);
  if (s.ramUsedGb != null) parts.push(s.ramTotalGb != null ? `RAM ${s.ramUsedGb}/${s.ramTotalGb} GB` : `RAM ${s.ramUsedGb} GB`);
  return parts.join(' · ');
}
function selectTarget(id) {
  selectedTarget.value = id || '';
  if (id) localStorage.setItem('corvy.chatTarget', id);
  else localStorage.removeItem('corvy.chatTarget');
  targetOpen.value = false;
  targetTrigger.value?.focus();
}
function closeComposerMenu(event) {
  if (!modelOpen.value && !targetOpen.value) return;
  event.stopPropagation();
  (modelOpen.value ? modelTrigger.value : targetTrigger.value)?.focus();
  modelOpen.value = false;
  targetOpen.value = false;
}
const webSearch = ref(false);
const isEmpty = computed(() => !displayedMessages.value.length);
// Selector de modelo del diseño: Automático (el orquestador de Corvy) y un modelo disponible por familia.
const MODEL_TONES = ['bg-tertiary text-tertiary-foreground', 'bg-soft text-primary', 'bg-soft-cool text-cool', 'bg-alert text-alert-foreground'];
const modelChoices = computed(() => {
  const auto = { id: '', label: 'Automático', detail: 'Corvy elige el mejor para cada tarea', symbol: '✦', tone: MODEL_TONES[0] };
  const fams = groupFamilies((store.models?.agy || []).filter((m) => m.available));
  return [auto, ...fams.map(([fam, ms], i) => {
    const pick = ms.find((m) => /medium/i.test(m.effort || '')) || ms[0];
    return { id: pick.id, label: fam, detail: pick.label, symbol: fam.replace(/^(Gemini \d+(\.\d+)?|Claude)\s*/i, '').charAt(0).toUpperCase() || fam.charAt(0), tone: MODEL_TONES[(i + 1) % MODEL_TONES.length] };
  })];
});
const currentModel = computed(() => modelChoices.value.find((m) => m.id === selectedEngine.value) || modelChoices.value[0]);
const draft = ref('');
const pendingFiles = ref([]);
const uploading = ref(false);
const dragDepth = ref(0);
const draggingFiles = computed(() => dragDepth.value > 0);
const ttsEnabled = ref(false);
const recording = ref(false);
const transcribing = ref(false);
const sideOpen = ref(false);
const inspectorOpen = ref(false);
const sideDialog = ref(null);
const inspectorDialog = ref(null);
for (const [state, element] of [[sideOpen, sideDialog], [inspectorOpen, inspectorDialog]]) {
  watch(state, (open) => {
    const dialog = element.value;
    if (open && dialog?.isConnected && !dialog.open) dialog.showModal();
    else if (!open && dialog?.open) dialog.close();
  }, { flush: 'post' });
}
const atBottom = ref(true);
const expanded = reactive(new Set());
const renaming = ref(false);
const titleDraft = ref('');
const titleInput = ref(null);
const stopConfirm = ref('');
const stoppingId = ref('');
const clearConfirm = ref(false);
let stopTimer = null;
let clearTimer = null;

const logEl = ref(null);
const inputEl = ref(null);
const fileInput = ref(null);
let micRec = null;
let tempJobSeq = 1;
let creatingChatPromise = null;
let pollTimer = null;
let pollingNow = false;

const STEP_NAMES = { run_command: 'Ejecutando comando', read_file: 'Leyendo archivo', write_file: 'Escribiendo archivo', edit_file: 'Editando archivo', search: 'Buscando', list_dir: 'Revisando carpetas', browser: 'Usando navegador' };
const clock = (secs) => (secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
const stepLabel = (s) => STEP_NAMES[s] || Object.entries(STEP_NAMES).find(([k]) => String(s).includes(k.split('_')[0]))?.[1] || 'Trabajando';

const availableFamilies = computed(() => groupFamilies((store.models?.agy || []).filter(m => m.available)));
const defaultEngineLabel = computed(() => {
  const cur = store.models?.current || 'auto';
  if (cur === 'auto') return 'Auto (orquestador)';
  const found = [...(store.models?.agy || []), ...(store.models?.extras || [])].find(m => m.id === cur);
  return found?.label || cur;
});

const activeThreadJobs = computed(() =>
  [...liveJobs.values()]
    .filter(j => j.chatId === activeId.value && (j.status === 'queued' || j.status === 'running'))
    .sort((a, b) => a.createdAt - b.createdAt)
);

function threadCounts(chatId) {
  let running = 0;
  let queued = 0;
  for (const j of liveJobs.values()) {
    if (j.chatId !== chatId) continue;
    if (j.status === 'running') running++;
    else if (j.status === 'queued') queued++;
  }
  if (running || queued) return { running, queued };
  const t = threads.value.find(x => x.id === chatId);
  return { running: t?.running || 0, queued: t?.queued || 0 };
}

const displayedMessages = computed(() => {
  if (DEMO) return (demoMessages ||= reactive(buildDemo()));
  const list = [...persistedMessages.value];
  for (const j of activeThreadJobs.value) {
    const u = makeMsg('user', j.shownText || j.text || '', j.status === 'queued' ? 'En cola' : 'Ahora', [], j.attachments || []);
    u.key = `u-${j.id}`;
    list.push(u);

    const secs = Math.max(0, Math.round((nowTick.value - (j.startedAt || j.createdAt)) / 1000));
    const partial = j.partial ? parseOptions(parseQuestions(j.partial).text).text : '';
    const bot = makeMsg('bot', '', [j.engine || 'Corvy', j.task].filter(Boolean).join(' · '));
    bot.key = `b-${j.id}`;
    bot.displayText = partial;
    bot.streaming = true;
    bot.jobId = j.id;
    bot.jobStatus = j.status;
    bot.mission = j.mission || null;
    bot.activeAgent = j.activeAgent || { slug: 'corvy', title: j.engine === 'Planificador' ? 'Planificador' : 'Corvy' };
    if (j.pendingPost) {
      bot.step = 'Enviando a la cola…';
    } else if (j.status === 'queued') {
      bot.step = `${j.queuePos > 0 ? `En cola (#${j.queuePos})` : 'En cola'}… ${clock(secs)}`;
    } else {
      bot.step = j.step
        ? `${stepLabel(j.step)}${j.stepDetail ? `: ${j.stepDetail}` : '…'} · ${clock(secs)}`
        : `${partial ? 'Escribiendo' : 'Pensando'}… · ${clock(secs)}`;
    }
    list.push(bot);
  }
  return list;
});

const threadActions = computed(() => [...new Set(displayedMessages.value.flatMap(m => m.actions || []))].slice(-14).reverse());
const threadFiles = computed(() => [...new Set(displayedMessages.value.flatMap(m => [...(m.files || []), ...(m.attachPaths || [])]))].slice(-14).reverse());

function parseMessageParts(raw) {
  const s = String(raw || '');
  const files = [];
  const seen = new Set();
  const add = (p) => { const c = p.trim().replace(/[.,;)]+$/, ''); if (c && !seen.has(c)) { seen.add(c); files.push(c); } };
  const audios = [];
  s.replace(/\[AUDIO:\s*([^\]|]+?)\s*(?:\|\s*([^\]]*))?\]/gi, (_, p, q) => { add(p); audios.push({ path: p.trim(), quote: String(q || '').trim() }); return ''; });
  s.replace(/\[ARCHIVO:\s*([^\]]+)\]/gi, (_, p) => { add(p); return ''; });
  s.replace(/([A-Za-z]:\\[^\n\r"<>|*]+?\.[A-Za-z0-9]{2,6})/g, (m) => { add(m); return m; });
  for (const f of files) if (AUDIO_RE.test(f) && !audios.some((a) => a.path === f)) audios.push({ path: f, quote: '' });
  const displayText = s
    .replace(/\[AUDIO:[^\]]*\]\s*/gi, '')
    .replace(/\[ARCHIVO:\s*([^\]]+)\]\s*/gi, (_, p) => (IMG_RE.test(p.trim()) || AUDIO_RE.test(p.trim()) ? '' : `${p.trim()}\n`)).trim();
  const links = [...new Set(s.replace(/^.*\[OPCION\*?\].*$/gim, '').match(/https?:\/\/[^\s<)]+/g) || [])];
  return { displayText, files, links, audios };
}

function makeMsg(role, raw, meta = '', actions = [], attachPaths = []) {
  const parsed = parseMessageParts(raw);
  const q = role === 'bot' ? parseQuestions(parsed.displayText) : { text: parsed.displayText, questions: [] };
  const { text: parsedText, options } = role === 'bot' ? parseOptions(q.text) : { text: q.text, options: [] };
  // Los adjuntos del usuario se ven como miniatura o archivo: la marca de texto sobra.
  const text = role === 'user' ? parsedText.replace(/\n?\[Adjuntos: [^\]]*\]\s*$/, '') : parsedText;
  const questions = q.questions;
  return {
    role, raw, displayText: text, files: parsed.files, audios: parsed.audios, links: parsed.links, meta, actions, attachPaths, step: '', streaming: false,
    questions, answers: questions.map(() => ({ picked: [], other: '' })), answered: false,
    options: options.map((o) => ({ ...o, opening: false }))
  };
}

let demoMessages = null;
function buildDemo() {
  const at = (m, extra) => Object.assign(m, extra);
  return [
    at(makeMsg('user', 'volvamos al rediseño de la página de Mirador', '14:02'), { key: 'd1' }),
    at(makeMsg('bot', `## Retomemos Mirador
Tengo **6 versiones** guardadas. La última (\`v6\`) usa la paleta cálida y la tipografía editorial.

- Portada con buscador grande
- Fichas de departamento con fotos
- Contacto por WhatsApp

> Abrí Forge Studio para que las compares lado a lado.

\`\`\`css
.hero { font-family: 'Instrument Serif'; }
\`\`\`
Más detalles en https://ejemplo.cl/mirador`, 'gemini-4-hydrogen-medium · code', ['read_file: Mirador/.designs/meta.json', 'run_command: node forja.js start', 'browser open http://127.0.0.1:4321']), { key: 'd2', seq: 0 }),
    at(makeMsg('user', 'te paso el brief nuevo', '14:05', [], ['C:\\Proyectos\\Mirador\\brief-mirador.pdf']), { key: 'd3' }),
    at(makeMsg('bot', `Leí el brief. Antes de seguir:
[PREGUNTA] ¿Qué dirección seguimos? | (Recomendado) Editorial cálida | Minimal oscuro | Mantener la actual
[PREGUNTA+] ¿Qué secciones cambio? | Portada | Departamentos | Contacto`, 'claude-sonnet-5-5-medium · chat'), { key: 'd4' }),
    at(makeMsg('bot', `Listo, dejé la versión 7 con la portada nueva.
[ARCHIVO: C:\\Proyectos\\Mirador\\v7-portada.html]`, 'gemini-pro-orchestrator-neon · heavy'), { key: 'd5' }),
    at(makeMsg('user', 'perfecto, ahora adáptalo a celular', 'Ahora'), { key: 'd6' }),
    at(makeMsg('bot', 'Revisando la versión 7 a 390 px…', 'gemini-4-hydrogen-medium · code'), { key: 'd7', streaming: true, jobId: 'demo', jobStatus: 'running', step: 'Editando archivo: v7-portada.html · 0:42' }),
    at(makeMsg('user', 'y súbelo a Vercel cuando termines', 'En cola'), { key: 'd8' }),
    at(makeMsg('bot', '', 'Corvy'), { key: 'd9', streaming: true, jobId: 'demo2', jobStatus: 'queued', step: 'En cola (#1)… 0:05' }),
  ];
}

const AUDIO_RE = /\.(ogg|oga|opus|m4a|mp3|wav|aac)$/i;
const chipFiles = (m) => [...new Set([...(m.files || []), ...(m.attachPaths || []).filter((f) => !IMG_RE.test(f))])].filter((f) => !AUDIO_RE.test(f));
const imagesOf = (m) => [...new Set([...(m.files || []), ...(m.attachPaths || [])])].filter((f) => IMG_RE.test(f));
const imageHref = inlineHref;

function fileChipIcon(f) {
  const k = getFileViewerKind(f);
  if (k === 'pptx' || k === 'legacy-ppt') return Presentation;
  if (k === 'video') return Film;
  if (k === 'image') return ImageIcon;
  return FileText;
}

function openViewer(f) {
  if (IMG_RE.test(f)) {
    const list = [...new Set(displayedMessages.value.flatMap(imagesOf))];
    openFileViewer(f, list.length ? list : [f]);
  } else {
    openFileViewer(f);
  }
}

function onFileLinkClick(e, f) {
  if (isPreviewableFile(f)) {
    e.preventDefault();
    openViewer(f);
  }
}
function shareToPhone(p) {
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'share_file', url: new URL(downloadHref(p), location.href).href, name: baseName(p) }));
  toast('Preparando para compartir…');
}
async function playOption(o) {
  o.opening = true;
  try {
    await api('/api/ext/exec', 'POST', { action: 'open', params: { url: o.url } });
    toast(`Reproduciendo «${o.title.slice(0, 40)}»`);
  } catch (e) { toast(e.message); }
  finally { o.opening = false; }
}

const lastIdx = computed(() => displayedMessages.value.length - 1);
const qLocked = (m, idx) => m.answered || idx !== lastIdx.value || activeThreadJobs.value.length > 0;
function pickOption(m, idx, qi, label) {
  if (qLocked(m, idx)) return;
  const qq = m.questions[qi];
  const a = m.answers[qi];
  if (qq.multi) {
    a.picked = a.picked.includes(label) ? a.picked.filter((x) => x !== label) : [...a.picked, label];
    return;
  }
  a.picked = [label];
  a.other = '';
  if (m.questions.length === 1) answerQuestions(m, idx);
}
const canAnswer = (m) => m.answers.some((a) => a.picked.length || a.other.trim());
function answerQuestions(m, idx) {
  if (qLocked(m, idx) || !canAnswer(m)) return;
  m.answered = true;
  draft.value = answersToText(m.questions, m.answers);
  send();
}

// Sigue la respuesta solo si estabas abajo: leer más arriba no debe hacerte saltar.
function onLogScroll() {
  const el = logEl.value;
  if (el) atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function scrollBottom(force = false) {
  if (!force && !atBottom.value) return;
  nextTick(() => {
    if (!logEl.value) return;
    logEl.value.scrollTop = logEl.value.scrollHeight;
    atBottom.value = true;
  });
}

const msgKey = (m, idx) => m.key || idx;
const isLong = (m) => m.displayText.length > 700 || m.displayText.split('\n').length > 9;
function toggleExpanded(key) {
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
}

function reuseMessage(m) {
  draft.value = m.displayText;
  nextTick(() => {
    autoGrow();
    inputEl.value?.focus();
  });
}

const draftKey = (id) => `corvy_draft_${id || 'nuevo'}`;
function loadDraft(id) {
  try { return localStorage.getItem(draftKey(id)) || ''; } catch { return ''; }
}
function saveDraft(id, text) {
  try {
    if (text.trim()) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {}
}

function autoGrow() {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
}

// En el celular Enter hace un salto de línea: ahí se envía con el botón.
const touchKeyboard = inApp || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
function onEnterKey(e) {
  if (e.shiftKey || e.isComposing || touchKeyboard) return;
  e.preventDefault();
  send();
}

watch(draft, (value) => {
  saveDraft(activeId.value, value);
  nextTick(autoGrow);
});

function formatShownText(text, attachments = []) {
  if (!attachments?.length) return String(text || '');
  const names = attachments.map(baseName).join(', ');
  return `${text || ''}${text ? '\n' : ''}[Adjuntos: ${names}]`;
}

function upsertServerJob(j) {
  const prev = liveJobs.get(j.id);
  const partialChanged = prev && j.partial && j.partial !== prev.partial;
  liveJobs.set(j.id, {
    ...j,
    shownText: prev?.shownText || formatShownText(j.text, j.attachments),
    pendingPost: false
  });
  if (partialChanged && j.chatId === activeId.value) scrollBottom();
}

function turnsToMessages(turns = []) {
  const loaded = [];
  for (const t of turns) {
    const attTxt = t.attachments?.length ? `\n[Adjuntos: ${t.attachments.map(baseName).join(', ')}]` : '';
    const turn = loaded.length;
    if (t.q) loaded.push({ ...makeMsg('user', `${t.q}${attTxt}`, (t.t || '').slice(11, 16), [], t.attachments || []), key: `t-${turn}-u` });
    if (t.a) loaded.push({ ...makeMsg('bot', t.a, [t.engine || 'Corvy', t.task].filter(Boolean).join(' · '), t.actions || []), key: `t-${turn}-b`, seq: t.seq, rating: t.rating || null, missionId: t.missionId || '', noteOpen: false, note: '' });
  }
  return loaded;
}

async function refreshThreads() {
  const r = await api('/api/chats');
  threads.value = r.chats || [];
  return threads.value;
}

async function loadThread(id) {
  const d = await api(`/api/chat/thread?id=${encodeURIComponent(id)}`);
  if (activeId.value !== id) return null;
  activeTitle.value = d.chat.title || 'Chat';
  persistedMessages.value = turnsToMessages(d.chat.turns);
  for (const j of d.jobs || []) upsertServerJob(j);
  if ((d.jobs || []).length) ensurePolling();
  return d.chat;
}

async function selectThread(id) {
  liveStop?.(true);
  renaming.value = false;
  expanded.clear();
  activeId.value = id || '';
  draft.value = loadDraft(activeId.value);
  if (activeId.value) localStorage.setItem('corvy_active_chat', activeId.value);
  else localStorage.removeItem('corvy_active_chat');
  sideOpen.value = false;
  persistedMessages.value = [];
  if (!activeId.value) { activeTitle.value = 'Nuevo chat'; return; }
  try {
    await loadThread(activeId.value);
    scrollBottom(true);
  } catch {
    activeId.value = '';
    localStorage.removeItem('corvy_active_chat');
    activeTitle.value = 'Nuevo chat';
  }
}

async function newThread(title) {
  // Sin título propio, reutiliza un chat nuevo que siga vacío en vez de apilar "Nuevo chat" sin mensajes.
  const empty = !title && threads.value.find((t) => !t.count && t.title === 'Nuevo chat');
  if (empty) {
    await selectThread(empty.id);
    inputEl.value?.focus();
    return empty.id;
  }
  const d = await api('/api/chat/thread', 'POST', { action: 'create', title: typeof title === 'string' && title ? title.slice(0, 60) : 'Nuevo chat' });
  await refreshThreads();
  await selectThread(d.chat.id);
  inputEl.value?.focus();
  return d.chat.id;
}

async function ensureTargetChatId() {
  if (activeId.value) return activeId.value;
  if (!creatingChatPromise) {
    creatingChatPromise = api('/api/chat/thread', 'POST', { action: 'create', title: 'Nuevo chat' })
      .then((d) => {
        activeId.value = d.chat.id;
        activeTitle.value = d.chat.title || 'Nuevo chat';
        localStorage.setItem('corvy_active_chat', activeId.value);
        refreshThreads().catch(() => {});
        return d.chat.id;
      })
      .finally(() => { creatingChatPromise = null; });
  }
  return creatingChatPromise;
}

async function deleteThread(id) {
  for (const [k, v] of liveJobs.entries()) if (v.chatId === id) liveJobs.delete(k);
  const d = await api('/api/chat/thread', 'POST', { action: 'delete', id });
  saveDraft(id, '');
  threads.value = d.chats || [];
  if (activeId.value === id) await selectThread(threads.value[0]?.id || '');
  toast('Conversación eliminada');
}

function askClearThread() {
  clearTimeout(clearTimer);
  if (clearConfirm.value) {
    clearConfirm.value = false;
    clearCurrentThread();
    return;
  }
  clearConfirm.value = true;
  clearTimer = setTimeout(() => { clearConfirm.value = false; }, 4000);
}

async function clearCurrentThread() {
  if (!activeId.value) return;
  for (const [k, v] of liveJobs.entries()) if (v.chatId === activeId.value && v.status !== 'running') liveJobs.delete(k);
  await api('/api/chat/thread', 'POST', { action: 'clear', id: activeId.value });
  persistedMessages.value = [];
  refreshThreads().catch(() => {});
  toast('Historial del hilo vaciado');
}

async function renameThread() {
  if (!activeId.value) return;
  titleDraft.value = activeTitle.value;
  renaming.value = true;
  await nextTick();
  titleInput.value?.select();
}

async function saveTitle() {
  if (!renaming.value) return;
  renaming.value = false;
  const title = titleDraft.value.trim();
  if (!title || title === activeTitle.value || !activeId.value) return;
  try {
    const d = await api('/api/chat/thread', 'POST', { action: 'rename', id: activeId.value, title });
    activeTitle.value = d.chat.title;
    refreshThreads().catch(() => {});
  } catch (err) {
    toast(err.message);
  }
}

async function uploadFiles(rawFiles) {
  const files = Array.from(rawFiles || []).filter(Boolean);
  if (!files.length) return;
  uploading.value = true;
  toast(`Subiendo ${files.length === 1 ? (files[0].name || 'archivo') : `${files.length} archivos`}...`);
  try {
    for (const file of files) {
      try {
        const fallbackExt = (file.type && file.type.split('/')[1]?.split('+')[0]) || 'bin';
        const rawName = file.name && file.name !== 'image.png'
          ? file.name
          : `pegado-${Date.now().toString().slice(-6)}.${file.type === 'image/png' ? 'png' : fallbackExt}`;
        const r = await fetch(`/api/upload?name=${encodeURIComponent(rawName)}`, { method: 'POST', credentials: 'same-origin', body: file });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || `HTTP ${r.status}`);
        pendingFiles.value.push({ name: d.name, path: d.path });
      } catch (err) { toast(`Error: ${err.message}`); }
    }
  } finally {
    uploading.value = false;
  }
}

async function onFilesSelected(e) {
  await uploadFiles(e.target.files);
  e.target.value = '';
}

function extractClipboardFiles(clipboardData) {
  if (!clipboardData) return [];
  const fromItems = Array.from(clipboardData.items || [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean);
  if (fromItems.length) return fromItems;
  return Array.from(clipboardData.files || []);
}

function onPaste(e) {
  const files = extractClipboardFiles(e.clipboardData);
  if (!files.length) return;
  e.preventDefault();
  uploadFiles(files);
}

function hasDragFiles(e) {
  return Array.from(e.dataTransfer?.types || []).includes('Files');
}
function onDragEnter(e) {
  if (!hasDragFiles(e)) return;
  dragDepth.value++;
}
function onDragOver(e) {
  if (!hasDragFiles(e)) return;
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
}
function onDragLeave(e) {
  if (!hasDragFiles(e)) return;
  dragDepth.value = Math.max(0, dragDepth.value - 1);
}
function onDrop(e) {
  dragDepth.value = 0;
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length) uploadFiles(files);
}

function handleFinishedJob(j) {
  liveJobs.delete(j.id);
  refreshThreads().catch(() => {});
  loadStatus(); // Corvy pudo cambiar la interfaz (ui.set) o las funciones: se aplica sin recargar.
  const isCurrent = j.chatId === activeId.value;
  if (isCurrent) {
    loadThread(j.chatId).then(() => scrollBottom()).catch(() => {});
    if (j.chatTitle) activeTitle.value = j.chatTitle;
  }
  if (j.status === 'cancelled') {
    toast('Tarea cancelada de la cola');
    return;
  }
  const msg = makeMsg('bot', j.message);
  const spoken = msg.questions.length ? `${msg.displayText}\n${msg.questions.map((x) => x.q).join('\n')}` : msg.displayText;
  if (!isCurrent) toast(`Corvy respondió en «${j.chatTitle || 'otro chat'}»`);
  if (document.hidden) showOsNotification(msg.questions.length ? 'Corvy tiene preguntas' : `Corvy · ${j.chatTitle || 'Chat'}`, spoken, j.id);
  if (isCurrent && ttsEnabled.value && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(spoken.slice(0, 420));
    u.lang = LOCALE;
    speechSynthesis.speak(u);
  }
}

async function pollJobsOnce() {
  if (pollingNow) return;
  pollingNow = true;
  nowTick.value = Date.now();
  try {
    const trackedIds = [...liveJobs.values()].filter(j => !j.pendingPost).map(j => j.id);
    const qs = trackedIds.length ? `?ids=${encodeURIComponent(trackedIds.join(','))}` : '';
    const r = await api(`/api/chat/jobs${qs}`);
    const returnedIds = new Set();
    for (const j of r.jobs || []) {
      returnedIds.add(j.id);
      if (j.status === 'queued' || j.status === 'running') upsertServerJob(j);
      else if (liveJobs.has(j.id)) handleFinishedJob(j);
    }
    for (const id of trackedIds) {
      if (!returnedIds.has(id)) {
        const gone = liveJobs.get(id);
        liveJobs.delete(id);
        if (gone?.chatId === activeId.value) loadThread(activeId.value).catch(() => {});
      }
    }
  } catch {
  } finally {
    pollingNow = false;
    scheduleNextPoll();
  }
}

function scheduleNextPoll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (!liveJobs.size) return;
  let oldest = Date.now();
  for (const j of liveJobs.values()) if (j.createdAt < oldest) oldest = j.createdAt;
  const delay = Date.now() - oldest < 60000 ? 480 : 1400;
  pollTimer = setTimeout(pollJobsOnce, delay);
}

function ensurePolling(immediate = false) {
  if (immediate) {
    clearTimeout(pollTimer);
    pollTimer = null;
    pollJobsOnce();
  } else if (!pollTimer && liveJobs.size) {
    scheduleNextPoll();
  }
}

async function cancelJob(id) {
  try {
    await api('/api/chat/job/cancel', 'POST', { id });
    liveJobs.delete(id);
    refreshThreads().catch(() => {});
    toast('Tarea cancelada de la cola');
  } catch (err) {
    toast(err.message);
  }
}

async function stopJob(id) {
  clearTimeout(stopTimer);
  if (stopConfirm.value !== id) {
    stopConfirm.value = id;
    stopTimer = setTimeout(() => { stopConfirm.value = ''; }, 4000);
    return;
  }
  stopConfirm.value = '';
  stoppingId.value = id;
  try {
    const r = await api('/api/activity/stop', 'POST', { id });
    toast(r.message);
  } catch (err) {
    toast(err.message);
  } finally {
    stoppingId.value = '';
  }
}

function sendQuick(txt) { draft.value = txt; send(); }
// Tarjetas de la bienvenida: lo que más se pide, más los atajos propios del usuario (data/ui.json).
const TONES = ['bg-tertiary text-tertiary-foreground', 'bg-soft text-primary', 'bg-soft-cool text-cool'];
const starters = computed(() => {
  const list = [
    { icon: Cpu, title: 'Estado del PC', text: 'CPU, RAM, GPU y si hay algo urgente hoy.', prompt: 'Resume mi PC: CPU, RAM y si hay algo urgente hoy' },
    { icon: CalendarDays, title: 'Mi semana', text: 'Agenda y pendientes de los próximos días.', prompt: 'Revisa mi agenda y pendientes de esta semana' },
    featureOn('correo')
      ? { icon: Mail, title: 'Correos nuevos', text: 'Un resumen rápido de lo no leído en Gmail.', prompt: 'Revisa mis correos nuevos en Gmail' }
      : { icon: FolderGit2, title: 'Mis proyectos', text: 'Qué cambió en tus repositorios locales.', prompt: 'Revisa mis proyectos activos y dime qué cambió' },
    ...(store.status?.ui?.quickActions || []).map((q) => ({ icon: Zap, title: q.label, text: q.prompt, prompt: q.prompt }))
  ];
  return list.map((s, i) => ({ ...s, tone: TONES[i % TONES.length] }));
});

async function send() {
  liveStop?.(true);
  const typed = draft.value.trim();
  // "Buscar en la web" agrega el pedido de buscar en internet con fuentes; se apaga después de enviar.
  const val = webSearch.value && typed ? `Busca en internet y cita las fuentes con su URL: ${typed}` : typed;
  webSearch.value = false;
  const attachments = pendingFiles.value.map(f => f.path);
  if (!val && !attachments.length) return;
  const shown = formatShownText(val, attachments);
  const engineChoice = selectedEngine.value || undefined;
  draft.value = '';
  saveDraft(activeId.value, '');
  if (inputEl.value) inputEl.value.style.height = 'auto';
  pendingFiles.value = [];

  const tempId = `tmp-${tempJobSeq++}`;
  try {
    const targetChatId = await ensureTargetChatId();
    liveJobs.set(tempId, {
      id: tempId,
      chatId: targetChatId,
      chatTitle: targetChatId === activeId.value ? activeTitle.value : 'Chat',
      text: val || 'Archivos adjuntos',
      shownText: shown,
      attachments,
      engine: engineChoice || 'Auto',
      task: '',
      status: 'queued',
      queuePos: 0,
      partial: '',
      step: '',
      createdAt: Date.now(),
      pendingPost: true
    });
    if (targetChatId === activeId.value) scrollBottom(true);

    const start = await api('/api/chat/send', 'POST', { value: val, engine: engineChoice, attachments, chatId: targetChatId, target: selectedTarget.value || undefined });
    liveJobs.delete(tempId);
    if (start.chatTitle && start.chatId === activeId.value) activeTitle.value = start.chatTitle;
    liveJobs.set(start.jobId, {
      id: start.jobId,
      chatId: start.chatId,
      chatTitle: start.chatTitle || activeTitle.value,
      text: val || 'Archivos adjuntos',
      shownText: shown,
      attachments,
      engine: start.engine || 'Corvy',
      task: start.task || '',
      status: 'queued',
      queuePos: 0,
      partial: '',
      step: '',
      createdAt: Date.now(),
      pendingPost: false
    });
    refreshThreads().catch(() => {});
    ensurePolling(true);
  } catch (err) {
    liveJobs.delete(tempId);
    toast(`Error: ${err.message}`);
  }
}

async function copyText(txt) { toast(await copyToClipboard(txt) ? 'Respuesta copiada' : 'No pude copiar'); }
const playingMsgId = ref(null);
let botAudioEl = null;
async function speakBotMessage(m) {
  const txt = String(m?.raw || '').trim();
  if (!txt) return;
  if (botAudioEl) { try { botAudioEl.pause(); } catch {} botAudioEl = null; }
  if (playingMsgId.value === m.id) { playingMsgId.value = null; return; }
  playingMsgId.value = m.id;
  try {
    // Con la voz local instalada se usa la que elegiste en Perfil, sin internet; si no, la de Gemini como antes.
    if (store.voice?.installed) {
      const w = await fetch('/api/voice/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: txt.slice(0, 3000) }) });
      if (!w.ok) throw new Error((await w.json()).message);
      botAudioEl = new Audio(URL.createObjectURL(await w.blob()));
    } else {
      const r = await api('/api/gemini/tts', 'POST', { text: txt.slice(0, 1500) });
      if (!r.downloadUrl) throw new Error('Sin audio generado');
      botAudioEl = new Audio(r.downloadUrl);
    }
    botAudioEl.onended = () => { if (playingMsgId.value === m.id) playingMsgId.value = null; };
    botAudioEl.onerror = () => { if (playingMsgId.value === m.id) playingMsgId.value = null; toast('No pude reproducir el audio'); };
    await botAudioEl.play();
  } catch (e) {
    playingMsgId.value = null;
    toast(`Error de audio: ${e.message}`);
  }
}
async function rate(m, rating, note = '') {
  try {
    const r = await api('/api/chat/thread', 'POST', { action: 'rate', id: activeId.value, seq: m.seq, rating, note: note.trim() });
    m.rating = r.rating;
    m.noteOpen = rating === 'down' && !note.trim();
    if (note.trim() || rating !== 'down') toast(r.message);
  } catch (e) { toast(e.message); }
}
function toggleTts() { ttsEnabled.value = !ttsEnabled.value; toast(ttsEnabled.value ? 'Lectura en voz activada' : 'Lectura en voz desactivada'); }

let micStream = null;
let micStarting = false;
let liveStop = null;
let liveUnavailable = false;
let vocab = [];

// Pipeline híbrido de 2 etapas para el dictado en vivo:
// 1) Etapa 1 determinista en navegador (0 ms, 0 tokens).
// 2) Etapa 2 (modelo local Ollama o rápido gratis, 0 cuota principal) solo si hay autocorrecciones, listas o dictado largo.
function polishDictatedDraft(base, rawDictated, vocabList = []) {
  const stage1 = cleanDictation(rawDictated, vocabList);
  if (!stage1) return;
  const expected = joinText(base, stage1);
  draft.value = expected;
  autoGrow();
  if (!needsSmartFormat(stage1)) return;
  api('/api/dictation/format', 'POST', { text: stage1 }).then((r) => {
    // Solo reemplaza si el usuario no editó ni envió el borrador mientras tanto.
    if (r?.ok && r.text && r.stage === 2 && draft.value === expected) {
      draft.value = joinText(base, r.text);
      autoGrow();
    }
  }).catch(() => {});
}

// Texto en vivo mientras hablas. El reconocedor se apaga solo en los silencios: se relanza hasta que toques terminar.
function startLive(SR) {
  api('/api/vocabulario').then((d) => { vocab = d.entries || []; }).catch(() => {}); // se relee cada vez: toma lo que Corvy aprendió
  const base = draft.value.trim();
  const cumulative = /Android/i.test(navigator.userAgent);
  let committed = '';
  let current = '';
  let rec = null;
  let running = false;
  let stopped = false;
  let finished = false;
  let fatal = '';
  let quickEnds = 0;
  let startedAt = 0;
  let restartTimer = null;
  // Se corrige solo lo que se muestra: committed/current quedan como los entrega el reconocedor para unir bien los tramos.
  const show = () => { draft.value = joinText(base, fixTerms(joinText(committed, current), vocab)); };
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(restartTimer);
    liveStop = null;
    recording.value = false;
    const rawDictated = joinText(committed, current);
    if (rawDictated) polishDictatedDraft(base, rawDictated, vocab);
    autoGrow();
  };
  const begin = () => {
    rec = new SR();
    rec.lang = LOCALE;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      if (finished) return;
      quickEnds = 0;
      current = mergeResults(Array.from(ev.results, (r) => r[0].transcript), cumulative);
      show();
    };
    rec.onerror = (ev) => { if (FATAL_SPEECH.has(ev?.error)) fatal = ev.error; };
    rec.onend = () => {
      running = false;
      committed = joinText(committed, current);
      current = '';
      show();
      if (stopped) { finish(); inputEl.value?.focus(); return; }
      quickEnds = Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
      if (fatal || quickEnds >= 5) {
        const heardNothing = !committed;
        finish();
        if (heardNothing) { liveUnavailable = true; if (canChunk()) startChunkedLive(); else toggleRecorded(); }
        else toast('El dictado en vivo se detuvo; tu texto quedó guardado');
        return;
      }
      restartTimer = setTimeout(begin, 150);
    };
    startedAt = Date.now();
    running = true;
    try {
      rec.start();
    } catch {
      running = false;
      finish();
      liveUnavailable = true;
      if (canChunk()) startChunkedLive(); else toggleRecorded();
    }
  };
  liveStop = (discard = false) => {
    stopped = true;
    clearTimeout(restartTimer);
    if (discard) {
      if (rec) { rec.onresult = rec.onerror = rec.onend = null; try { rec.abort(); } catch {} }
      finish();
    } else if (running) {
      try { rec.stop(); } catch { finish(); }
      setTimeout(finish, 1500); // Algunos WebView no avisan el final tras detener.
    } else {
      finish();
    }
  };
  recording.value = true;
  begin();
}

function clearDraft() {
  liveStop?.(true);
  draft.value = '';
  inputEl.value?.focus();
}

// Tocar para empezar y tocar para terminar: las pausas para pensar nunca cortan el dictado.
// Brave trae SpeechRecognition pero sin el servicio de Google (falla con "network"): ahí va directo al dictado por tramos.
const canChunk = () => !inApp && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
async function toggleMic() {
  if (liveStop) { liveStop(); return; }
  if (recording.value || transcribing.value || micStarting) return toggleRecorded();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR && !liveUnavailable && !navigator.brave) { startLive(SR); return; }
  if (canChunk()) { startChunkedLive(); return; }
  await toggleRecorded();
}

// Dictado en vivo por tramos (Brave, Firefox o si falla el reconocimiento del navegador): cada tramo termina en tu
// próxima pausa (o a los 6 s), se transcribe en el PC mientras sigues hablando y el texto aparece en orden.
// Las pausas solo cierran el tramo: el dictado sigue hasta que tocas el micrófono otra vez.
const CHUNK_MIN_MS = 1200;
const CHUNK_MAX_MS = 6000;
const PAUSE_MS = 350;
async function startChunkedLive() {
  micStarting = true;
  recording.value = true;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { recording.value = false; return toast('Sin permiso de micrófono'); }
  finally { micStarting = false; }
  micStream = stream;
  let vocab = [];
  api('/api/vocabulario').then((d) => { vocab = d.entries || []; }).catch(() => {});
  const base = draft.value.trim();
  // Un tramo por pedazo de frase, con cuánto duró la pausa después (para la coma o el punto).
  const pieces = [];
  let finalized = false;
  let speechEndAt = 0; // cuándo terminaste de hablar en el último tramo con voz (0 = se cortó mientras hablabas)
  let stopped = false;
  let discarded = false;
  let pending = 0;
  let chain = Promise.resolve();
  let cur = null;
  // Nivel de voz para cortar en pausas. El umbral se adapta al ruido de fondo (ventilador, música baja).
  let ctx = null, analyser = null, buf = null, floor = 0.01;
  try {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    buf = new Float32Array(analyser.fftSize);
    // Brave crea el AudioContext en pausa si no nace del toque: suspendido mide 0 y todo parecería silencio.
    await ctx.resume().catch(() => {});
    if (ctx.state !== 'running') analyser = null;
  } catch { analyser = null; }
  let heardAny = false; // si el medidor nunca marca nada, no sirve: se vuelve a tramos fijos sin filtrar silencio
  const level = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  };
  const render = () => {
    if (discarded) return;
    draft.value = joinText(base, fixTerms(punctuate(pieces, finalized), vocab));
    autoGrow();
  };
  const finalize = () => {
    finalized = true;
    transcribing.value = false;
    if (discarded) return;
    const rawDictated = punctuate(pieces, true);
    if (rawDictated) polishDictatedDraft(base, rawDictated, vocab);
    else render();
  };
  const send = (blob, voiced = true) => {
    if (blob.size < 1200 || !voiced) return; // tramo vacío o de puro silencio: no se gasta una llamada
    const prev = pieces[pieces.length - 1];
    if (prev && prev.pauseAfter == null) prev.pauseAfter = 0; // sin medidor de pausas: se une sin coma
    const piece = { text: '', pauseAfter: null };
    pieces.push(piece);
    pending++;
    const req = api('/api/voice-note?mode=dictate&name=tramo.webm', 'POST', blob).then((r) => r.text || '').catch(() => '');
    chain = chain.then(() => req).then((t) => { piece.text = t; render(); })
      .finally(() => { if (--pending === 0 && stopped) finalize(); });
  };
  const next = () => {
    if (stopped) {
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      if (!pending) finalize(); // el último tramo era silencio: cierra la oración igual
      return;
    }
    const chunks = [];
    const rec = new MediaRecorder(stream);
    cur = rec;
    const t0 = Date.now();
    let voiced = !analyser; // sin medidor de nivel, todo tramo cuenta como voz
    let quietSince = 0;
    let watch = null;
    rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearInterval(watch);
      if (voiced) speechEndAt = quietSince; // 0 si se cortó a los 6 s mientras hablabas
      send(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), voiced);
      next();
    };
    rec.start();
    watch = setInterval(() => {
      if (rec.state !== 'recording') return clearInterval(watch);
      const age = Date.now() - t0;
      const l = analyser ? level() : 0;
      if (analyser) {
        if (l > 0) heardAny = true;
        else if (!heardAny && age >= 1500) { analyser = null; voiced = true; }
      }
      if (analyser) {
        // Ruido de fondo = el nivel más bajo reciente: baja al tiro y sube lento (así lo aprende aunque haya ruido desde el inicio).
        floor = l < floor ? l : floor + (l - floor) * 0.003;
        const speaking = l > Math.max(0.012, floor * 2.5);
        if (speaking && !voiced) {
          // Primera voz del tramo: ahora se sabe cuánto duró la pausa anterior (coma o punto).
          const prev = pieces[pieces.length - 1];
          if (prev && prev.pauseAfter == null) { prev.pauseAfter = speechEndAt ? Date.now() - speechEndAt : 0; render(); }
        }
        if (speaking) { voiced = true; quietSince = 0; } else if (!quietSince) quietSince = Date.now();
        // Corta en la pausa tras haber hablado: el texto aparece apenas haces una pausa.
        if (voiced && age >= CHUNK_MIN_MS && quietSince && Date.now() - quietSince >= PAUSE_MS) return rec.stop();
      }
      if (age >= (analyser ? CHUNK_MAX_MS : 3500)) rec.stop();
    }, 50);
  };
  liveStop = (discard = false) => {
    stopped = true;
    discarded = discard;
    liveStop = null;
    micStream = null;
    recording.value = false;
    try { if (cur?.state === 'recording') cur.stop(); else stream.getTracks().forEach((t) => t.stop()); } catch {}
    // El último tramo sigue transcribiéndose: se muestra "transcribiendo" hasta que llegue (finalize lo apaga).
    if (!discard) transcribing.value = true;
    else transcribing.value = false;
    chain.finally(() => inputEl.value?.focus());
  };
  next();
}

// Respaldo si este navegador no tiene reconocimiento en vivo: graba y transcribe al terminar.
async function toggleRecorded() {
  if (transcribing.value || micStarting) return;
  if (micRec) {
    try { micRec.stop(); } catch {}
    return;
  }
  if (inApp) {
    if (recording.value) {
      recording.value = false;
      transcribing.value = true;
      nativeSend({ type: 'dictate_stop' });
    } else {
      store.dictatingToChat = true;
      recording.value = true;
      nativeSend({ type: 'dictate_start' });
    }
    return;
  }
  if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
    try {
      // El micrófono tarda en abrir: un doble toque no debe iniciar dos grabaciones.
      micStarting = true;
      recording.value = true;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        recording.value = false;
        throw e;
      } finally {
        micStarting = false;
      }
      const chunks = [];
      const rec = new MediaRecorder(micStream);
      micRec = rec;
      recording.value = true;
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      rec.onstop = async () => {
        micStream?.getTracks().forEach((t) => t.stop());
        micStream = null;
        micRec = null;
        recording.value = false;
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 400) return;
        transcribing.value = true;
        try {
          const r = await api('/api/voice-note?mode=dictate&name=dictado.webm', 'POST', blob);
          if (r.text) {
            draft.value = draft.value.trim() ? `${draft.value.trim()} ${r.text}` : r.text;
            await nextTick();
            autoGrow();
            inputEl.value?.focus();
          } else {
            toast(r.message || 'No escuché voz clara');
          }
        } catch (e) {
          toast(`Error al transcribir: ${e.message}`);
        } finally {
          transcribing.value = false;
        }
      };
      rec.start();
      return;
    } catch {}
  }
  toast('Dictado no disponible en este navegador');
}

let ready = false;
async function consumePrefill() {
  const p = store.chatPrefill;
  if (!p || !ready) return;
  store.chatPrefill = '';
  const opts = typeof p === 'string' ? { text: p, send: true } : p;
  if (opts.newThread) await newThread(opts.title);
  draft.value = opts.append && draft.value.trim() ? `${draft.value.trim()} ${opts.text || ''}` : (opts.text || '');
  for (const f of opts.files || []) if (f?.path) pendingFiles.value.push({ path: f.path, name: f.name || baseName(f.path) });
  await nextTick();
  if (opts.send !== false) send();
  else { autoGrow(); inputEl.value?.focus(); }
}
watch(() => store.chatPrefill, consumePrefill);
// La lupa de "Conversaciones recientes" del menú lateral abre el cajón con todas.
watch(() => store.chatDrawer, (open) => { if (open) { sideOpen.value = true; store.chatDrawer = false; } });
// La APK avisa al terminar de transcribir o si falló la grabación.
watch(() => store.dictatingToChat, (active) => {
  if (!active) { recording.value = false; transcribing.value = false; }
});
watch(() => store.status?.activeTasks?.length, (n) => {
  if (n > 0 && !liveJobs.size) pollJobsOnce();
});
// La barra de actividad pide abrir un hilo; si el chat aún no carga, lo toma onMounted.
watch(() => store.chatOpenId, (id) => {
  if (!id || !ready) return;
  store.chatOpenId = '';
  selectThread(id);
});
// Las tareas en curso también se ven desde otras pestañas: el chat se entera aunque no las haya creado él.
watch(() => store.activity?.running, (n) => {
  if (n > 0 && !liveJobs.size) pollJobsOnce();
});

onMounted(async () => {
  loadMiniNodes();
  const list = await refreshThreads().catch(() => []);
  const wanted = store.chatOpenId;
  store.chatOpenId = '';
  const preferred = wanted || activeId.value;
  const target = list.some(c => c.id === preferred) ? preferred : (list[0]?.id || '');
  await selectThread(target);
  await pollJobsOnce();
  ready = true;
  // La notificación pudo pedir un chat mientras este cargaba (el watch lo ignora antes de ready).
  if (store.chatOpenId) { const id = store.chatOpenId; store.chatOpenId = ''; await selectThread(id); }
  consumePrefill();
});

onUnmounted(() => {
  clearTimeout(stopTimer);
  clearTimeout(clearTimer);
  liveStop?.(true);
  clearTimeout(pollTimer);
  pollTimer = null;
});
</script>
