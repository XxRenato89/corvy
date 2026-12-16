// "Oye Corvy" en segundo plano: activar, elegir la voz y probarla. El trabajo lo hace modules/corvy-voice (nativo).
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import CorvyVoice from './modules/corvy-voice';

const SAMPLE = 'Hola, soy Corvy. Así voy a responderte.';
const STATES = {
  off: 'Apagado', idle: 'Escuchando «Oye Corvy»', listening: 'Te escucho…', thinking: 'Pensando…', executing: 'Ejecutando…',
  speaking: 'Hablando…', paused: 'En pausa mientras grabas', busy: 'Otra app usa el micrófono',
};

export const voiceAvailable = Platform.OS === 'android' && !!CorvyVoice;

/** Pausa la escucha mientras la app graba una nota o un dictado (un solo dueño del micrófono). */
export const pauseVoice = (on) => { try { CorvyVoice?.setPaused(on); } catch {} };

/** Mantiene al servicio con la dirección y el token del PC en uso, y lo retoma al abrir la app si Android lo detuvo. */
export function useVoiceService(ready, routes, token) {
  const key = routes.join('\n');
  useEffect(() => {
    if (!voiceAvailable || !ready) return undefined;
    try { CorvyVoice.configure({ routes: key.split('\n'), token: String(token || '').trim() }); } catch {}
    const resume = () => {
      try {
        const s = CorvyVoice.getStatus();
        if (s.enabled && s.ready && (s.state === 'off' || s.state === 'error')) CorvyVoice.start();
      } catch {}
    };
    if (AppState.currentState === 'active') resume();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') resume(); });
    return () => sub.remove();
  }, [ready, key, token]);
}

