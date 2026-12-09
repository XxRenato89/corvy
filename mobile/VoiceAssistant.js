import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { enqueueOfflineItem } from './offlineQueue';

/**
 * Modal de asistente de voz ("¿Qué pasó, señor?" -> escucha -> crea chat nuevo o guarda offline).
 * La detección continua de "Oye Corvy" corre offline en wakeWord.js con react-native-sherpa-onnx.
 */
export default function VoiceAssistant({
  visible,
  onClose,
  isOnline,
  activeBase,
  authHeaders,
  onChatCreated,
}) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [phase, setPhase] = useState('idle'); // 'speaking' | 'listening' | 'sending' | 'error'
  const [message, setMessage] = useState('');
  const [seconds, setSeconds] = useState(0);
  const timerRef = useRef(null);

  async function beginListening() {
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setPhase('listening');
      setMessage('Te escucho...');
      setSeconds(0);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch (e) {
      setPhase('error');
      setMessage(e?.message || 'No se pudo abrir el micrófono.');
    }
  }

  useEffect(() => {
    if (!visible) {
      if (timerRef.current) clearInterval(timerRef.current);
      Speech.stop();
      return;
    }
    let active = true;
    (async () => {
      setPhase('speaking');
      setMessage('¿Qué pasó, señor?');
      setSeconds(0);
      const perm = await requestRecordingPermissionsAsync();
      if (!active) return;
      if (!perm.granted) {
        setPhase('error');
        setMessage('Falta permiso de micrófono.');
        return;
      }
      const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
      if (!active) return;
      const esVoices = voices.filter((v) => String(v.language || '').toLowerCase().startsWith('es'));
      const maleHints = ['male', 'hombre', 'carlos', 'jorge', 'diego', 'pablo', 'raul', 'enrique', 'sfb', 'eef', 'es-us-x-sfb', 'es-es-x-eef'];
      const picked =
        esVoices.find((v) => maleHints.some((h) => `${v.name} ${v.identifier}`.toLowerCase().includes(h))) ||
        esVoices.find((v) => String(v.language || '').toLowerCase() === 'es-cl') ||
        esVoices[0];

      Speech.speak('¿Qué pasó, señor?', {
        language: picked?.language || 'es-CL',
        voice: picked?.identifier,
        pitch: picked && maleHints.some((h) => `${picked.name} ${picked.identifier}`.toLowerCase().includes(h)) ? 0.95 : 0.82,
        rate: 1.0,
        onDone: () => { if (active) beginListening(); },
        onError: () => { if (active) beginListening(); },
      });
    })();
    return () => {
      active = false;
      if (timerRef.current) clearInterval(timerRef.current);
      Speech.stop();
    };
  }, [visible]);

  async function finishAndSend() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setPhase('sending');
    setMessage(isOnline ? 'Creando chat en corvyOS...' : 'Guardando para cuando vuelva el PC...');
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) throw new Error('No se grabó audio.');

      if (!isOnline) {
        await enqueueOfflineItem({ type: 'voice_cmd', uri, durationSec: seconds });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onClose();
        return;
      }

      const file = new File(uri);
      const bytes = await file.bytes();
      const name = `voz-${Date.now().toString(36)}.m4a`;
      const upRes = await fetch(`${activeBase}/api/upload?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' },
        body: bytes,
      });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upData?.ok || !upData?.path) {
        throw new Error(upData?.message || 'Error subiendo audio');
      }

      const chatId = `voice-${Date.now().toString(36)}`;
      setMessage('Transcribiendo y enviando a Corvy...');
      const sendRes = await fetch(`${activeBase}/api/chat/send`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          value: '',
          voiceCommand: true,
          attachments: [upData.path],
        }),
      });
      const sendData = await sendRes.json().catch(() => ({}));
      if (!sendRes.ok || !sendData?.ok) {
        throw new Error(sendData?.message || 'Error iniciando el chat');
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onChatCreated?.(sendData.chatId || chatId);
      onClose();
    } catch (e) {
      setPhase('error');
      setMessage(e.message);
    }
  }

  async function cancel() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    Speech.stop();
    try {
      if (phase === 'listening') await recorder.stop();
    } catch {}
    try {
      await setAudioModeAsync({ allowsRecording: false });
    } catch {}
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={cancel}>
      <View style={s.backdrop}>
        <View style={s.card}>
          <Text style={s.title}>Corvy Voz</Text>
          <Text style={s.msg}>{message}</Text>
          {phase === 'listening' && <Text style={s.timer}>{seconds}s</Text>}

          <View style={s.row}>
            {phase === 'listening' && (
              <Pressable style={[s.btnPri, s.flex1]} onPress={finishAndSend}>
                <Text style={s.btnPriText}>Enviar</Text>
              </Pressable>
            )}
            <Pressable style={[s.btnSec, phase === 'listening' ? null : s.flex1]} onPress={cancel}>
              <Text style={s.btnSecText}>{phase === 'error' ? 'Cerrar' : 'Cancelar'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#18181b', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#27272a' },
  title: { color: '#fafafa', fontSize: 17, fontWeight: '700', marginBottom: 8 },
  msg: { color: '#d4d4d8', fontSize: 15, marginBottom: 14 },
  timer: { color: '#f87171', fontSize: 22, fontWeight: '700', marginBottom: 16, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 10 },
  flex1: { flex: 1 },
  btnPri: { backgroundColor: '#fafafa', borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  btnPriText: { color: '#09090b', fontWeight: '700', fontSize: 14 },
  btnSec: { backgroundColor: '#27272a', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
  btnSecText: { color: '#fafafa', fontWeight: '600', fontSize: 14 },
});
