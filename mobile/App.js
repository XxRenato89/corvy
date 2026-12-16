import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { useShareIntent } from 'expo-share-intent';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import DocumentScanner from 'react-native-document-scanner-plugin';
import dgram from 'react-native-udp';
import { WebView } from 'react-native-webview';
import OfflineHub from './OfflineHub';
import { syncOfflineQueue } from './offlineQueue';
import VoiceSettings, { pauseVoice, useVoiceService } from './VoiceSettings';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
});

const STORAGE_KEY = 'corvy_os_connection_v1';
// PC con Corvy que conoce este teléfono [{ id, name, serverUrl, token, fallbackUrl }]: el selector del panel salta
// entre ellos. Vive en el teléfono (no en cada PC) para poder volver al PC personal desde el del trabajo, que no
// tiene acceso al personal.
const PCS_KEY = 'corvy_os_pcs_v1';
const newPcId = () => Math.random().toString(36).slice(2, 10);
/** Agrega o actualiza un PC por su dirección. */
function upsertPc(list, pc) {
  const url = normalizeBaseUrl(pc.serverUrl);
  const found = list.find((x) => normalizeBaseUrl(x.serverUrl) === url);
  if (found) return list.map((x) => (x === found ? { ...x, ...pc, serverUrl: url, name: pc.name || x.name } : x));
  return [...list, { id: newPcId(), fallbackUrl: '', ...pc, serverUrl: url, name: pc.name || url.replace(/^https?:\/\//, '') }];
}
// Vienen de mobile/.env (no se versiona; Corvy escribe el token al arrancar). En builds de EAS en la nube: eas env:create.
const DEFAULT_URL = process.env.EXPO_PUBLIC_CORVY_URL || 'http://127.0.0.1:4322';
const DEFAULT_TOKEN = process.env.EXPO_PUBLIC_CORVY_TOKEN || '';

function normalizeBaseUrl(raw) {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_URL;
  return /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
}

const WOL_KEY = 'corvy_wol_v1';
const HOME_KEY = 'corvy_home_v1';
const GEOFENCE_TASK = 'corvy-casa';
const CHAT_PUSH_TASK = 'corvy-chat-push';

// POST al PC desde segundo plano (sin la app abierta): Tailscale primero y el túnel de respaldo después.
async function corvyPost(pathname, body) {
  let conn = {};
  try { conn = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) || '{}'); } catch {}
  const tok = String(conn.token || DEFAULT_TOKEN).trim();
  for (const base of routesOf(conn)) {
    try {
      const r = await fetch(`${base}${pathname}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-corvy-token': tok }, body: JSON.stringify(body) });
      if (r.ok) return true;
    } catch {}
  }
  return false;
}

// Corre en segundo plano aunque la app esté cerrada: le dice al PC si saliste o llegaste a casa.
try {
  TaskManager.defineTask(GEOFENCE_TASK, async ({ data, error }) => {
    if (error || !data) return;
    const state = data.eventType === Location.GeofencingEventType.Exit ? 'away'
      : data.eventType === Location.GeofencingEventType.Enter ? 'home' : null;
    if (state) await corvyPost('/api/presence', { state });
  });
} catch {}

// ---- Corvy terminó un mensaje: notificación con sus opciones como botones y "Responder" con texto ----
const answered = new Set(); // la misma respuesta puede llegar por la tarea y por el listener: se envía una vez

// La categoría fija los botones; se reutiliza mientras las opciones sean las mismas.
function categoryFor(options) {
  let h = 0;
  for (const ch of options.join('|')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `corvychat${h.toString(36)}`;
}

function chatPushData(payload) { return pushData(payload, 'chat_done'); }

function pushData(payload, action) {
  // Con la app cerrada llega como data.dataString (JSON, documentado en SDK 58).
  // shortcut: las demás formas no están documentadas para FCM directo en Android; se prueban las conocidas.
  let fromString = null;
  try { fromString = JSON.parse(payload?.data?.dataString || 'null'); } catch {}
  const candidates = [fromString, payload?.data, payload?.notification?.request?.content?.data, payload?.notification?.data, payload];
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    if (c.action === action) return c;
    if (typeof c.body === 'string' && c.body.includes(action)) { try { const p = JSON.parse(c.body); if (p.action === action) return p; } catch {} }
  }
  return null;
}

async function showChatNotification(d) {
  let options = [];
  try { options = Array.isArray(d.options) ? d.options : JSON.parse(d.options || '[]'); } catch {}
  options = options.filter((o) => typeof o === 'string' && o).slice(0, 2);
  const category = categoryFor(options);
  await Notifications.setNotificationCategoryAsync(category, [
    ...options.map((o, i) => ({ identifier: `opt${i}`, buttonTitle: o, options: { opensAppToForeground: false } })),
    { identifier: 'reply', buttonTitle: 'Responder', textInput: { submitButtonTitle: 'Enviar', placeholder: 'Escribe tu respuesta' }, options: { opensAppToForeground: false } },
  ]);
  await Notifications.scheduleNotificationAsync({
    identifier: `corvy_${String(d.chatId || 'chat').replace(/[^\w]/g, '')}`, // una notificación por chat: la nueva reemplaza a la anterior
    content: { title: d.title || 'Corvy', body: d.body || '', data: { action: 'chat_done', chatId: d.chatId, options }, categoryIdentifier: category, sound: true },
    trigger: Platform.OS === 'android' ? { channelId: 'corvy-alerts' } : null,
  });
}

// Devuelve true si la respuesta era un botón de Corvy (ya atendido); false si fue un toque normal.
async function answerFromNotification(response) {
  const { actionIdentifier, userText, notification } = response || {};
  const d = notification?.request?.content?.data || {};
  if (d.action !== 'chat_done' || !actionIdentifier || actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) return false;
  const key = `${notification.request.identifier}|${notification.date}|${actionIdentifier}`;
  if (answered.has(key)) return true;
  answered.add(key);
  const options = Array.isArray(d.options) ? d.options : [];
  const value = actionIdentifier === 'reply' ? String(userText || '').trim() : options[Number(actionIdentifier.replace('opt', ''))];
  if (!value) return true;
  const ok = await corvyPost('/api/chat/send', { value, chatId: d.chatId });
  await Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => {});
  if (!ok) {
    await Notifications.scheduleNotificationAsync({
      content: { title: 'No pude enviar tu respuesta', body: `"${value.slice(0, 80)}" no llegó al PC. Ábrela en corvyOS.` },
      trigger: Platform.OS === 'android' ? { channelId: 'corvy-alerts' } : null,
    }).catch(() => {});
  }
  return true;
}

// Guarda las rutas al PC que informa Corvy (túnel y Wi-Fi de casa) sin tocar la principal ni el token.
async function saveEndpoints(ep) {
  let conn = {};
  try { conn = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) || '{}'); } catch {}
  const next = { ...conn };
  if (/^https:\/\//.test(String(ep.tunnelUrl || ''))) next.fallbackUrl = ep.tunnelUrl;
  if (/^http:\/\//.test(String(ep.lanUrl || ''))) next.lanUrl = ep.lanUrl;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

// Rutas al PC en orden: Tailscale (o la que configuraste), el Wi-Fi de la casa y el túnel de Cloudflare.
function routesOf({ serverUrl, lanUrl, fallbackUrl }) {
  const seen = new Set();
  return [serverUrl || DEFAULT_URL, lanUrl, fallbackUrl].filter(Boolean).map(normalizeBaseUrl)
    .filter((u) => !seen.has(u) && seen.add(u));
}
function routeLabel(url) {
  if (/^http:\/\/100\./.test(url)) return 'Tailscale';
  if (/^http:\/\/(192\.168|10\.|172\.)/.test(url)) return 'Wi-Fi de casa';
  if (/^https:\/\//.test(url)) return 'túnel';
  return 'el PC';
}

// Corre con la app cerrada o en segundo plano: arma la notificación al llegar el aviso y envía lo que toques.
TaskManager.defineTask(CHAT_PUSH_TASK, async ({ data, error }) => {
  if (error || !data) return;
  try {
    if ('actionIdentifier' in data) { await answerFromNotification(data); return; }
    const ep = pushData(data, 'endpoints');
    if (ep) { await saveEndpoints(ep); return; }
    const d = chatPushData(data);
    if (d) await showChatNotification(d);
  } catch {}
});
Notifications.registerTaskAsync(CHAT_PUSH_TASK).catch(() => {});

// Wake-on-LAN: 6 bytes 0xFF + la MAC repetida 16 veces, por UDP al puerto 9. Solo funciona con el celular en la red de la casa.
function magicPacket(mac) {
  const bytes = String(mac).split(/[:-]/).map((h) => parseInt(h, 16));
  if (bytes.length !== 6 || bytes.some((b) => !(b >= 0 && b <= 255))) throw new Error('MAC inválida');
  const out = new Uint8Array(102);
  out.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) out.set(bytes, 6 + i * 6);
  return out;
}

function sendWol({ mac, broadcast }) {
  return new Promise((resolve, reject) => {
    const pkt = magicPacket(mac);
    const targets = [...new Set([broadcast, '255.255.255.255'].filter(Boolean))];
    const sock = dgram.createSocket({ type: 'udp4' });
    sock.once('error', (e) => { try { sock.close(); } catch {} reject(e); });
    sock.bind(0, () => {
      sock.setBroadcast(true);
      let pending = targets.length;
      for (const addr of targets) {
        sock.send(pkt, 0, pkt.length, 9, addr, (err) => {
          if (--pending > 0) return;
          try { sock.close(); } catch {}
          if (err) reject(err); else resolve();
        });
      }
    });
  });
}

export default function App() {
  const webRef = useRef(null);
  const [serverUrl, setServerUrl] = useState(DEFAULT_URL);
  const [token, setToken] = useState(DEFAULT_TOKEN);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_URL);
  const [draftToken, setDraftToken] = useState(DEFAULT_TOKEN);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connError, setConnError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Último túnel HTTPS que informó el panel: respaldo si Tailscale no responde.
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [lanUrl, setLanUrl] = useState('');
  // Ruta en uso (índice en routes) y si ya se probó cuál responde antes de cargar el panel.
  const [routeIdx, setRouteIdx] = useState(0);
  const [probed, setProbed] = useState(false);
  const [probeNonce, setProbeNonce] = useState(0);
  const [routeNote, setRouteNote] = useState('');
  const [shareChoice, setShareChoice] = useState(null); // { text, files } para elegir qué hacer al compartir hacia Corvy
  const [pcs, setPcs] = useState([]);
  const savePcs = (list) => { setPcs(list); AsyncStorage.setItem(PCS_KEY, JSON.stringify(list)).catch(() => {}); return list; };
  /** Conecta la app a otro PC (vinculación por QR o selector del panel). */
  function connectTo({ serverUrl: url, token: tok, fallbackUrl: fb = '' }) {
    setServerUrl(url); setDraftUrl(url);
    setToken(tok); setDraftToken(tok);
    setFallbackUrl(fb);
    setLanUrl('');
    setConnError('');
    setProbed(false); setProbeNonce((n) => n + 1);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ serverUrl: url, token: tok, fallbackUrl: fb })).catch(() => {});
  }

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(STORAGE_KEY), AsyncStorage.getItem(PCS_KEY)])
      .then(([raw, rawPcs]) => {
        const parsed = raw ? JSON.parse(raw) : {};
        if (parsed.serverUrl) { setServerUrl(parsed.serverUrl); setDraftUrl(parsed.serverUrl); }
        if (parsed.token) { setToken(parsed.token); setDraftToken(parsed.token); }
        if (parsed.fallbackUrl) setFallbackUrl(parsed.fallbackUrl);
        if (parsed.lanUrl) setLanUrl(parsed.lanUrl);
        let list = [];
        try { list = JSON.parse(rawPcs || '[]'); } catch {}
        // Antes del selector la app conocía un solo PC: ese queda como el primero de la lista.
        if (!list.length && parsed.serverUrl && parsed.token) {
          list = upsertPc([], { name: 'Mi PC', serverUrl: parsed.serverUrl, token: parsed.token, fallbackUrl: parsed.fallbackUrl || '' });
          AsyncStorage.setItem(PCS_KEY, JSON.stringify(list)).catch(() => {});
        }
        setPcs(list);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  // Vinculación con un PC: el panel muestra un QR con corvyos://pair?url=...&token=...[&fallback=...].
  // Así la misma app publicada sirve para cualquier PC, sin compilarla con el token de nadie.
  useEffect(() => {
    if (!ready) return undefined; // después de leer la conexión guardada, para que no la pise
    const applyPair = (link) => {
      if (!link || !/^corvyos:\/\/pair\?/i.test(link)) return;
      const q = Object.fromEntries(link.split('?')[1].split('&').map((kv) => kv.split('=').map((s) => decodeURIComponent(s.replace(/\+/g, ' ')))));
      const url = normalizeBaseUrl(q.url || '');
      const tok = String(q.token || '').trim();
      if (!/^https?:\/\//.test(url) || !tok) return;
      // Vincular otro PC lo suma a la lista (antes reemplazaba al anterior).
      setPcs((list) => {
        const next = upsertPc(list, { name: q.name || '', serverUrl: url, token: tok, fallbackUrl: q.fallback || '' });
        AsyncStorage.setItem(PCS_KEY, JSON.stringify(next)).catch(() => {});
        return next;
      });
      connectTo({ serverUrl: url, token: tok, fallbackUrl: q.fallback || '' });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    };
    Linking.getInitialURL().then(applyPair).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => applyPair(url));
    return () => sub.remove();
  }, [ready]);

  // El panel avisa con {type:'overlay'} si tiene abierto el visor de imágenes: atrás lo cierra en vez de salir.
  const overlayOpenRef = useRef(false);
  // Chat que pidió abrir una notificación; se entrega al panel cuando termina de cargar.
  const pendingChatRef = useRef('');

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsOpen) { setSettingsOpen(false); return true; }
      if (overlayOpenRef.current && webRef.current) {
        overlayOpenRef.current = false;
        webRef.current.injectJavaScript('window.corvyBack && window.corvyBack(); true;');
        return true;
      }
      if (canGoBack && webRef.current) { webRef.current.goBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack, settingsOpen]);

  const routes = routesOf({ serverUrl, lanUrl, fallbackUrl });
  const activeBase = routes[Math.min(routeIdx, routes.length - 1)] || normalizeBaseUrl(serverUrl);
  useVoiceService(ready, routes, token);

  // Antes de cargar el panel, prueba cada ruta (2,5 s) y usa la primera que contesta: sin Tailscale no espera
  // el largo tiempo de espera del WebView. Cualquier respuesta HTTP, incluso 401, significa que el PC está ahí.
  useEffect(() => {
    if (!ready) return undefined;
    let cancelled = false;
    (async () => {
      let pick = 0;
      for (let i = 0; i < routes.length; i++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        try { await fetch(`${routes[i]}/api/tunnel`, { signal: ctrl.signal }); pick = i; clearTimeout(timer); break; } catch { clearTimeout(timer); }
        pick = i + 1;
      }
      if (cancelled) return;
      if (pick >= routes.length) { setConnError('El PC no respondió por ninguna ruta'); setLoading(false); pick = 0; }
      setRouteIdx(pick);
      setReloadNonce((n) => n + 1);
      setProbed(true);
    })();
    return () => { cancelled = true; };
  }, [ready, probeNonce]); // eslint-disable-line react-hooks/exhaustive-deps -- solo al abrir o reintentar; una ruta nueva no reinicia el panel
  const targetUri = `${activeBase}/?token=${encodeURIComponent(token.trim())}&r=${reloadNonce}`;
  const registeredPushKeyRef = useRef('');

  async function syncPushToken(base, tok) {
    if (Platform.OS === 'web') return;
    const key = `${base}|${tok}`;
    if (registeredPushKeyRef.current === key) return;
    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('corvy-alerts', {
          name: 'Avisos corvyOS',
          importance: 4, // AndroidImportance.HIGH
          vibrationPattern: [0, 200, 100, 200],
        });
        // Categorías interactivas de Android: responder o resolver directo desde la notificación sin abrir la app.
        await Notifications.setNotificationCategoryAsync('corvy_wa_pending', [
          { identifier: 'wa_resolve', buttonTitle: 'Resuelto', options: { opensAppToForeground: false } },
          { identifier: 'wa_pause', buttonTitle: 'Pausar 15m', options: { opensAppToForeground: false } },
          { identifier: 'wa_force_reply', buttonTitle: 'Que responda Corvy', options: { opensAppToForeground: false } },
        ]).catch(() => {});
        await Notifications.setNotificationCategoryAsync('corvy_practica', [
          {
            identifier: 'practica_log',
            buttonTitle: 'Anotar bitácora',
            textInput: { submitButtonTitle: 'Guardar', placeholder: '¿Qué hiciste hoy?' },
            options: { opensAppToForeground: false },
          },
        ]).catch(() => {});
        await Notifications.setNotificationCategoryAsync('corvy_reminder', [
          { identifier: 'task_done', buttonTitle: 'Listo', options: { opensAppToForeground: false } },
          { identifier: 'task_snooze', buttonTitle: '+1 hora', options: { opensAppToForeground: false } },
        ]).catch(() => {});
      }
      const cur = await Notifications.getPermissionsAsync();
      const perm = cur.status === 'granted' ? cur : await Notifications.requestPermissionsAsync();
      if (perm.status !== 'granted') return;
      const dev = await Notifications.getDevicePushTokenAsync().catch(() => null);
      if (!dev?.data) return;
      const res = await fetch(`${base}/api/push/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-corvy-token': tok.trim() },
        body: JSON.stringify({ token: String(dev.data), platform: Platform.OS, name: `APK ${Platform.OS}` }),
      });
      if (res.ok) registeredPushKeyRef.current = key;
    } catch {}
  }

  useEffect(() => {
    if (!ready) return;
    syncPushToken(activeBase, token);
  }, [ready, activeBase, token]);

  useEffect(() => {
    const openFromResponse = (response) => {
      const raw = response?.notification?.request?.content?.data || {};
      let data = raw;
      try { if (raw.dataString) data = { ...raw, ...JSON.parse(raw.dataString) }; } catch {}
      const action = response?.actionIdentifier;
      if (action && action !== Notifications.DEFAULT_ACTION_IDENTIFIER) return false;
      if (data.chatId) pendingChatRef.current = { fn: 'corvyOpenChat', arg: String(data.chatId) };
      else if (data.tab) pendingChatRef.current = { fn: 'corvyOpenTab', arg: String(data.tab) };
      else return false;
      flushOpenChat();
      return true;
    };
    // App abierta desde cero tocando una notificación.
    Notifications.getLastNotificationResponseAsync()
      .then((r) => { if (r && openFromResponse(r)) Notifications.clearLastNotificationResponseAsync().catch(() => {}); })
      .catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(async (response) => {
      Haptics.selectionAsync().catch(() => {});
      const act = response?.actionIdentifier;
      const raw = response?.notification?.request?.content?.data || {};
      let d = raw;
      try { if (raw.dataString) d = { ...raw, ...JSON.parse(raw.dataString) }; } catch {}
      if (act === 'wa_resolve' && d.chat) {
        await corvyPost('/api/wa-auto', { action: 'resolve_chat', chat: d.chat });
        return;
      }
      if (act === 'wa_pause' && d.chat) {
        await corvyPost('/api/wa-auto', { action: 'pause_chat', chat: d.chat, minutes: 15 });
        return;
      }
      if (act === 'wa_force_reply' && d.chat) {
        await corvyPost('/api/wa-auto', { action: 'force_reply', chat: d.chat });
        return;
      }
      if (act === 'practica_log' && response?.userText) {
        await corvyPost('/api/chat/send', { chatId: 'c-avisos', value: `bitácora: ${String(response.userText).trim()}` });
        return;
      }
      if (await answerFromNotification(response)) return;
      if (!openFromResponse(response)) webRef.current?.reload();
    });
    const subReceived = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data || {};
      if (data.action === 'ring') {
        let count = 0;
        const interval = setInterval(() => {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          if (++count > 10) clearInterval(interval);
        }, 500);
      } else if (data.action === 'open_url' && data.url) {
        Linking.openURL(data.url).catch(() => {});
      } else if (data.action === 'endpoints') {
        saveEndpoints(data).then((c) => { if (c.fallbackUrl) setFallbackUrl(c.fallbackUrl); }).catch(() => {});
      }
    });
    return () => {
      sub.remove();
      subReceived.remove();
    };
  }, []);

  const authHeaders = (extra = {}) => ({ 'x-corvy-token': token.trim(), ...extra });

  async function uploadFile(path, name, mime) {
    const uri = /^(file|content):\/\//.test(path) ? path : `file://${path}`;
    const blob = await (await fetch(uri)).blob();
    const res = await fetch(`${activeBase}/api/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: authHeaders({ 'Content-Type': mime || 'application/octet-stream' }), body: blob,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(d.message || `HTTP ${res.status}`);
    return d;
  }

  async function apiPost(pathname, body) {
    const res = await fetch(`${activeBase}${pathname}`, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.ok === false) throw new Error(d.message || `HTTP ${res.status}`);
    return d;
  }

  // Resultado de una acción nativa hacia el panel (window.corvyNative en web/src/App.vue).
  function toWeb(msg) {
    webRef.current?.injectJavaScript(`window.corvyNative && window.corvyNative(${JSON.stringify(msg)}); true;`);
  }

  // ---- Batería del celular -> PC (al abrir, al volver a la app y cuando cambia) ----
  async function reportBattery() {
    try {
      const [level, st] = await Promise.all([Battery.getBatteryLevelAsync(), Battery.getBatteryStateAsync()]);
      if (level < 0) return;
      const charging = st === Battery.BatteryState.CHARGING || st === Battery.BatteryState.FULL;
      await apiPost('/api/phone', { level: Math.round(level * 100), charging });
    } catch {}
  }
  useEffect(() => {
    if (!ready) return undefined;
    reportBattery();
    const a = Battery.addBatteryLevelListener(() => reportBattery());
    const b = Battery.addBatteryStateListener(() => reportBattery());
    const c = AppState.addEventListener('change', (s) => { if (s === 'active') reportBattery(); });
    return () => { a.remove(); b.remove(); c.remove(); };
  }, [ready, activeBase, token]);

  // ---- Escáner de documentos (ML Kit): páginas -> PC -> PDF + OCR ----
  async function doScan() {
    try {
      const { scannedImages, status } = await DocumentScanner.scanDocument({ croppedImageQuality: 85 });
      if (status === 'cancel' || !scannedImages?.length) return;
      const paths = [];
      for (let i = 0; i < scannedImages.length; i++) {
        setShareMsg(`Subiendo página ${i + 1} de ${scannedImages.length}…`);
        paths.push((await uploadFile(scannedImages[i], `escaneo-${Date.now()}-${i + 1}.jpg`, 'image/jpeg')).path);
      }
      setShareMsg('Armando el PDF y leyendo el texto…');
      const r = await apiPost('/api/scan', { paths });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      toWeb({ type: 'scan_done', pdf: r.pdf, name: r.name, pages: r.pages });
    } catch (e) {
      toWeb({ message: `No pude escanear: ${e.message}` });
    } finally {
      setShareMsg('');
    }
  }

  // ---- Nota de voz: graba aquí, transcribe Whisper en el PC ----
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recOpen, setRecOpen] = useState(false);
  const recModeRef = useRef('note');
  async function startNote(mode = 'note') {
    try {
      const p = await requestRecordingPermissionsAsync();
      if (!p.granted) return toWeb({ type: 'dictate_error', message: 'Sin permiso de micrófono' });
      recModeRef.current = mode;
      pauseVoice(true);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      if (mode !== 'dictate') setRecOpen(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (e) { pauseVoice(false); toWeb({ type: 'dictate_error', message: `No pude grabar: ${e.message}` }); }
  }
  async function stopNote(send) {
    const mode = recModeRef.current;
    recModeRef.current = 'note';
    setRecOpen(false);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      pauseVoice(false);
      if (!send || !recorder.uri) return;
      setShareMsg(mode === 'dictate' ? 'Transcribiendo…' : 'Transcribiendo en el PC…');
      const blob = await (await fetch(recorder.uri)).blob();
      const q = mode === 'dictate' ? '?mode=dictate&name=dictado.m4a' : '?name=nota.m4a';
      const res = await fetch(`${activeBase}/api/voice-note${q}`, { method: 'POST', headers: authHeaders(), body: blob });
      const d = await res.json().catch(() => ({}));
      toWeb({ type: 'note_done', mode: d.mode || mode, text: d.text || '', message: d.message || d.text || `HTTP ${res.status}` });
    } catch (e) {
      toWeb({ type: 'dictate_error', message: `No pude enviar la nota: ${e.message}` });
    } finally {
      pauseVoice(false);
      setShareMsg('');
    }
  }

  // ---- Archivo del PC -> menú Compartir / Guardar de Android ----
  function mimeForName(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    return ({
      pdf: 'application/pdf',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ppt: 'application/vnd.ms-powerpoint',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      doc: 'application/msword',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xls: 'application/vnd.ms-excel',
      csv: 'text/csv',
      txt: 'text/plain',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      mp4: 'video/mp4',
      mp3: 'audio/mpeg',
      ogg: 'audio/ogg',
      zip: 'application/zip'
    })[ext] || 'application/octet-stream';
  }

  async function shareFile({ url, name }) {
    try {
      const safeName = String(name || 'archivo').replace(/[\\/:*?"<>|]+/g, '_');
      setShareMsg(`Copiando ${safeName} al teléfono…`);
      const dest = new File(Paths.cache, safeName);
      if (dest.exists) dest.delete();
      const f = await File.downloadFileAsync(url, dest, { headers: authHeaders() });
      setShareMsg('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await Sharing.shareAsync(f.uri, {
        mimeType: mimeForName(safeName),
        dialogTitle: safeName
      });
    } catch (e) {
      setShareMsg('');
      toWeb({ message: `No pude copiar o compartir: ${e.message}` });
    }
  }

  // ---- Wake-on-LAN: se guarda la MAC mientras hay conexión, para usarla cuando el PC está apagado ----
  const [wol, setWol] = useState(null);
  const [wolMsg, setWolMsg] = useState('');
  useEffect(() => { AsyncStorage.getItem(WOL_KEY).then((v) => v && setWol(JSON.parse(v))).catch(() => {}); }, []);
  async function refreshWol() {
    try {
      const res = await fetch(`${activeBase}/api/wol`, { headers: authHeaders() });
      const d = await res.json();
      if (d.ok && d.mac) { const v = { mac: d.mac, broadcast: d.broadcast }; setWol(v); AsyncStorage.setItem(WOL_KEY, JSON.stringify(v)).catch(() => {}); }
    } catch {}
  }
  async function wakePc() {
    try {
      await sendWol(wol);
      setWolMsg('Señal enviada. Si el PC lo permite, enciende en 30 a 60 s; luego toca Reintentar.');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) { setWolMsg(`No pude enviarla: ${e.message}. Debes estar en el Wi-Fi de la casa.`); }
  }

  // ---- Llegar / salir de casa (geocerca de 150 m) ----
  const [home, setHome] = useState(null);
  const [homeMsg, setHomeMsg] = useState('');
  useEffect(() => { AsyncStorage.getItem(HOME_KEY).then((v) => v && setHome(JSON.parse(v))).catch(() => {}); }, []);
  async function setHomeHere() {
    try {
      setHomeMsg('Pidiendo permisos…');
      if ((await Location.requestForegroundPermissionsAsync()).status !== 'granted') return setHomeMsg('Sin permiso de ubicación.');
      if ((await Location.requestBackgroundPermissionsAsync()).status !== 'granted') return setHomeMsg('Elige "Permitir todo el tiempo" para que funcione con la app cerrada.');
      setHomeMsg('Leyendo tu ubicación…');
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const h = { latitude: coords.latitude, longitude: coords.longitude };
      await Location.startGeofencingAsync(GEOFENCE_TASK, [{ identifier: 'casa', ...h, radius: 150, notifyOnEnter: true, notifyOnExit: true }]);
      await AsyncStorage.setItem(HOME_KEY, JSON.stringify(h));
      setHome(h);
      setHomeMsg('Listo: al salir, el PC entra en modo ausente y se bloquea; al volver, se reactiva.');
    } catch (e) { setHomeMsg(`No pude activarlo: ${e.message}`); }
  }
  async function clearHome() {
    try { if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) await Location.stopGeofencingAsync(GEOFENCE_TASK); } catch {}
    await AsyncStorage.removeItem(HOME_KEY).catch(() => {});
    setHome(null);
    setHomeMsg('Modo casa desactivado.');
  }

  // Compartir a Corvy desde otra app: los archivos se suben al PC y el panel abre un chat nuevo con ellos.
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent();
  const [shareMsg, setShareMsg] = useState('');
  const pendingShareRef = useRef(null);
  const webLoadedRef = useRef(false);

  function flushShare() {
    const payload = pendingShareRef.current;
    if (!payload || !webLoadedRef.current || !webRef.current) return;
    pendingShareRef.current = null;
    // Reintenta hasta que la app Vue haya definido window.corvyShare.
    webRef.current.injectJavaScript(`(function t(n){ if (window.corvyShare) window.corvyShare(${JSON.stringify(payload)}); else if (n < 40) setTimeout(function(){ t(n + 1); }, 250); })(0); true;`);
  }

  function flushOpenChat() {
    const req = pendingChatRef.current;
    if (!req || !webLoadedRef.current || !webRef.current) return;
    pendingChatRef.current = '';
    const fn = req.fn === 'corvyOpenTab' ? 'corvyOpenTab' : 'corvyOpenChat';
    // Reintenta hasta 20 s a que la app Vue defina la función (con red lenta tarda en cargar).
    webRef.current.injectJavaScript(`(function t(n){ if (window.${fn}) window.${fn}(${JSON.stringify(req.arg)}); else if (n < 80) setTimeout(function(){ t(n + 1); }, 250); })(0); true;`);
  }

  useEffect(() => {
    if (!ready || !hasShareIntent) return;
    const intent = shareIntent;
    resetShareIntent();
    (async () => {
      const list = intent.files || [];
      const files = [];
      try {
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          setShareMsg(`Subiendo ${i + 1} de ${list.length} al PC…`);
          const d = await uploadFile(f.path, f.fileName || `archivo-${Date.now()}`, f.mimeType);
          files.push({ path: d.path, name: d.name });
        }
        setShareMsg('');
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setShareChoice({ text: intent.text || intent.webUrl || '', files });
      } catch (e) {
        setShareMsg(`No pude subirlo: ${e.message}`);
        setTimeout(() => setShareMsg(''), 4000);
      }
    })();
  }, [ready, hasShareIntent]);

  function persist(extra = {}) {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ serverUrl, token, fallbackUrl, lanUrl, ...extra })).catch(() => {});
  }

  async function saveSettings() {
    const cleanUrl = normalizeBaseUrl(draftUrl);
    const cleanTok = String(draftToken || '').trim() || DEFAULT_TOKEN;
    setServerUrl(cleanUrl);
    setToken(cleanTok);
    setConnError('');
    setLoading(true);
    setSettingsOpen(false);
    setProbed(false); setProbeNonce((n) => n + 1);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ serverUrl: cleanUrl, token: cleanTok, fallbackUrl, lanUrl })).catch(() => {});
  }

  function retryConnect() {
    Haptics.selectionAsync().catch(() => {});
    setConnError('');
    setLoading(true);
    setProbed(false); setProbeNonce((n) => n + 1);
  }

  if (!ready) {
    return (
      <View style={[styles.container, styles.center]}>
        <ExpoStatusBar style="light" />
        <ActivityIndicator size="large" color="#818cf8" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ExpoStatusBar style="light" backgroundColor="#0f172a" />

      {connError ? (
        <OfflineHub
          routes={routes}
          routeLabel={routeLabel}
          wol={wol}
          wolMsg={wolMsg}
          onWakePc={wakePc}
          onRetry={retryConnect}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : !probed ? (
        <View style={styles.center}><ActivityIndicator size="large" color="#818cf8" /></View>
      ) : (
        <WebView
          ref={webRef}
          source={{ uri: targetUri }}
          style={{ flex: 1, backgroundColor: '#0f172a' }}
          cacheEnabled
          cacheMode="LOAD_DEFAULT"
          allowFileAccess
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          pullToRefreshEnabled
          setSupportMultipleWindows={false}
          overScrollMode="never"
          onNavigationStateChange={(nav) => setCanGoBack(nav.canGoBack)}
          onLoadStart={() => { webLoadedRef.current = false; overlayOpenRef.current = false; setConnError(''); setLoading(true); }}
          onLoadEnd={() => {
            webLoadedRef.current = true; setLoading(false); syncPushToken(activeBase, token); flushShare(); flushOpenChat(); refreshWol();
            syncOfflineQueue(activeBase, authHeaders()).catch(() => {});
            // Si no entró por Tailscale, avisa un momento por dónde va.
            if (routeIdx > 0) { setRouteNote(`Conectado por ${routeLabel(activeBase)}`); setTimeout(() => setRouteNote(''), 3500); }
          }}
          onError={(e) => {
            // La ruta se cayó a mitad: pasa a la siguiente (Wi-Fi de casa, túnel) antes de mostrar el error.
            if (routeIdx + 1 < routes.length) {
              setRouteIdx((i) => i + 1);
              setReloadNonce((n) => n + 1);
              return;
            }
            setLoading(false);
            setConnError(e.nativeEvent?.description || 'Sin respuesta del host Tailscale');
          }}
          onMessage={(ev) => {
            const data = ev.nativeEvent.data;
            if (data === 'open_settings') { setSettingsOpen(true); return; }
            try {
              const msg = JSON.parse(data);
              if (msg.type === 'overlay') { overlayOpenRef.current = !!msg.open; return; }
              if (msg.type === 'scan') { doScan(); return; }
              if (msg.type === 'record_note') { startNote('note'); return; }
              if (msg.type === 'dictate_start') { startNote('dictate'); return; }
              if (msg.type === 'dictate_stop') { stopNote(true); return; }
              if (msg.type === 'share_file' && msg.url) { shareFile(msg); return; }
              if (msg.type === 'ring') {
                let count = 0;
                const interval = setInterval(() => {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
                  if (++count > 8) clearInterval(interval);
                }, 500);
                return;
              }
              if (msg.type === 'open_url' && msg.url) {
                Linking.openURL(msg.url).catch(() => {});
                return;
              }
              // Selector de PC del panel (web/src/components/PcSwitcher.vue). Al panel solo vuelven nombres, no tokens.
              const sendPcs = (list) => toWeb({ type: 'pcs', pcs: list.map((x) => ({ id: x.id, name: x.name, active: normalizeBaseUrl(x.serverUrl) === normalizeBaseUrl(serverUrl) })) });
              if (msg.type === 'sync_pcs') {
                let list = pcs.map((x) => (normalizeBaseUrl(x.serverUrl) === normalizeBaseUrl(serverUrl) && msg.selfName ? { ...x, name: msg.selfName } : x));
                for (const x of Array.isArray(msg.pcs) ? msg.pcs : []) {
                  if (/^https?:\/\//.test(String(x.url || '')) && x.token) list = upsertPc(list, { name: x.name, serverUrl: x.url, token: String(x.token) });
                }
                sendPcs(savePcs(list));
                return;
              }
              if (msg.type === 'switch_pc') {
                const pc = pcs.find((x) => x.id === msg.id);
                if (pc) connectTo(pc);
                return;
              }
              if (msg.type === 'remove_pc') {
                sendPcs(savePcs(pcs.filter((x) => x.id !== msg.id || normalizeBaseUrl(x.serverUrl) === normalizeBaseUrl(serverUrl))));
                return;
              }
              if (msg.type === 'endpoints' && ((msg.tunnelUrl && msg.tunnelUrl !== fallbackUrl) || (msg.lanUrl && msg.lanUrl !== lanUrl))) {
                const fb = msg.tunnelUrl || fallbackUrl;
                const lan = msg.lanUrl || lanUrl;
                setFallbackUrl(fb);
                setLanUrl(lan);
                persist({ fallbackUrl: fb, lanUrl: lan });
              }
            } catch {}
          }}
          onShouldStartLoadWithRequest={(req) => {
            const base = activeBase;
            if (req.url.startsWith(base) || req.url === 'about:blank') return true;
            Linking.openURL(req.url).catch(() => {});
            return false;
          }}
        />
      )}

      {!!shareMsg && (
        <View pointerEvents="none" style={styles.loadingPill}>
          <ActivityIndicator size="small" color="#818cf8" />
          <Text style={styles.loadingTxt}>{shareMsg}</Text>
        </View>
      )}

      {loading && !connError && !shareMsg && (
        <View pointerEvents="none" style={styles.loadingPill}>
          <ActivityIndicator size="small" color="#818cf8" />
          <Text style={styles.loadingTxt}>{probed ? `Conectando por ${routeLabel(activeBase)}…` : 'Buscando el PC…'}</Text>
        </View>
      )}

      {!!routeNote && !loading && (
        <View pointerEvents="none" style={styles.loadingPill}>
          <Text style={styles.loadingTxt}>{routeNote}</Text>
        </View>
      )}

      <Modal visible={recOpen} transparent animationType="fade" onRequestClose={() => stopNote(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { alignItems: 'center' }]}>
            <View style={styles.recDot} />
            <Text style={styles.modalTitle}>Grabando nota de voz</Text>
            <Text style={[styles.hint, { textAlign: 'center', marginBottom: 16 }]}>Ej.: &ldquo;recuérdame mañana a las 9 pagar la luz&rdquo; o &ldquo;comprar tinta para la impresora&rdquo;.</Text>
            <View style={styles.btnRow}>
              <Pressable style={styles.btnSec} onPress={() => stopNote(false)}>
                <Text style={styles.btnSecTxt}>Cancelar</Text>
              </Pressable>
              <Pressable style={styles.btnPrimary} onPress={() => stopNote(true)}>
                <Text style={styles.btnPrimaryTxt}>Listo, enviar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(shareChoice)} transparent animationType="fade" onRequestClose={() => setShareChoice(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.eyebrow}>COMPARTIDO A CORVY</Text>
            <Text style={styles.modalTitle}>¿Qué hago con esto?</Text>
            {!!shareChoice?.text && (
              <Text style={styles.hint} numberOfLines={2}>{shareChoice.text}</Text>
            )}
            <View style={{ gap: 8, marginTop: 12 }}>
              {[
                { label: 'Identificar / explicar (con búsqueda web)', prefix: 'Describe qué ves o de qué trata esto. Si no reconoces con certeza qué es, búscalo en internet antes de responder.' },
                { label: 'Transcribir o resumir', prefix: 'Transcribe o resume los puntos clave de esto.' },
                { label: 'Guardar y abrir en el chat', prefix: '' },
                { label: 'Vigilar cambios en este enlace', prefix: 'Deja vigilando cambios en esta página con Watch Corvy:' },
              ].map((opt) => (
                <Pressable
                  key={opt.label}
                  style={styles.btnSec}
                  onPress={() => {
                    const sc = shareChoice;
                    setShareChoice(null);
                    const combined = [opt.prefix, sc?.text].filter(Boolean).join('\n');
                    pendingShareRef.current = { text: combined, files: sc?.files || [] };
                    flushShare();
                  }}
                >
                  <Text style={styles.btnSecTxt}>{opt.label}</Text>
                </Pressable>
              ))}
              <Pressable style={[styles.btnSec, { opacity: 0.7 }]} onPress={() => setShareChoice(null)}>
                <Text style={styles.btnSecTxt}>Cancelar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={settingsOpen} transparent animationType="slide" onRequestClose={() => setSettingsOpen(false)}>
        <View style={styles.modalBackdrop}>
          <ScrollView style={[styles.modalCard, styles.settingsCard]} contentContainerStyle={styles.settingsBody} keyboardShouldPersistTaps="handled">
            <Text style={styles.eyebrow}>TAILSCALE &amp; PUENTE REMOTO</Text>
            <Text style={styles.modalTitle}>Conexión corvyOS</Text>
            <Text style={styles.label}>URL del PC (Tailscale IP o Túnel)</Text>
            <TextInput
              value={draftUrl}
              onChangeText={setDraftUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="http://100.x.y.z:4322"
              placeholderTextColor="rgba(244,239,230,0.4)"
              style={styles.input}
            />
            <Text style={styles.label}>Token de seguridad</Text>
            <TextInput
              value={draftToken}
              onChangeText={setDraftToken}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder="panelToken"
              placeholderTextColor="rgba(244,239,230,0.4)"
              style={styles.input}
            />
            <Text style={styles.label}>Modo casa (llegar y salir)</Text>
            <Text style={styles.hint}>{home ? 'Activo: al salir de casa el PC se bloquea y entra en modo ausente.' : 'Guarda dónde estás ahora como tu casa.'}</Text>
            <View style={styles.btnRow}>
              <Pressable style={styles.btnSec} onPress={setHomeHere}>
                <Text style={styles.btnSecTxt}>{home ? 'Mover casa aquí' : 'Estoy en casa'}</Text>
              </Pressable>
              {home && (
                <Pressable style={styles.btnSec} onPress={clearHome}>
                  <Text style={styles.btnSecTxt}>Desactivar</Text>
                </Pressable>
              )}
            </View>
            {!!homeMsg && <Text style={styles.hint}>{homeMsg}</Text>}
            <VoiceSettings base={activeBase} headers={authHeaders()} />
            <View style={[styles.btnRow, { marginTop: 18 }]}>
              <Pressable style={styles.btnSec} onPress={() => setSettingsOpen(false)}>
                <Text style={styles.btnSecTxt}>Cancelar</Text>
              </Pressable>
              <Pressable style={styles.btnPrimary} onPress={saveSettings}>
                <Text style={styles.btnPrimaryTxt}>Guardar y Conectar</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 48,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  offlineBox: { padding: 28 },
  logo: { width: 84, height: 84, borderRadius: 42, borderWidth: 2, borderColor: '#818cf8', marginBottom: 16 },
  title: { color: '#f1f5f9', fontSize: 22, fontWeight: '800', marginBottom: 8 },
  sub: { color: 'rgba(241,243,245,0.72)', fontSize: 13, textAlign: 'center', lineHeight: 20, marginBottom: 10 },
  errMono: { color: '#818cf8', fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', marginBottom: 20, textAlign: 'center' },
  btnRow: { flexDirection: 'row', gap: 10, justifyContent: 'center', width: '100%' },
  btnPrimary: { flex: 1, backgroundColor: '#818cf8', paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  btnPrimaryTxt: { color: '#0f172a', fontWeight: '800', fontSize: 14 },
  btnSec: { flex: 1, backgroundColor: '#1e293b', paddingVertical: 13, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  btnSecTxt: { color: '#f1f5f9', fontWeight: '700', fontSize: 14 },
  wideBtn: { flex: 0, alignSelf: 'stretch', marginTop: 10 },
  hint: { color: 'rgba(241,243,245,0.6)', fontSize: 12, lineHeight: 17, marginBottom: 8 },
  recDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#f87171', marginBottom: 12 },
  loadingPill: {
    position: 'absolute', bottom: 24, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#1e293b', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)',
  },
  loadingTxt: { color: '#f1f5f9', fontSize: 12, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end', padding: 16 },
  modalCard: { backgroundColor: '#1e293b', borderRadius: 14, padding: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  settingsCard: { maxHeight: '88%', flexGrow: 0, padding: 0 },
  settingsBody: { padding: 20 },
  eyebrow: { color: '#818cf8', fontSize: 12, fontWeight: '700', letterSpacing: 1.2, marginBottom: 4 },
  modalTitle: { color: '#f1f5f9', fontSize: 20, fontWeight: '800', marginBottom: 14 },
  label: { color: 'rgba(241,245,249,0.72)', fontSize: 12, fontWeight: '600', marginTop: 10, marginBottom: 6 },
  input: {
    backgroundColor: 'rgba(0,0,0,0.38)', color: '#f1f5f9', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', fontSize: 14,
  },
});