export default function VoiceSettings({ base, headers }) {
  const [st, setSt] = useState(() => (voiceAvailable ? CorvyVoice.getStatus() : null));
  const [voices, setVoices] = useState(null);
  const [pct, setPct] = useState(-1);
  const [msg, setMsg] = useState('');
  const [playing, setPlaying] = useState('');
  const refresh = useCallback(() => { if (voiceAvailable) setSt(CorvyVoice.getStatus()); }, []);

  useEffect(() => {
    if (!voiceAvailable) return undefined;
    const subs = [
      CorvyVoice.addListener('onState', refresh),
      CorvyVoice.addListener('onDownload', (e) => setPct(e.pct)),
      AppState.addEventListener('change', refresh),
    ];
    let alive = true;
    (async () => {
      const phone = await CorvyVoice.getVoices().catch(() => []);
      // Las voces del PC suenan igual aquí que allá; si el PC no está, responde la voz del teléfono.
      let pc = [];
      try {
        const r = await fetch(`${base}/api/voice/status`, { headers });
        const d = await r.json();
        if (d.installed) pc = d.voices.filter((v) => v.installed).map((v) => ({ id: `pc:${v.id}`, name: v.name, hint: `${v.hint} · del PC` }));
      } catch {}
      if (alive) setVoices([...pc, ...phone]);
    })();
    return () => { alive = false; subs.forEach((s) => s.remove()); };
    // headers se arma en cada render: solo importa la dirección.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, refresh]);

  if (!voiceAvailable) return null;

  async function toggle(on) {
    setMsg('');
    if (!on) { CorvyVoice.stop(); setTimeout(refresh, 300); return; }
    const ask = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
    if (Platform.Version >= 33) ask.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    const got = await PermissionsAndroid.requestMultiple(ask);
    if (got[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] !== 'granted') { setMsg('Necesito el permiso de micrófono. Actívalo en los ajustes de Android.'); return; }
    try {
      if (!CorvyVoice.getStatus().ready) {
        setPct(0);
        await CorvyVoice.download();
      }
      CorvyVoice.start();
    } catch (e) { setMsg(e.message); } finally { setPct(-1); setTimeout(refresh, 300); }
  }

  async function choose(id) {
    CorvyVoice.configure({ voice: id });
    refresh();
    setPlaying(id);
    try { await CorvyVoice.preview(SAMPLE, id, st.rate || 1); } catch {} finally { setPlaying((p) => (p === id ? '' : p)); }
  }

  const busy = pct >= 0;
  return (
    <View style={s.box}>
      <View style={s.row}>
        <View style={s.grow}>
          <Text style={s.title}>Responder a «Oye Corvy»</Text>
          <Text style={s.hint}>
            {busy ? (pct < 100 ? `Descargando el modelo de voz: ${pct} %` : 'Preparando…')
              : st.state === 'error' ? st.text
                : st.enabled ? STATES[st.state] || STATES.idle
                  : st.ready ? 'Funciona con la pantalla apagada y en otras apps.' : 'Con la pantalla apagada y en otras apps. Descarga 102 MB una sola vez.'}
          </Text>
        </View>
        {busy ? <ActivityIndicator color="#818cf8" /> : (
          <Switch value={st.enabled} onValueChange={toggle} accessibilityLabel="Responder a Oye Corvy" trackColor={{ true: '#818cf8', false: '#334155' }} thumbColor="#f1f5f9" />
        )}
      </View>
      {!!msg && <Text style={s.error}>{msg}</Text>}

      <View style={s.row}>
        <Text style={[s.title, s.grow]}>Responder en voz alta</Text>
        <Switch value={st.speak} onValueChange={(v) => { CorvyVoice.configure({ speak: v }); refresh(); }} accessibilityLabel="Responder en voz alta" trackColor={{ true: '#818cf8', false: '#334155' }} thumbColor="#f1f5f9" />
      </View>

      <Text style={s.label}>Voz (toca para oírla y elegirla)</Text>
      {voices === null ? <ActivityIndicator color="#818cf8" style={{ margin: 12 }} /> : (
        <ScrollView style={s.list} nestedScrollEnabled>
          {!voices.length && <Text style={s.hint}>Este teléfono no tiene voces en español. Instálalas en Ajustes → Texto a voz.</Text>}
          {voices.map((v) => (
            <Pressable key={v.id} style={[s.voice, st.voice === v.id && s.voiceOn]} onPress={() => choose(v.id)} accessibilityRole="radio" accessibilityState={{ checked: st.voice === v.id }}>
              <View style={s.grow}>
                <Text style={s.voiceName}>{v.name}</Text>
                <Text style={s.voiceHint}>{v.hint}</Text>
              </View>
              {playing === v.id && <Text style={s.voiceHint}>Sonando…</Text>}
            </Pressable>
          ))}
        </ScrollView>
      )}

      <Text style={s.label}>Velocidad</Text>
      <View style={s.rates}>
        {[[0.85, 'Lenta'], [1, 'Normal'], [1.2, 'Rápida']].map(([r, name]) => (
          <Pressable key={r} style={[s.rate, Math.abs((st.rate || 1) - r) < 0.02 && s.voiceOn]} onPress={() => { CorvyVoice.configure({ rate: r }); refresh(); }}>
            <Text style={s.voiceName}>{name}</Text>
          </Pressable>
        ))}
      </View>

      {st.enabled && !st.batteryFree && (
        <Pressable onPress={() => CorvyVoice.openBatterySettings()}>
          <Text style={s.hint}>Para que Android no la detenga, pon la batería de corvyOS en «Sin restricciones». <Text style={s.link}>Abrir ajustes</Text></Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  grow: { flex: 1 },
  title: { color: '#f1f5f9', fontSize: 14, fontWeight: '700' },
  hint: { color: 'rgba(241,243,245,0.66)', fontSize: 12, lineHeight: 17, marginTop: 3 },
  error: { color: '#fca5a5', fontSize: 12, marginBottom: 6 },
  label: { color: 'rgba(241,245,249,0.72)', fontSize: 12, fontWeight: '600', marginTop: 10, marginBottom: 6 },
  list: { maxHeight: 190, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  voice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: 'transparent', borderRadius: 10 },
  voiceOn: { borderColor: '#818cf8', backgroundColor: 'rgba(129,140,248,0.16)' },
  voiceName: { color: '#f1f5f9', fontSize: 14, fontWeight: '600' },
  voiceHint: { color: 'rgba(241,243,245,0.6)', fontSize: 12 },
  rates: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  rate: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  link: { color: '#a5b4fc', fontWeight: '700' },
});
