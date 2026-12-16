import { reactive } from 'vue';

// Fechas y dictado en el español del navegador (es-MX, es-ES…); si el navegador está en otro idioma, español genérico.
// Funciones que el usuario apagó en "Sobre ti" (todas prendidas hasta que llega el estado).
export const featureOn = (id) => store.status?.features?.[id] !== false;
export const LOCALE = /^es/i.test(navigator.language || '') ? navigator.language : 'es';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)} K` : String(n || 0));
export const fmtMs = (ms) => (!ms ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof Blob) {
    // Audio del dictado y otros archivos: van tal cual (JSON.stringify de un Blob es "{}" y llegaban 2 bytes).
    opts.headers['Content-Type'] = body.type || 'application/octet-stream';
    opts.body = body;
  } else if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }));
  if (r.status === 401 && url !== '/api/auth/login') store.authRequired = true;
  if (!r.ok || d.ok === false) throw new Error(d.message || d.error || `HTTP ${r.status}`);
  return d;
}

export const store = reactive({
  // ?tab=chat (o cuota, hub, control…) abre esa sección: enlaces directos y la vista de prueba del celular.
  tab: new URLSearchParams(location.search).get('tab') || 'inicio',
  nativePcs: null, // en la app: PC que conoce el teléfono [{ id, name, active }] (ver PcSwitcher.vue)
  status: null,
  latencyMs: 0,
  connText: 'Conectando…',
  models: null,
  dlToken: '',
  projectsDir: '',
  toastMsg: '',
  toastVisible: false,
  modal: null, // { kind: 'inbox' | 'screenshot' | 'clipboard' | 'mobile', data?: any }
  cmdkOpen: false,
  authRequired: false,
  authError: '',

  pushActive: false,
  pushSupported: typeof window !== 'undefined' && 'Notification' in window,
  chatPrefill: '',
  dictatingToChat: false, // texto, o { text, newThread, send } para abrir el chat con contexto
  hubSub: '', // 'correo' | 'archivos' | 'cloud': abre el Hub en esa pestaña
  recording: false, // nota de voz grabándose en el navegador
  tasksVersion: 0, // sube cuando cambian los pendientes fuera de la tarjeta (nota de voz, APK)
  voice: null, // voz local del PC: estado, voces y configuración (evento SSE 'voice')
  activity: null, // foto en vivo: { items, running, queued, maxParallel }
  activityOffline: false,
  chatOpenId: '' // abre este hilo en el chat (desde la barra de actividad)
});

let toastTid = null;
export function toast(msg) {
  store.toastMsg = msg;
  store.toastVisible = true;
  clearTimeout(toastTid);
  toastTid = setTimeout(() => { store.toastVisible = false; }, 2800);
}

let swReg = null;
export function syncPushState() {
  store.pushActive = typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem('corvy_push') !== 'off';
}

export async function enableBrowserPush() {
  if (!('Notification' in window)) return toast('Tu navegador no soporta notificaciones');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') {
    syncPushState();
    return toast('Permiso denegado en el navegador');
  }
  localStorage.setItem('corvy_push', 'on');
  syncPushState();
  toast('Alertas push activadas');
}

export function showOsNotification(title, body, tag = 'corvy') {
  syncPushState();
  if (!store.pushActive) return;
  const opts = { body: String(body || '').slice(0, 220), icon: '/assets/corvy.jpg', tag };
  if (swReg?.showNotification) swReg.showNotification(title, opts).catch(() => {});
  else try { new Notification(title, opts); } catch {}
}

let seenAppVersion = '';
let reloading = false;
function checkAppVersion(v) {
  if (!v || reloading) return;
  if (!seenAppVersion) { seenAppVersion = v; return; }
  if (seenAppVersion !== v) {
    reloading = true;
    toast('Nueva versión de corvyOS, actualizando…');
    setTimeout(() => location.reload(), 650);
  }
}

export async function loadStatus() {
  const t0 = performance.now();
  try {
    const d = await api('/api/status');
    checkAppVersion(d.appVersion);
    store.latencyMs = Math.round(performance.now() - t0);
    store.status = d;
    if (d.dlToken) store.dlToken = d.dlToken;
    store.connText = `${d.away ? 'Ausente' : 'En línea'} · ${store.latencyMs} ms${d.queued ? ` · ${d.queued} en cola` : ''}`;
    if (store.models && store.models.current !== d.model) store.models.current = d.model;
  } catch (e) {
    store.connText = `Sin conexión (${e.message})`;
  }
}

export async function loadModels(refresh = false) {
  if (refresh) toast('Consultando agy models…');
  try {
    store.models = await api(`/api/models${refresh ? '?refresh=1' : ''}`);
    if (refresh) toast('Lista de modelos actualizada');
  } catch (e) { toast(e.message); }
}

const FAMILY_ORDER = [
  'Orchestrator', 'Gemini 4 Neon', 'Gemini 4 Hydrogen',
  'Gemini 4 Argon', 'Gemini 3.8 Flash',
  'Claude Opus 5.5', 'Claude Sonnet 5.5', 'GPT-OSS 120B'
];
const EFFORT_ORDER = { neon: 0, argon: 1, low: 0, medium: 1, high: 2, xhigh: 3 };
const familyRank = (name) => {
  const i = FAMILY_ORDER.findIndex((f) => name.toLowerCase().startsWith(f.toLowerCase()));
  return i >= 0 ? i : FAMILY_ORDER.length;
};

export function groupFamilies(list = []) {
  const fams = new Map();
  for (const m of list) {
    if (!fams.has(m.family)) fams.set(m.family, []);
    fams.get(m.family).push(m);
  }
  return [...fams.entries()]
    .map(([fam, ms]) => [fam, [...ms].sort((a, b) => (EFFORT_ORDER[a.effort?.toLowerCase()] ?? 9) - (EFFORT_ORDER[b.effort?.toLowerCase()] ?? 9))])
    .sort((a, b) => {
      const avail = Number(b[1].some(m => m.available)) - Number(a[1].some(m => m.available));
      return avail || (familyRank(a[0]) - familyRank(b[0]));
    });
}

export async function takeScreenshot() {
  toast('Capturando pantalla...');
  const r = await api('/api/action', 'POST', { type: 'screenshot' });
  store.modal = { kind: 'screenshot', data: r };
}

// ---- Puente con la APK (react-native-webview) ----
export const inApp = typeof window !== 'undefined' && !!window.ReactNativeWebView;
export const nativeSend = (msg) => window.ReactNativeWebView?.postMessage(JSON.stringify(msg));

// Nota de voz: en la APK graba la app nativa; en el PC (localhost) se usa MediaRecorder.
// Por Tailscale en un navegador del celular no se puede: getUserMedia exige HTTPS.
let recorder = null;
export async function toggleVoiceNote() {
  if (inApp) return nativeSend({ type: 'record_note' });
  if (recorder) { recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return toast('Aquí no se puede grabar: usa la app o el PC');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Sin permiso de micrófono'); }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    store.recording = false;
    toast('Transcribiendo…');
    try {
      const r = await fetch('/api/voice-note?name=nota.webm', { method: 'POST', body: new Blob(chunks, { type: 'audio/webm' }), credentials: 'same-origin' });
      const d = await r.json();
      toast(d.message || 'Listo');
    } catch (e) { toast(`No pude enviar la nota: ${e.message}`); }
    store.tasksVersion++;
  };
  recorder.start();
  store.recording = true;
  toast('Grabando… toca de nuevo para terminar');
}

// navigator.clipboard solo existe en HTTPS o localhost; por Tailscale (http) en el teléfono se usa execCommand.
export async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

export async function openClipboardModal() {
  const r = await api('/api/clipboard');
  store.modal = { kind: 'clipboard', data: { text: r.text || '' } };
}

export async function openMobileModal() {
  const t = await api('/api/tunnel').catch(() => ({}));
  store.modal = { kind: 'mobile', data: t };
}

export async function openInboxModal() {
  const d = await api('/api/notifications');
  store.modal = { kind: 'inbox', data: d };
  if (d.unread && store.status) {
    await api('/api/notifications', 'POST', { action: 'read' });
    store.status.unread = 0;
  }
}

export function initRealtime() {
  syncPushState();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').then((r) => { swReg = r; }).catch(() => {});
  }
  if (window.ReactNativeWebView) {
    api('/api/tunnel').then((t) => {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'endpoints', tunnelUrl: t.tunnelUrl, tailscaleUrl: t.tailscaleUrl, lanUrl: t.lanUrl }));
    }).catch(() => {});
  }
  const connect = () => {
    if (!('EventSource' in window)) return;
    const es = new EventSource('/api/events');
    es.addEventListener('version', (ev) => {
      try { checkAppVersion(JSON.parse(ev.data).v); } catch {}
    });
    es.addEventListener('activity', (ev) => {
      try { store.activity = JSON.parse(ev.data); store.activityOffline = false; } catch {}
    });
    es.addEventListener('voice', (ev) => { try { store.voice = JSON.parse(ev.data); } catch {} });
    es.addEventListener('notify', (ev) => {
      try {
        const item = JSON.parse(ev.data);
        if (store.status) store.status.unread = (store.status.unread || 0) + 1;
        toast(`Aviso: ${item.title}`);
        showOsNotification(item.title, item.body, item.id);
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'notify', title: item.title, body: item.body }));
        }
      } catch {}
    });
    es.onerror = () => {
      store.activityOffline = !!store.activity?.items?.length;
      es.close();
      setTimeout(connect, 3000);
    };
  };
  connect();
}
