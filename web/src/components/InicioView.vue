<template>
  <div>
    <!-- .screen-head -->
    <div class="flex flex-wrap items-end justify-between gap-3 mb-3.5 md:mb-5 px-1 md:px-0">
      <div>
        <div class="text-xs md:text-ui font-medium text-muted-foreground first-letter:uppercase">{{ todayLabel }}</div>
        <h2 class="m-0 mt-1 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
          {{ greetingLabel }}{{ st?.ownerName ? `, ${st.ownerName}` : '' }}
        </h2>
      </div>
      <div class="hidden md:flex items-center gap-2">
        <button
          type="button"
          class="min-h-10 px-3.5 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium cursor-pointer hover:border-border-strong"
          @click="openInboxModal()"
        >
          Avisos ({{ st?.unread ?? 0 }})
        </button>
        <button
          type="button"
          class="min-h-10 px-3.5 rounded-sm border text-ui font-medium cursor-pointer"
          :class="store.recording
            ? 'border-primary bg-soft text-primary'
            : 'border-border bg-surface-2 text-foreground hover:border-border-strong'"
          @click="toggleVoiceNote()"
        >
          {{ store.recording ? 'Detener nota' : 'Nota de voz' }}
        </button>
        <button
          type="button"
          class="min-h-10 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-sm font-semibold whitespace-nowrap cursor-pointer"
          @click="focusTaskInput"
        >
          Nueva tarea rápida
        </button>
      </div>
    </div>

    <ModelStatus class="mb-3.5 md:mb-5" />
    <!-- ========================================================= -->
    <!-- MÓVIL 1: INICIO (estructura de #m-screen-inicio + datos reales) -->
    <!-- ========================================================= -->
    <div class="md:hidden flex flex-col gap-3.5">
      <!-- Card 1: Estado del PC -->
      <div class="p-3.5 bg-surface text-foreground border border-border rounded-lg">
        <div class="flex items-baseline justify-between gap-3 mb-2.5">
          <div>
            <div class="text-xs text-muted-foreground">Estado del PC · {{ st?.host || 'Windows' }}</div>
            <div class="font-display text-hero font-medium leading-none tabular-nums mt-0.5" :class="tempClass">
              {{ gpu?.latest?.tempC != null ? `${Math.round(gpu.latest.tempC)} °C` : (st?.cpuPct != null ? `${st.cpuPct}%` : '—') }}
            </div>
          </div>
          <span class="tabular-nums text-ui" :class="gpuDelta.cls">
            {{ gpuDelta.short }}
          </span>
        </div>
        <div class="grid grid-cols-3 gap-2 pt-2.5 border-t border-border">
          <div class="flex flex-col gap-0.5">
            <span class="text-xs text-muted-foreground">CPU</span>
            <span class="text-sm font-semibold tabular-nums">{{ st?.cpuPct != null ? `${st.cpuPct}%` : '—' }}</span>
          </div>
          <div class="flex flex-col gap-0.5">
            <span class="text-xs text-muted-foreground">RAM</span>
            <span class="text-sm font-semibold tabular-nums">{{ st ? `${st.ramUsedGb} GB` : '—' }}</span>
          </div>
          <div class="flex flex-col gap-0.5">
            <span class="text-xs text-muted-foreground">Ventilador</span>
            <span class="text-sm font-semibold tabular-nums">{{ gpuFan }}</span>
          </div>
        </div>
      </div>

      <!-- Card 2: Resumen Hoy (Agenda, Gmail, Avisos, Cuota IA, Audífono, Celular) -->
      <div class="p-3.5 bg-surface text-foreground border border-border rounded-lg">
        <div class="flex items-center justify-between gap-3 mb-2.5">
          <strong class="text-sm font-semibold">Hoy</strong>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ todayLabel }}</span>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <button v-if="featureOn('agenda')" type="button" class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5 cursor-pointer" @click="store.tab = 'agenda'">
            <span class="text-2xs text-muted-foreground">Agenda</span>
            <span class="text-sm font-semibold tabular-nums truncate" :class="today.evalNext?.daysLeft <= 2 ? 'text-primary' : ''">
              {{ today.evalNext ? fmtDays(today.evalNext.daysLeft, today.evalNext.dueIso) : '—' }}
            </span>
          </button>
          <button v-if="featureOn('correo')" type="button" class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5 cursor-pointer" @click="goHub('correo')">
            <span class="text-2xs text-muted-foreground">Gmail</span>
            <span class="text-sm font-semibold tabular-nums">{{ today.mail ?? '—' }}</span>
          </button>
          <button type="button" class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5 cursor-pointer" @click="openInboxModal()">
            <span class="text-2xs text-muted-foreground">Avisos</span>
            <span class="text-sm font-semibold tabular-nums" :class="st?.unread ? 'text-primary' : ''">{{ st?.unread ?? 0 }}</span>
          </button>
          <button type="button" class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5 cursor-pointer" @click="store.tab = 'cuota'">
            <span class="text-2xs text-muted-foreground">Cuota IA</span>
            <span class="text-sm font-semibold tabular-nums">{{ today.quota ? `${today.quota.pct}%` : '—' }}</span>
          </button>
          <div class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5">
            <span class="text-2xs text-muted-foreground">Audífono</span>
            <span class="text-sm font-semibold tabular-nums">{{ devs.headset?.level != null ? `${devs.headset.level}%` : '—' }}</span>
          </div>
          <button type="button" class="p-2.5 rounded-sm bg-surface-2 border border-border text-left flex flex-col gap-0.5 cursor-pointer" @click="store.tab = 'control'">
            <span class="text-2xs text-muted-foreground">Celular</span>
            <span class="text-sm font-semibold tabular-nums">{{ devs.phone ? `${devs.phone.level}%` : '—' }}</span>
          </button>
        </div>
      </div>

      <!-- Card 3: Acciones rápidas (1 toque) -->
      <div class="p-3.5 bg-surface text-foreground border border-border rounded-lg">
        <div class="flex items-center justify-between gap-3 mb-2.5">
          <strong class="text-sm font-semibold">Acciones rápidas</strong>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">1 toque</span>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border text-ui font-medium text-left cursor-pointer"
            :class="st?.away
              ? 'border-primary bg-soft text-primary'
              : 'border-border bg-surface-2 text-foreground'"
            @click="powerAction(st?.away ? 'back' : 'away')"
          >
            {{ st?.away ? 'Modo ausente (On)' : 'Ahorro energía' }}
          </button>
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium text-left cursor-pointer"
            @click="powerAction('screenoff')"
          >
            Pantallas off
          </button>
          <MonitorButtons btn="flex items-center gap-2 min-h-11 px-3 rounded-sm border bg-surface-2 text-ui font-medium text-left cursor-pointer disabled:opacity-60" />
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border text-ui font-medium text-left cursor-pointer"
            :class="hw.rgb?.off
              ? 'border-primary bg-soft text-primary'
              : 'border-border bg-surface-2 text-foreground'"
            :disabled="hwBusy"
            @click="hwAction(hw.rgb?.off ? 'rgb_on' : 'rgb_off')"
          >
            {{ hw.rgb?.off ? 'Encender iCUE' : 'Apagar iCUE' }}
          </button>
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium text-left cursor-pointer"
            @click="takeScreenshot()"
          >
            Captura PC
          </button>
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium text-left cursor-pointer"
            @click="openClipboardModal()"
          >
            Portapapeles
          </button>
          <button
            type="button"
            class="flex items-center gap-2 min-h-11 px-3 rounded-sm border border-border bg-surface-2 text-foreground text-ui font-medium text-left cursor-pointer"
            @click="powerAction('lock')"
          >
            Bloquear PC
          </button>
        </div>
      </div>

      <!-- Card 4: Pendientes y recordatorios -->
      <div class="p-3.5 bg-surface text-foreground border border-border rounded-lg">
        <div class="flex items-center justify-between gap-3 mb-2.5">
          <strong class="text-sm font-semibold">Pendientes</strong>
          <button
            type="button"
            class="min-h-7.5 px-2.5 rounded-sm border text-xs font-medium cursor-pointer"
            :class="store.recording ? 'border-primary bg-soft text-primary' : 'border-border bg-surface-2 text-subtle'"
            @click="toggleVoiceNote()"
          >{{ store.recording ? 'Detener nota' : 'Nota de voz' }}</button>
        </div>

        <form class="flex gap-2 mb-2.5" @submit.prevent="addTask">
          <div class="relative flex-1 flex items-center">
            <input
              v-model="newTask"
              type="text"
              class="w-full min-h-9.5 pl-3 pr-8 rounded-sm border border-border bg-background text-foreground text-ui focus:border-primary outline-none"
              placeholder="Nuevo pendiente o recordatorio..."
              aria-label="Nuevo pendiente"
            >
            <button
              v-if="newTask"
              type="button"
              class="absolute right-1.5 w-6 h-6 rounded-xs border-0 bg-transparent text-muted-foreground cursor-pointer"
              @click="newTask = ''"
            >×</button>
          </div>
          <button
            type="submit"
            :disabled="!newTask.trim()"
            class="min-h-9.5 px-3 rounded-sm border border-primary bg-primary text-primary-foreground text-ui font-semibold cursor-pointer disabled:opacity-50"
          >Agregar</button>
        </form>

        <div v-if="taskList.length" class="flex flex-col">
          <div
            v-for="t in taskList"
            :key="t.id"
            class="flex items-center justify-between gap-2.5 py-2.5 border-b border-border first:pt-0 last:border-b-0 last:pb-0"
          >
            <div class="min-w-0">
              <div class="text-sm font-medium">{{ t.text }}</div>
              <div v-if="t.when" class="text-xs tabular-nums" :class="t.sentAt ? 'text-primary' : 'text-muted-foreground'">{{ t.when }}</div>
            </div>
            <button
              type="button"
              class="min-h-8 px-3 rounded-sm border border-border bg-surface-2 text-subtle text-xs font-medium whitespace-nowrap cursor-pointer"
              @click="doneTask(t)"
            >Listo</button>
          </div>
        </div>
        <p v-else class="m-0 text-xs text-muted-foreground">Sin pendientes activos.</p>
      </div>

      <!-- Card 5: Sonido en móvil -->
      <div class="p-3.5 bg-surface text-foreground border border-border rounded-lg">
        <div class="flex items-center justify-between gap-3 mb-2">
          <strong class="text-sm font-semibold">Sonido y multimedia</strong>
          <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ muted ? 'MUTE' : `${vol}%` }}</span>
        </div>
        <div class="flex items-center gap-2.5">
          <button
            type="button"
            class="min-h-9 px-2.5 rounded-sm border text-xs font-medium cursor-pointer"
            :class="muted ? 'border-primary bg-soft text-primary' : 'border-border bg-surface-2 text-foreground'"
            @click="toggleMute"
          >{{ muted ? 'Unmute' : 'Mute' }}</button>
          <input type="range" min="0" max="100" v-model.number="vol" @input="onVolInput" class="fader flex-1" aria-label="Volumen del PC">
          <button type="button" class="min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 text-xs cursor-pointer" @click="mediaKey('prev')">‹‹</button>
          <button type="button" class="min-h-9 px-3 rounded-sm border border-primary bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="mediaKey('playpause')">Play</button>
          <button type="button" class="min-h-9 px-2.5 rounded-sm border border-border bg-surface-2 text-xs cursor-pointer" @click="mediaKey('next')">››</button>
        </div>
      </div>
    </div>

    <!-- ============================================================= -->
    <!-- ESCRITORIO 1: INICIO (estructura de #screen-inicio + datos reales) -->
    <!-- ============================================================= -->
    <div class="hidden md:flex flex-col gap-5">
      <!-- .grid-3: Procesador, Memoria RAM y Disco, Dispositivos & Hoy -->
      <div class="grid grid-cols-2 xl:grid-cols-3 gap-3">
        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h3 class="m-0 text-base font-semibold">Procesador</h3>
            <span class="font-mono tabular-nums text-ui text-ok">
              {{ st ? `${st.uptimeHours} h activo` : 'Conectando…' }}
            </span>
          </div>
          <div class="font-display tabular-nums text-h1 font-semibold tracking-heading leading-heading">
            {{ st?.cpuPct != null ? `${st.cpuPct}%` : '—' }}
          </div>
          <div class="mt-1 text-ui text-muted-foreground truncate">
            {{ st?.cpuModel || st?.host || 'Estación Windows' }}
          </div>
        </div>

        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h3 class="m-0 text-base font-semibold">Memoria RAM y Disco</h3>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">
              {{ st ? `${st.ramTotalGb} GB` : '—' }}
            </span>
          </div>
          <div class="font-display tabular-nums text-h1 font-semibold tracking-heading leading-heading">
            {{ st ? `${st.ramUsedGb} GB` : '—' }}
          </div>
          <div class="mt-1 text-ui text-muted-foreground font-mono tabular-nums truncate">
            {{ st?.ramPct ?? '--' }}% RAM · Disco {{ st?.diskFreeGb ?? '--' }} GB libres ({{ st?.diskPct ?? '--' }}%)
          </div>
        </div>

        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h3 class="m-0 text-base font-semibold">Celular y audífono</h3>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">
              {{ devs.phone?.charging ? 'Cargando' : 'Tailscale' }}
            </span>
          </div>
          <div class="font-display tabular-nums text-h1 font-semibold tracking-heading leading-heading">
            {{ devs.phone ? `${devs.phone.level}%` : (devs.headset?.level != null ? `${devs.headset.level}%` : '—') }}
          </div>
          <div class="mt-1 text-ui text-muted-foreground truncate">
            Audífono: {{ devs.headset?.level != null ? `${devs.headset.level}%` : 'sin lectura' }}
            · Celular: {{ !devs.phone ? 'abre la app' : `hace ${agoMin(devs.phone.at)}` }}
          </div>
        </div>
      </div>

      <!-- Tira de estado Hoy (Agenda, Gmail, Avisos, Cuota IA) -->
      <div class="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <button v-if="featureOn('agenda')"
          type="button"
          class="p-4 bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-lg text-left flex flex-col gap-1 cursor-pointer"
          @click="store.tab = 'agenda'"
        >
          <div class="flex items-center justify-between w-full">
            <span class="text-ui font-medium text-muted-foreground">Agenda</span>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">Próximo</span>
          </div>
          <div class="font-display tabular-nums text-xl font-semibold tracking-title" :class="today.evalNext?.daysLeft <= 2 ? 'text-primary' : ''">
            {{ today.evalNext ? fmtDays(today.evalNext.daysLeft, today.evalNext.dueIso) : '—' }}
          </div>
          <div class="text-xs text-muted-foreground truncate w-full">
            {{ today.evalNext ? today.evalNext.summary : 'Sin compromisos próximos' }}
          </div>
        </button>

        <button v-if="featureOn('correo')"
          type="button"
          class="p-4 bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-lg text-left flex flex-col gap-1 cursor-pointer"
          @click="goHub('correo')"
        >
          <div class="flex items-center justify-between w-full">
            <span class="text-ui font-medium text-muted-foreground">Gmail</span>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">Inbox</span>
          </div>
          <div class="font-display tabular-nums text-xl font-semibold tracking-title">
            {{ today.mail ?? '—' }}
          </div>
          <div class="text-xs text-muted-foreground truncate w-full">
            {{ today.mail == null ? 'Sin datos' : today.mail === 1 ? 'correo sin leer' : 'correos sin leer' }}
          </div>
        </button>

        <button
          type="button"
          class="p-4 bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-lg text-left flex flex-col gap-1 cursor-pointer"
          @click="openInboxModal()"
        >
          <div class="flex items-center justify-between w-full">
            <span class="text-ui font-medium text-muted-foreground">Avisos</span>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">Push</span>
          </div>
          <div class="font-display tabular-nums text-xl font-semibold tracking-title" :class="st?.unread ? 'text-primary' : ''">
            {{ st?.unread ?? 0 }}
          </div>
          <div class="text-xs text-muted-foreground truncate w-full">
            {{ st?.unread ? 'sin leer' : 'Todo leído' }}
          </div>
        </button>

        <button
          type="button"
          class="p-4 bg-surface-2 text-foreground border border-border hover:border-border-strong rounded-lg text-left flex flex-col gap-1 cursor-pointer"
          @click="store.tab = 'cuota'"
        >
          <div class="flex items-center justify-between w-full">
            <span class="text-ui font-medium text-muted-foreground">Cuota IA</span>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">agy</span>
          </div>
          <div class="font-display tabular-nums text-xl font-semibold tracking-title">
            {{ today.quota ? `${today.quota.pct}%` : '—' }}
          </div>
          <div class="text-xs text-muted-foreground truncate w-full">
            {{ today.quota ? `${groupLabel(today.quota.group)} · ${bucketLabel(today.quota.label)}` : 'Consultando…' }}
          </div>
        </button>
      </div>

      <!-- .grid-2: GPU RX 570 + Pendientes de hoy -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <!-- Panel GPU RX 570 -->
        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h3 class="m-0 text-base font-semibold truncate">{{ gpu?.latest?.name || 'Tarjeta de video' }}</h3>
              <div class="mt-0.5 text-ui text-muted-foreground">
                {{ gpuState.label }}{{ gpu?.latest ? ` · ${Math.round(gpu.latest.load)}% de uso` : '' }}
              </div>
            </div>
            <div class="flex gap-1" role="tablist" aria-label="Curva de GPU">
              <button
                v-for="tab in [{ id: 'tempC', label: 'Temp' }, { id: 'load', label: 'Uso' }]"
                :key="tab.id"
                type="button"
                class="min-h-7 px-3 rounded-sm border text-xs whitespace-nowrap cursor-pointer"
                :class="chartMode === tab.id
                  ? 'bg-soft-cool border-cool text-foreground'
                  : 'bg-transparent border-border text-muted-foreground'"
                @click="chartMode = tab.id"
              >{{ tab.label }}</button>
            </div>
          </div>

          <div class="flex items-baseline justify-between gap-3 flex-wrap">
            <div class="flex items-baseline gap-2.5">
              <span class="font-display tabular-nums text-h1 font-semibold tracking-heading leading-heading" :class="tempClass">
                {{ chartMode === 'load' ? (gpu?.latest?.load != null ? `${Math.round(gpu.latest.load)}%` : '—') : (gpu?.latest?.tempC != null ? `${Math.round(gpu.latest.tempC)} °C` : '—') }}
              </span>
              <span class="tabular-nums text-ui" :class="gpuDelta.cls">
                {{ gpuDelta.long }}
              </span>
            </div>
            <div class="font-mono tabular-nums text-xs text-muted-foreground">
              Fan {{ gpuFan }} · {{ gpu?.latest?.powerW != null ? `${Math.round(gpu.latest.powerW)}W` : '—' }} · {{ gpu?.latest?.coreMhz != null ? `${Math.round(gpu.latest.coreMhz)} MHz` : '—' }} · VRAM {{ vramTxt }}
            </div>
          </div>

          <!-- El gráfico ocupa todo el ancho y el alto libre de la tarjeta (antes quedaba chico y centrado). -->
          <div class="relative pt-1 flex-1 min-h-27.5">
            <svg class="absolute inset-0 w-full h-full block" viewBox="0 0 320 100" preserveAspectRatio="none" role="img" aria-label="Historial de GPU últimos 5 minutos">
              <line x1="0" :y1="chartSvg.baseY" x2="320" :y2="chartSvg.baseY" stroke="var(--border-strong)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />
              <polyline v-if="chartSvg.points" fill="none" stroke="var(--cool)" stroke-width="2" :points="chartSvg.points" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
            </svg>
            <!-- Punto final en HTML: dentro del SVG estirado se vería como un óvalo. -->
            <span
              v-if="chartSvg.hasPoints"
              class="absolute size-2 rounded-full -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              :style="{ left: `${(chartSvg.dotX / 320) * 100}%`, top: `${(chartSvg.dotY / 100) * 100}%`, background: 'var(--col-2)' }"
            />
          </div>

          <!-- Procesos GPU -->
          <div v-if="gpu?.latest?.top?.length" class="flex flex-col pt-1 border-t border-border">
            <div v-for="p in gpu.latest.top.slice(0, 3)" :key="p.name" class="flex justify-between gap-2 py-1 text-xs">
              <span class="truncate text-muted-foreground">{{ p.name }}</span>
              <span class="font-mono tabular-nums text-cool">{{ p.pct }}%</span>
            </div>
          </div>

          <!-- Controles hardware GPU + iCUE + Alerta °C -->
          <div class="flex items-center justify-between flex-wrap gap-2 pt-2.5 border-t border-border mt-auto">
            <div class="flex items-center flex-wrap gap-1.5">
              <button
                type="button"
                class="min-h-8 px-3 rounded-sm border text-xs font-medium cursor-pointer"
                :class="hw.gpu?.isDefault ? 'border-primary bg-soft text-primary' : 'border-border bg-background text-foreground'"
                :disabled="hwBusy"
                @click="hwAction('gpu_default')"
              >GPU Default</button>
              <button
                type="button"
                class="min-h-8 px-3 rounded-sm border text-xs font-medium cursor-pointer"
                :class="hw.gpu && !hw.gpu.isDefault ? 'border-primary bg-soft text-primary' : 'border-border bg-background text-foreground'"
                :disabled="hwBusy"
                @click="hwAction('gpu_apply', 'gpu_settings.xml')"
              >Perfil XML</button>
              <button
                type="button"
                class="min-h-8 px-3 rounded-sm border text-xs font-medium cursor-pointer"
                :class="hw.rgb?.off ? 'border-primary bg-soft text-primary' : 'border-border bg-background text-foreground'"
                :disabled="hwBusy"
                @click="hwAction(hw.rgb?.off ? 'rgb_on' : 'rgb_off')"
              >{{ hw.rgb?.off ? 'Encender iCUE' : 'Apagar iCUE' }}</button>
            </div>
            <label class="text-xs flex items-center gap-1.5 text-muted-foreground">
              Avisar &gt;
              <input
                v-model.number="gpuAlertC"
                type="number"
                min="0"
                max="110"
                placeholder="°C"
                class="w-14 min-h-7.5 px-1.5 rounded-sm border border-border bg-background text-foreground font-mono tabular-nums text-center text-xs"
              >
              <button
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border border-border bg-background text-foreground text-xs cursor-pointer"
                @click="saveGpuAlert"
              >Guardar</button>
            </label>
          </div>
        </div>

        <!-- Panel Pendientes de hoy + Para ti ahora -->
        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg min-w-0 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-3">
            <h3 class="m-0 text-base font-semibold">Pendientes de hoy</h3>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ shortDateLabel }}</span>
          </div>

          <form class="flex gap-2" @submit.prevent="addTask">
            <div class="relative flex-1 flex items-center">
              <input
                ref="taskInputEl"
                v-model="newTask"
                type="text"
                class="w-full min-h-10 pl-3 pr-9 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
                placeholder="Comprar tinta · recuérdame a las 6 llamar a mamá"
                aria-label="Nuevo pendiente"
              >
              <button
                v-if="newTask"
                type="button"
                class="absolute right-1.5 w-7 h-7 rounded-sm border-0 bg-transparent text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Limpiar texto"
                @click="newTask = ''; taskInputEl?.focus()"
              >×</button>
            </div>
            <button
              type="submit"
              :disabled="!newTask.trim()"
              class="min-h-10 px-4 rounded-sm border border-border bg-surface text-foreground text-sm font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              Agregar
            </button>
          </form>

          <div v-if="taskList.length" class="flex flex-col">
            <div
              v-for="t in taskList"
              :key="t.id"
              class="flex items-center justify-between gap-3 py-2.5 border-b border-border last:border-b-0 text-sm"
            >
              <button
                type="button"
                class="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 text-foreground cursor-pointer group"
                @click="doneTask(t)"
              >
                <span class="w-4 h-4 rounded-xs border border-primary group-hover:bg-soft shrink-0"></span>
                <span class="truncate">{{ t.text }}</span>
              </button>
              <span v-if="t.when" class="font-mono tabular-nums text-ui shrink-0" :class="t.sentAt ? 'text-primary' : 'text-cool'">
                {{ t.when }}
              </span>
            </div>
          </div>
          <p v-else class="m-0 text-ui text-muted-foreground">
            Sin pendientes. También puedes decirle al chat "recuérdame mañana a las 9 …".
          </p>

          <!-- Corvy aprendió (Para ti ahora) -->
          <div v-if="learn.forNow.length || learn.ideas.length" class="pt-3 border-t border-border flex flex-col gap-2 mt-auto">
            <div class="flex items-baseline justify-between">
              <span class="text-ui font-semibold">Para ti ahora</span>
              <span class="text-2xs text-muted-foreground">Aprendido de lo que haces</span>
            </div>
            <div v-if="learn.forNow.length" class="flex flex-wrap gap-1.5">
              <button
                v-for="s in learn.forNow"
                :key="s.label"
                type="button"
                class="min-h-8 px-3 rounded-sm border border-border bg-background text-foreground text-xs font-medium cursor-pointer hover:border-primary"
                @click="runSuggestion(s)"
              >{{ s.label }}</button>
            </div>
            <div v-for="i in learn.ideas" :key="i.id" class="p-3 rounded-md bg-background border border-border flex flex-col gap-2">
              <p class="m-0 text-ui">{{ i.text }}</p>
              <div class="flex gap-2 justify-end">
                <button type="button" class="min-h-8 px-3 rounded-sm border border-border bg-surface-2 text-xs cursor-pointer" @click="answerIdea(i, false)">No, gracias</button>
                <button type="button" class="min-h-8 px-3 rounded-sm border border-primary bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="answerIdea(i, true)">
                  {{ i.type === 'routine' ? `Sí, a las ${i.time}` : 'Sí, crear botón' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Fila inferior escritorio: Un toque + Sonido y Energía -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <!-- Un toque -->
        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h3 class="m-0 text-base font-semibold">Un toque</h3>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">
              {{ st?.queued > 0 ? `${st.queued} en cola` : (st?.activeDesc || 'Cola libre') }}
            </span>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="takeScreenshot()">Captura</button>
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="openClipboardModal()">Portapapeles</button>
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="powerAction('lock')">Bloquear</button>
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="powerAction('screenoff')">Pantalla off</button>
            <MonitorButtons btn="min-h-10.5 px-3 rounded-sm border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer disabled:opacity-60" />
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="store.tab = 'consola'">Terminal</button>
            <button type="button" class="min-h-10.5 px-3 rounded-sm border border-border bg-background hover:border-border-strong text-ui font-medium text-left cursor-pointer" @click="openFolder('proyectos')">Proyectos</button>
          </div>
        </div>

        <!-- Sonido y Energía -->
        <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg flex flex-col justify-between gap-3">
          <div class="flex items-center justify-between gap-3">
            <h3 class="m-0 text-base font-semibold">Sonido y Energía</h3>
            <span class="inline-flex items-center px-2 py-0.5 rounded-full bg-soft-cool text-cool text-2xs font-semibold tabular-nums whitespace-nowrap">{{ muted ? 'MUTE' : `${vol}%` }}</span>
          </div>

          <div class="flex items-center gap-2.5">
            <button
              type="button"
              class="min-h-9 px-3 rounded-sm border text-xs font-medium cursor-pointer"
              :class="muted ? 'border-primary bg-soft text-primary' : 'border-border bg-background text-foreground'"
              @click="toggleMute"
            >{{ muted ? 'Silenciado' : 'Volumen' }}</button>
            <input type="range" min="0" max="100" v-model.number="vol" @input="onVolInput" class="fader flex-1" aria-label="Volumen del PC">
            <div class="flex gap-1">
              <button type="button" class="min-h-8.5 px-2.5 rounded-sm border border-border bg-background text-xs cursor-pointer" @click="mediaKey('prev')">‹‹</button>
              <button type="button" class="min-h-8.5 px-3 rounded-sm border border-primary bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="mediaKey('playpause')">Play</button>
              <button type="button" class="min-h-8.5 px-2.5 rounded-sm border border-border bg-background text-xs cursor-pointer" @click="mediaKey('next')">››</button>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-border">
            <div v-if="powerPlans.length" class="flex gap-1 flex-wrap">
              <button
                v-for="p in powerPlans"
                :key="p.guid"
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border text-xs cursor-pointer"
                :class="p.active ? 'border-primary bg-soft text-foreground font-semibold' : 'border-border bg-background text-muted-foreground'"
                @click="powerAction('plan', p.guid)"
              >{{ p.name }}</button>
            </div>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border text-xs cursor-pointer"
                :class="st?.away ? 'border-primary bg-primary text-primary-foreground font-semibold' : 'border-border bg-background text-foreground'"
                @click="powerAction(st?.away ? 'back' : 'away')"
              >{{ st?.away ? 'Ausente: Activo' : 'Modo ausente' }}</button>
              <button
                type="button"
                class="min-h-7.5 px-2.5 rounded-sm border text-xs cursor-pointer"
                :class="st?.autoEcoMinutes ? 'border-cool bg-soft-cool text-foreground' : 'border-border bg-background text-muted-foreground'"
                @click="powerAction('autoeco', st?.autoEcoMinutes ? 0 : 60)"
              >{{ st?.autoEcoMinutes ? `AutoEco ${st.autoEcoMinutes}m` : 'AutoEco Off' }}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import ModelStatus from './ModelStatus.vue';
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { api, loadStatus, openClipboardModal, openInboxModal, store, takeScreenshot, toast, toggleVoiceNote, LOCALE, featureOn } from '@/store';
import { bucketLabel, groupLabel } from '@/lib/quota';
import MonitorButtons from '@/components/MonitorButtons.vue';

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
  loadAudio(); loadGpu(); loadHardware(); loadToday(); loadLearn(); loadTasks(); loadDevices();
  gpuTimer = setInterval(() => {
    if (document.hidden || store.tab !== 'inicio') return;
    loadGpu();
    if (Date.now() - nowTick.value >= 60000) { nowTick.value = Date.now(); loadLearn(); loadTasks(); loadDevices(); }
  }, 3000);
  todayTimer = setInterval(() => { if (!document.hidden && store.tab === 'inicio') loadToday(); }, 10 * 60 * 1000);
});
onUnmounted(() => { clearInterval(gpuTimer); clearInterval(todayTimer); });
</script>
