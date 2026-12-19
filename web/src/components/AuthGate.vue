<template>
  <!-- VISTA 8: ACCESO (literalmente #screen-acceso y #m-screen-acceso de v1.html) -->
  <main class="h-dvh w-full flex overflow-y-auto p-4 sm:p-6 bg-background text-foreground">
    <div class="m-auto w-full min-w-0 max-w-105 flex flex-col gap-5">
      <div class="flex items-center justify-between gap-3">
        <h2 class="m-0 font-display text-h3 md:text-[30px] font-semibold tracking-heading leading-heading">
          Acceso a corvyOS
        </h2>
      </div>
      <div class="p-5 bg-surface-2 text-foreground border border-border rounded-lg">
        <p class="mt-0 mb-3.5 text-ui text-muted-foreground">
          Ingresa tu clave de acceso para controlar el PC de forma remota.
        </p>
        <form class="flex flex-wrap gap-2" @submit.prevent="submit">
          <div class="relative min-w-0 basis-44 flex-1 flex items-center">
            <input
              v-model="token"
              type="password"
              required
              autofocus
              placeholder="Clave de panel"
              aria-label="Clave de acceso"
              class="w-full min-h-10 px-3 rounded-sm border border-border bg-background text-foreground text-sm focus:border-primary outline-none"
            >
          </div>
          <button
            type="submit"
            :disabled="loading || !token.trim()"
            class="min-h-10 px-4 rounded-sm border border-primary bg-primary text-primary-foreground text-sm font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {{ loading ? 'Verificando…' : 'Ingresar' }}
          </button>
        </form>
        <p v-if="errorMsg" class="mt-2.5 mb-0 text-ui text-bad">{{ errorMsg }}</p>
      </div>
    </div>
  </main>
</template>

<script setup>
import { computed, ref } from 'vue';
import { api, store } from '@/store';

const emit = defineEmits(['authenticated']);
const token = ref('');
const loading = ref(false);
const localError = ref('');
const errorMsg = computed(() => localError.value || store.authError);

async function submit() {
  if (!token.value.trim() || loading.value) return;
  loading.value = true;
  localError.value = '';
  store.authError = '';
  try {
    await api('/api/auth/login', 'POST', { token: token.value.trim() });
    store.authRequired = false;
    token.value = '';
    emit('authenticated');
  } catch (e) {
    localError.value = e.message || 'Token inválido';
  } finally {
    loading.value = false;
  }
}
</script>
