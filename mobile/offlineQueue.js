import AsyncStorage from '@react-native-async-storage/async-storage';
import { File } from 'expo-file-system';

const QUEUE_KEY = 'corvy_offline_queue_v1';

export async function getOfflineQueue() {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function saveOfflineQueue(list) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(list));
}

export async function enqueueOfflineItem(item) {
  const list = await getOfflineQueue();
  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    ...item,
  };
  list.push(entry);
  await saveOfflineQueue(list);
  return entry;
}

export async function removeOfflineItem(id) {
  const list = await getOfflineQueue();
  const next = list.filter((x) => x.id !== id);
  await saveOfflineQueue(next);
  return next;
}

async function uploadLocalFile(baseUrl, authHeaders, uri, name) {
  const file = new File(uri);
  const bytes = await file.bytes();
  const res = await fetch(`${baseUrl}/api/upload?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok || !data?.path) {
    throw new Error(data?.message || `Error subiendo ${name}`);
  }
  return data.path;
}

export async function syncOfflineQueue(baseUrl, authHeaders) {
  const list = await getOfflineQueue();
  if (!list.length) return { synced: 0, remaining: 0 };

  const remaining = [];
  let synced = 0;

  for (const item of list) {
    try {
      const chatId = `offline-${item.id}`;
      if (item.type === 'meeting') {
        const remotePath = await uploadLocalFile(baseUrl, authHeaders, item.uri, `reunion-${item.id}.m4a`);
        await fetch(`${baseUrl}/api/chat/send`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId,
            value: `Transcribe esta reunión grabada offline (${item.durationSec || 0}s), haz un resumen claro y redacta la lista de tareas con responsables si se mencionan.`,
            attachments: [remotePath],
          }),
        });
        synced++;
      } else if (item.type === 'voice_cmd') {
        const remotePath = await uploadLocalFile(baseUrl, authHeaders, item.uri, `voz-${item.id}.m4a`);
        await fetch(`${baseUrl}/api/chat/send`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId,
            value: 'Transcribe este mensaje de voz y responde o ejecuta lo que pido.',
            attachments: [remotePath],
          }),
        });
        synced++;
      } else if (item.type === 'scan') {
        const pages = Array.isArray(item.pages) ? item.pages : [];
        const attachments = [];
        for (let i = 0; i < pages.length; i++) {
          const p = await uploadLocalFile(baseUrl, authHeaders, pages[i], `escaneo-${item.id}-${i + 1}.jpg`);
          attachments.push(p);
        }
        await fetch(`${baseUrl}/api/chat/send`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId,
            value: 'Revisa estos documentos escaneados offline, extrae el texto o resumen clave y dime qué hacer con ellos.',
            attachments,
          }),
        });
        synced++;
      } else if (item.type === 'photo') {
        const remotePath = await uploadLocalFile(baseUrl, authHeaders, item.uri, `foto-${item.id}.jpg`);
        await fetch(`${baseUrl}/api/chat/send`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chatId,
            value: item.prompt || 'Describe qué ves en esta foto. Si no reconoces con certeza qué es, búscalo en internet antes de responder.',
            attachments: [remotePath],
          }),
        });
        synced++;
      } else if (item.type === 'note') {
        const value = item.kind === 'bitacora'
          ? `bitácora: ${item.text}`
          : `[${item.kind === 'tarea' ? 'Tarea pendiente' : item.kind === 'idea' ? 'Idea rápida' : 'Nota'} offline]: ${item.text}`;
        await fetch(`${baseUrl}/api/chat/send`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId, value }),
        });
        synced++;
      }
    } catch {
      remaining.push(item);
    }
  }

  await saveOfflineQueue(remaining);
  return { synced, remaining: remaining.length };
}
