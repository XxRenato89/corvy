/**
 * Detección offline de la frase "Oye Corvy" con react-native-sherpa-onnx.
 * Usa createStreamingSTT + createPcmLiveStream y descarga el modelo streaming
 * la primera vez que el usuario activa la escucha continua.
 */

let sherpaStt = null;
let sherpaAudio = null;
let sherpaDownload = null;

try {
  sherpaStt = require('react-native-sherpa-onnx/stt');
  sherpaAudio = require('react-native-sherpa-onnx/audio');
  sherpaDownload = require('react-native-sherpa-onnx/download');
} catch {
  sherpaStt = null;
  sherpaAudio = null;
  sherpaDownload = null;
}

const WAKE_PHRASES = [
  'oye corvy',
  'oye corvi',
  'oye corbi',
  'oye curvi',
  'oye curpi',
  'oye corby',
  'hey corvy',
  'hey corbi',
  'oh yeah corvy',
];

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStreamingCandidate(id) {
  const s = String(id || '').toLowerCase();
  return s.includes('streaming') && (s.includes('zipformer') || s.includes('paraformer') || s.includes('ctc'));
}

function pickBestStreamingModel(models) {
  const streaming = models.filter((m) => isStreamingCandidate(m.id));
  if (!streaming.length) return null;
  const score = (m) => {
    const id = m.id.toLowerCase();
    let pts = 0;
    if (id.includes('-es') || id.includes('spanish')) pts += 100;
    if (id.includes('multilingual') || id.includes('bilingual')) pts += 60;
    if (id.includes('small') || id.includes('tiny') || id.includes('int8')) pts += 20;
    if (id.includes('-en')) pts += 10;
    return pts;
  };
  return [...streaming].sort((a, b) => score(b) - score(a))[0];
}

export function isWakeWordSupported() {
  return Boolean(sherpaStt?.createStreamingSTT && sherpaAudio?.createPcmLiveStream && sherpaDownload);
}

export async function ensureWakeWordModel(onProgress) {
  if (!isWakeWordSupported()) {
    throw new Error('Módulo nativo sherpa-onnx no disponible en este build.');
  }
  const { ModelCategory, listDownloadedModels, listModels, ensureModel, getModelPath } = sherpaDownload;

  const downloaded = await listDownloadedModels(ModelCategory.Stt);
  const existing = downloaded.find((m) => isStreamingCandidate(m.id));
  if (existing) {
    const p = await getModelPath(ModelCategory.Stt, existing.id);
    if (p) return p;
  }

  const catalog = await listModels(ModelCategory.Stt);
  const candidate = pickBestStreamingModel(catalog);
  if (!candidate) {
    throw new Error('No se encontró un modelo streaming compatible.');
  }

  const res = await ensureModel(ModelCategory.Stt, candidate.id, {
    onProgress: (p) => {
      if (typeof p?.percent === 'number') onProgress?.(Math.round(p.percent));
    },
  });
  return res?.path || (await getModelPath(ModelCategory.Stt, candidate.id));
}

export async function startWakeWordListener({ modelDir, onDetected, onError } = {}) {
  if (!isWakeWordSupported() || !modelDir) {
    return { active: false, stop: async () => {} };
  }

  let engine = null;
  let stream = null;
  let pcm = null;
  let unsubData = null;
  let unsubErr = null;
  let stopped = false;
  let busy = false;
  let triggered = false;

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try { unsubData?.(); } catch {}
    try { unsubErr?.(); } catch {}
    try { await pcm?.stop(); } catch {}
    try { await stream?.release(); } catch {}
    try { await engine?.destroy(); } catch {}
  };

  try {
    engine = await sherpaStt.createStreamingSTT({
      modelDir,
      modelType: 'auto',
      enableEndpoint: true,
    });
    stream = await engine.createStream();
    pcm = sherpaAudio.createPcmLiveStream({ sampleRate: 16000, channelCount: 1 });

    unsubErr = pcm.onError((msg) => {
      if (!stopped) onError?.(new Error(msg));
    });

    unsubData = pcm.onData(async (samples, sr) => {
      if (stopped || busy || triggered) return;
      busy = true;
      try {
        const { result, isEndpoint } = await stream.processAudioChunk(samples, sr);
        const norm = normalizeText(result?.text);
        if (norm && WAKE_PHRASES.some((p) => norm.includes(p))) {
          triggered = true;
          await stream.reset().catch(() => {});
          await stop();
          onDetected?.();
          return;
        }
        if (isEndpoint) {
          await stream.reset().catch(() => {});
        }
      } catch (e) {
        if (!stopped) onError?.(e);
      } finally {
        busy = false;
      }
    });

    await pcm.start();
    return { active: true, stop };
  } catch (e) {
    await stop();
    onError?.(e);
    return { active: false, stop: async () => {} };
  }
}
