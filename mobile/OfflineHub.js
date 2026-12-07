import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import DocumentScanner from 'react-native-document-scanner-plugin';
import { enqueueOfflineItem, getOfflineQueue, removeOfflineItem } from './offlineQueue';

function fmtDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function OfflineHub({
  routes,
  routeLabel,
  wol,
  wolMsg,
  onWakePc,
  onRetry,
  onOpenSettings,
}) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recordingType, setRecordingType] = useState(null); // 'meeting' | 'voice_cmd' | null
  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef(null);

  const [noteText, setNoteText] = useState('');
  const [noteKind, setNoteKind] = useState('tarea'); // 'tarea' | 'nota' | 'idea'
  const [queue, setQueue] = useState([]);
  const [statusMsg, setStatusMsg] = useState('');

  async function refreshQueue() {
    setQueue(await getOfflineQueue());
  }

  useEffect(() => {
    let active = true;
    getOfflineQueue().then((items) => {
      if (active) setQueue(items);
    });
    return () => {
      active = false;
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  async function startRec(type) {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setStatusMsg('Falta permiso de micrófono para grabar.');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecordingType(type);
      setElapsed(0);
      setStatusMsg('');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setElapsed((t) => t + 1), 1000);
    } catch (e) {
      setStatusMsg(`No pude iniciar grabación: ${e.message}`);
    }
  }

  async function stopRec() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const kind = recordingType;
    const dur = elapsed;
    setRecordingType(null);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) {
        setStatusMsg('No se generó audio.');
        return;
      }
      await enqueueOfflineItem({ type: kind, uri, durationSec: dur });
      await refreshQueue();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setStatusMsg(
        kind === 'meeting'
          ? `Reunión guardada (${fmtDuration(dur)}). Se transcribirá y sacará tareas al prender el PC.`
          : 'Nota de voz guardada. Se enviará al prender el PC.'
      );
    } catch (e) {
      setStatusMsg(`Error guardando audio: ${e.message}`);
    }
  }

  async function saveNote() {
    const clean = noteText.trim();
    if (!clean) return;
    await enqueueOfflineItem({ type: 'note', kind: noteKind, text: clean });
    setNoteText('');
    await refreshQueue();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setStatusMsg('Guardado en cola para cuando vuelva el PC.');
  }

  async function scanDoc() {
    try {
      const res = await DocumentScanner.scanDocument({ maxNumPages: 8 });
      const pages = res?.scannedImages || [];
      if (!pages.length) return;
      await enqueueOfflineItem({ type: 'scan', pages });
      await refreshQueue();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setStatusMsg(`${pages.length} página(s) guardada(s). Se subirán al prender el PC.`);
    } catch (e) {
      setStatusMsg(`No pude escanear: ${e.message}`);
    }
  }

  async function takeQuickPhoto() {
    try {
      const res = await DocumentScanner.scanDocument({ maxNumPages: 1 });
      const uri = res?.scannedImages?.[0];
      if (!uri) return;
      await enqueueOfflineItem({
        type: 'photo',
        uri,
        prompt: 'Describe qué ves en esta foto. Si no reconoces con certeza qué es, búscalo en internet antes de responder.',
      });
      await refreshQueue();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setStatusMsg('Foto guardada en cola. Corvy la identificará al reconectar.');
    } catch (e) {
      setStatusMsg(`No pude tomar la foto: ${e.message}`);
    }
  }

  async function removeEntry(id) {
    setQueue(await removeOfflineItem(id));
  }

  return (
    <ScrollView style={s.root} contentContainerStyle={s.container}>
      <View style={s.header}>
        <Text style={s.title}>PC apagado o sin conexión</Text>
        <Text style={s.sub}>
          Probé {routes.map(routeLabel).join(', ')}. Todo lo que guardes aquí se enviará y procesará solo cuando vuelva el PC.
        </Text>
      </View>

      <View style={s.row}>
        <Pressable style={[s.btnPri, s.flex1]} onPress={onRetry}>
          <Text style={s.btnPriText}>Reintentar</Text>
        </Pressable>
        {wol && (
          <Pressable style={[s.btnSec, s.flex1]} onPress={onWakePc}>
            <Text style={s.btnSecText}>Encender PC</Text>
          </Pressable>
        )}
        <Pressable style={s.btnSec} onPress={onOpenSettings}>
          <Text style={s.btnSecText}>Servidor</Text>
        </Pressable>
      </View>
      {!!wolMsg && <Text style={s.infoText}>{wolMsg}</Text>}

      <Text style={s.sectionTitle}>Modo sin PC</Text>

      <View style={s.grid}>
        {recordingType ? (
          <Pressable style={[s.card, s.cardActive]} onPress={stopRec}>
            <Text style={s.cardTitle}>
              Detener {recordingType === 'meeting' ? 'reunión' : 'voz'} ({fmtDuration(elapsed)})
            </Text>
            <Text style={s.cardSub}>Toca para guardar en cola</Text>
          </Pressable>
        ) : (
          <>
            <Pressable style={s.card} onPress={() => startRec('meeting')}>
              <Text style={s.cardTitle}>Grabar reunión</Text>
              <Text style={s.cardSub}>Transcribe y saca tareas al volver el PC</Text>
            </Pressable>
            <Pressable style={s.card} onPress={scanDoc}>
              <Text style={s.cardTitle}>Escanear documento</Text>
              <Text style={s.cardSub}>Guarda boletas, guías o apuntes</Text>
            </Pressable>
            <Pressable style={s.card} onPress={takeQuickPhoto}>
              <Text style={s.cardTitle}>Foto rápida</Text>
              <Text style={s.cardSub}>Identifica objetos o pantallas al volver</Text>
            </Pressable>
          </>
        )}
      </View>

      <View style={s.noteBox}>
        <View style={s.kindRow}>
          {['tarea', 'bitacora', 'nota', 'idea'].map((k) => (
            <Pressable
              key={k}
              onPress={() => setNoteKind(k)}
              style={[s.kindPill, noteKind === k && s.kindPillActive]}
            >
              <Text style={[s.kindText, noteKind === k && s.kindTextActive]}>
                {k === 'tarea' ? 'Tarea' : k === 'bitacora' ? 'Bitácora' : k === 'nota' ? 'Nota' : 'Idea'}
              </Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          style={s.input}
          value={noteText}
          onChangeText={setNoteText}
          placeholder={noteKind === 'bitacora' ? '¿Qué hiciste hoy en la práctica?...' : 'Escribe una tarea, nota o idea de código...'}
          placeholderTextColor="#71717a"
          multiline
        />
        <Pressable style={s.btnPri} onPress={saveNote}>
          <Text style={s.btnPriText}>Guardar para el PC</Text>
        </Pressable>
      </View>

      {!!statusMsg && <Text style={s.statusMsg}>{statusMsg}</Text>}

      {queue.length > 0 && (
        <View style={s.queueBox}>
          <Text style={s.sectionTitle}>En cola ({queue.length})</Text>
          {queue.map((item) => (
            <View key={item.id} style={s.queueItem}>
              <View style={s.flex1}>
                <Text style={s.queueTitle}>
                  {item.type === 'meeting'
                    ? `Reunión (${fmtDuration(item.durationSec || 0)})`
                    : item.type === 'voice_cmd'
                      ? `Audio voz (${fmtDuration(item.durationSec || 0)})`
                      : item.type === 'scan'
                        ? `Escaneo (${item.pages?.length || 1} pág.)`
                        : item.type === 'photo'
                          ? 'Foto rápida (identificar)'
                          : `${item.kind === 'bitacora' ? 'Bitácora' : (item.kind || 'Nota')}: ${item.text?.slice(0, 45)}`}
                </Text>
              </View>
              <Pressable onPress={() => removeEntry(item.id)} style={s.delBtn}>
                <Text style={s.delText}>Quitar</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#09090b' },
  container: { padding: 20, paddingBottom: 40 },
  header: { marginBottom: 16 },
  title: { color: '#fafafa', fontSize: 20, fontWeight: '700', marginBottom: 6 },
  sub: { color: '#a1a1aa', fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  flex1: { flex: 1 },
  btnPri: { backgroundColor: '#fafafa', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  btnPriText: { color: '#09090b', fontWeight: '700', fontSize: 13 },
  btnSec: { backgroundColor: '#18181b', borderWidth: 1, borderColor: '#27272a', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  btnSecText: { color: '#e4e4e7', fontWeight: '600', fontSize: 13 },
  infoText: { color: '#a1a1aa', fontSize: 12, marginBottom: 12 },
  sectionTitle: { color: '#e4e4e7', fontSize: 14, fontWeight: '700', marginTop: 10, marginBottom: 10 },
  grid: { gap: 10, marginBottom: 14 },
  card: { backgroundColor: '#18181b', borderWidth: 1, borderColor: '#27272a', borderRadius: 12, padding: 14 },
  cardActive: { borderColor: '#ef4444', backgroundColor: '#271215' },
  cardTitle: { color: '#fafafa', fontSize: 15, fontWeight: '600', marginBottom: 2 },
  cardSub: { color: '#a1a1aa', fontSize: 12 },
  noteBox: { backgroundColor: '#18181b', borderWidth: 1, borderColor: '#27272a', borderRadius: 12, padding: 12, gap: 10 },
  kindRow: { flexDirection: 'row', gap: 8 },
  kindPill: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#27272a' },
  kindPillActive: { backgroundColor: '#fafafa' },
  kindText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  kindTextActive: { color: '#09090b' },
  input: { color: '#fafafa', fontSize: 14, minHeight: 68, textAlignVertical: 'top' },
  statusMsg: { color: '#86efac', fontSize: 13, marginTop: 12 },
  queueBox: { marginTop: 16, gap: 8 },
  queueItem: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#18181b', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#27272a' },
  queueTitle: { color: '#e4e4e7', fontSize: 13 },
  delBtn: { paddingHorizontal: 10, paddingVertical: 4 },
  delText: { color: '#f87171', fontSize: 12, fontWeight: '600' },
});
