"""
Corvy — Voz local residente: escucha "Corvy", transcribe y habla, todo en la CPU y sin nube.
Lo lanza y vigila src/voice/voice.js. Protocolo: una línea JSON por mensaje.
  entra  {"id":1,"cmd":"transcribe","path":"a.wav"}      sale  {"id":1,"ok":true,"text":"..."}
  avisos sin id: {"event":"state|command|wake|enroll|error", ...}
Dos etapas: un modelo liviano en español (0,3 s) decide si la frase empieza con "Corvy"; solo entonces el modelo
preciso (Parakeet, 0,6 s) transcribe la orden, sin la palabra "Corvy". Así la charla de fondo casi no gasta CPU.
Autotest (sin micrófono ni modelos): python voice_worker.py --test
"""
import difflib
import hashlib
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
import unicodedata
import wave

import numpy as np

RATE = 16000
BLOCK = 512  # ventana del VAD Silero
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("CORVY_VOICE_DIR") or os.path.join(HERE, "..", "..", "data", "voice")
MODELS = os.path.join(DATA, "models")
PRINT_FILE = os.path.join(DATA, "owner.npy")
with open(os.path.join(HERE, "catalog.json"), encoding="utf-8") as f:
    CATALOG = json.load(f)

# "Corvy" no es una palabra del español: el modelo escribe Corbi, Corvi, Cordi, Корби... Solo cuenta al inicio de la frase.
_TAIL = r"(?:y|i|í|ie|ey|in|is|it|ii|ic|ice|ille)"
WAKE_RE = re.compile(
    r"^\W*(?:(?:o+[iy]e?|ole|ode|hey|ey|hola|ok|okay|hoy|y)\W+(?:[ckgк]+[ouо]r+[bvf]" + _TAIL + r"|cord[iyí])"
    r"|[ck]+[ou]r+[bvf]" + _TAIL + r"|(?:о[йи]е?\W+)?к[оу]р[бв][иіы]й?)\b[\s,.:;!?¡¿…-]*", re.I)
HOTWORDS = ["oye corvi", "Oye, Corvi", "Corvi", "corvi", "hola corvi", "hey corvi"]
ALIAS_FILE = os.path.join(DATA, "aliases.json")


def plain(t):
    t = unicodedata.normalize("NFD", (t or "").lower())
    return re.sub(r"[^a-z0-9а-я ]+", " ", "".join(c for c in t if unicodedata.category(c) != "Mn")).split()


def wake_end(text, aliases=()):
    """Posición donde termina "Corvy" en el texto, o -1. aliases: cómo transcribe el modelo a este usuario al decirlo."""
    m = WAKE_RE.match(text or "")
    if m:
        return m.end()
    words = list(re.finditer(r"[^\W_]+", text or ""))
    for al in aliases:
        n = len(al)
        if n and [w for x in words[:n] for w in plain(x.group())] == list(al):
            return words[n - 1].end()
    return -1


def maybe_wake(text):
    """¿Alguna de las 2 primeras palabras suena parecida a Corvy? Entonces vale la pena confirmarlo con Parakeet."""
    ws = plain(text)
    return any(difflib.SequenceMatcher(None, w, "corvi").ratio() >= 0.6 for w in ws[:2]) or \
        any(difflib.SequenceMatcher(None, "".join(ws[i:i + 2]), "corvi").ratio() >= 0.72 for i in range(2))


STOP_RE = re.compile(r"^\W*(?:para|detente|c[aá]llate|silencio|basta|cancela|olv[ií]dalo|nada)\W*$", re.I)
NOISE_RE = re.compile(r"^\W*(?:(?:eh+|ah+|mm+|uh+|um+|yeah|okay)\W*)*$", re.I)


def split_wake(text, aliases=()):
    """(dijo_corvy, orden). La orden queda vacía si solo llamó a Corvy."""
    end = wake_end(text, aliases)
    if end < 0:
        return False, (text or "").strip()
    rest = text[end:].strip(" ,.:;!¡…-\n")
    return True, rest[:1].upper() + rest[1:]


def for_speech(text):
    """Deja solo lo que suena bien en voz alta."""
    t = re.sub(r"```.*?```", " ", text or "", flags=re.S)
    t = re.sub(r"\[(?:ARCHIVO|PREGUNTA|IMAGEN)[^\]]*\]", " ", t)
    t = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", t)
    t = re.sub(r"https?://\S+", "el enlace", t)
    t = re.sub(r"[A-Za-z]:\\\S+", "el archivo", t)
    t = re.sub(r"[*`]+", "", t)
    t = re.sub(r"[_#>|•~]+", " ", t)
    t = re.sub(r"[\U0001F000-\U0001FAFF☀-➿️]", "", t)
    t = re.sub(r"\b(\d{1,2}):00\b", r"\1 en punto", t)
    t = re.sub(r"\b(\d{1,2}):0?(\d{1,2})\b", r"\1 y \2", t)
    t = t.replace("%", " por ciento").replace("°C", " grados")
    return re.sub(r"\s+", " ", t).strip()


def sentences(text, limit=220):
    parts, cur = [], ""
    for s in re.split(r"(?<=[.!?…;:])\s+", text):
        while len(s) > limit:
            cut = s.rfind(" ", 0, limit)
            cut = cut if cut > 40 else limit
            parts.append(s[:cut])
            s = s[cut:].strip()
        if len(cur) + len(s) < 40:
            cur = (cur + " " + s).strip()
        else:
            if cur:
                parts.append(cur)
            cur = s
    if cur:
        parts.append(cur)
    return parts


out_lock = threading.Lock()


def emit(obj):
    with out_lock:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def model_path(folder, name):
    return os.path.join(MODELS, folder, name)


class Engines:
    """Modelos: cada uno se carga la primera vez que hace falta."""

    def __init__(self):
        self.asr = None
        self.ear = None
        self.ear_lock = threading.Lock()
        self.spk = None
        self.tts = {}
        self.asr_lock = threading.Lock()
        self.tts_lock = threading.Lock()
        self.threads = max(2, min(6, (os.cpu_count() or 4) // 2))

    def transcribe(self, audio, skip=0.0):
        """Texto del audio. Con skip, sin las palabras anteriores a ese segundo: el audio va completo igual, porque con
        menos de 1 s el modelo confunde el idioma ("qué hora es" -> "Horace")."""
        import sherpa_onnx as so
        with self.asr_lock:
            if self.asr is None:
                a = CATALOG["asr"]
                f = lambda n: model_path(a["folder"], n)
                self.asr = so.OfflineRecognizer.from_transducer(
                    encoder=f("encoder.int8.onnx"), decoder=f("decoder.int8.onnx"), joiner=f("joiner.int8.onnx"),
                    tokens=f("tokens.txt"), num_threads=self.threads, model_type="nemo_transducer")
            s = self.asr.create_stream()
            pad = np.zeros(RATE // 5, np.float32)
            s.accept_waveform(RATE, np.concatenate([pad, audio, pad]))
            self.asr.decode_stream(s)
            r = s.result
        if not skip:
            return r.text.strip()
        end = wake_end(r.text.strip())
        if end >= 0:
            return r.text.strip()[end:].strip()
        toks = list(zip(r.tokens, r.timestamps))
        first = next((i for i, (t, ts) in enumerate(toks) if ts - 0.2 >= skip - 0.12 and t[:1] in (" ", "\u2581")), len(toks))
        return "".join(t for t, _ in toks[first:]).replace("\u2581", " ").strip()

    def listen(self, audio):
        """Etapa 1. (texto aproximado, función que da el segundo en que empieza la letra n)."""
        import sherpa_onnx as so
        with self.ear_lock:
            if self.ear is None:
                f = lambda n: model_path(CATALOG["wake"]["folder"], n)
                vocab, hot = os.path.join(DATA, "wake.vocab"), os.path.join(DATA, "hotwords.txt")
                with open(f("tokens.txt"), encoding="utf-8") as src, open(vocab, "w", encoding="utf-8", newline="\n") as dst:
                    dst.writelines(f"{line.rstrip(chr(10)).rsplit(' ', 1)[0]}\t{-i}\n" for i, line in enumerate(src))
                with open(hot, "w", encoding="utf-8", newline="\n") as dst:
                    dst.write("\n".join(HOTWORDS) + "\n")
                self.ear = so.OfflineRecognizer.from_transducer(
                    encoder=f("encoder.int8.onnx"), decoder=f("decoder.int8.onnx"), joiner=f("joiner.int8.onnx"),
                    tokens=f("tokens.txt"), num_threads=4, model_type="nemo_transducer",
                    decoding_method="modified_beam_search", hotwords_file=hot, hotwords_score=3.5,
                    modeling_unit="bpe", bpe_vocab=vocab)
            s = self.ear.create_stream()
            pad = np.zeros(RATE // 5, np.float32)
            s.accept_waveform(RATE, np.concatenate([pad, audio, pad]))
            self.ear.decode_stream(s)
            r = s.result
        raw = "".join(r.tokens)
        lead = len(raw) - len(raw.lstrip())

        def at(n):
            pos = 0
            for tok, ts in zip(r.tokens, r.timestamps):
                pos += len(tok)
                if pos - lead > n and tok.strip(" ,.;:!?¡¿"):
                    return max(0.0, ts - 0.2)
            return len(audio) / RATE
        return raw.strip(), at

    def transcribe_long(self, audio):
        """Notas largas: corta en pausas con el VAD (el modelo rinde mejor con tramos de menos de 30 s)."""
        if len(audio) <= 25 * RATE:
            return self.transcribe(audio)
        vad = make_vad(0.6, 24)
        texts = []

        def drain():
            while not vad.empty():
                seg = np.array(vad.front.samples, np.float32)
                vad.pop()
                t = self.transcribe(seg)
                if t:
                    texts.append(t)
        for i in range(0, len(audio) - BLOCK, BLOCK):
            vad.accept_waveform(audio[i:i + BLOCK])
            drain()
        vad.flush()
        drain()
        return " ".join(texts)

    def embed(self, audio):
        import sherpa_onnx as so
        if self.spk is None:
            s = CATALOG["speaker"]
            self.spk = so.SpeakerEmbeddingExtractor(so.SpeakerEmbeddingExtractorConfig(
                model=os.path.join(MODELS, s["file"]), num_threads=2))
        st = self.spk.create_stream()
        st.accept_waveform(RATE, audio)
        st.input_finished()
        v = np.array(self.spk.compute(st), np.float32)
        return v / (np.linalg.norm(v) + 1e-9)

    def synth(self, text, voice_id, speed=1.0, cache=True):
        """(muestras float32, frecuencia). Lo corto y repetido ("Listo.") sale de la caché."""
        import sherpa_onnx as so
        v = next((x for x in CATALOG["voices"] if x["id"] == voice_id), None)
        if not v or not os.path.isdir(os.path.join(MODELS, v["folder"])):
            v = next((x for x in CATALOG["voices"] if os.path.isdir(os.path.join(MODELS, x["folder"]))), None)
        if not v:
            raise RuntimeError("No hay voces instaladas")
        key = hashlib.sha1(f"{v['id']}|{speed:.2f}|{text}".encode()).hexdigest()[:20]
        cached = os.path.join(DATA, "cache", key + ".npz")
        if cache and len(text) <= 60 and os.path.exists(cached):
            try:
                z = np.load(cached)
                return z["a"].astype(np.float32) / 32767, int(z["r"])
            except Exception:
                pass
        with self.tts_lock:
            eng = self.tts.get(v["folder"])
            if eng is None:
                self.tts.clear()  # una sola voz en RAM
                d = os.path.join(MODELS, v["folder"])
                g = lambda n: os.path.join(d, n)
                if v["engine"] == "supertonic":
                    mc = so.OfflineTtsModelConfig(supertonic=so.OfflineTtsSupertonicModelConfig(
                        duration_predictor=g("duration_predictor.int8.onnx"), text_encoder=g("text_encoder.int8.onnx"),
                        vector_estimator=g("vector_estimator.int8.onnx"), vocoder=g("vocoder.int8.onnx"),
                        tts_json=g("tts.json"), unicode_indexer=g("unicode_indexer.bin"), voice_style=g("voice.bin")),
                        num_threads=self.threads)
                else:
                    onnx = next(n for n in os.listdir(d) if n.endswith(".onnx"))
                    mc = so.OfflineTtsModelConfig(vits=so.OfflineTtsVitsModelConfig(
                        model=g(onnx), tokens=g("tokens.txt"), data_dir=g("espeak-ng-data"), lexicon=""),
                        num_threads=self.threads)
                eng = so.OfflineTts(so.OfflineTtsConfig(model=mc))
                self.tts[v["folder"]] = eng
            if v["engine"] == "supertonic":
                c = so.GenerationConfig()
                c.sid, c.num_steps, c.speed, c.extra = v["sid"], 5, 1.05 * speed, {"lang": "es"}
                r = eng.generate(text, c)
            else:
                r = eng.generate(text, sid=v["sid"], speed=speed)
        a = np.array(r.samples, np.float32)
        peak = float(np.abs(a).max()) if len(a) else 0
        if peak > 0:
            a = a / peak * 0.85
        if cache and len(text) <= 60:
            os.makedirs(os.path.dirname(cached), exist_ok=True)
            np.savez_compressed(cached, a=(a * 32767).astype(np.int16), r=r.sample_rate)
        return a, r.sample_rate


def make_vad(silence, max_speech=15):
    import sherpa_onnx as so
    c = so.VadModelConfig()
    c.silero_vad.model = os.path.join(MODELS, CATALOG["vad"]["file"])
    c.silero_vad.threshold = 0.5
    c.silero_vad.min_silence_duration = silence
    c.silero_vad.min_speech_duration = 0.2
    c.silero_vad.max_speech_duration = max_speech
    c.sample_rate = RATE
    return so.VoiceActivityDetector(c, buffer_size_in_seconds=60)


def read_audio(path, ffmpeg):
    """Cualquier formato (m4a, ogg, webm...) a 16 kHz mono, por tubería y sin archivos temporales."""
    p = subprocess.run([ffmpeg or "ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if p.returncode:
        raise RuntimeError(p.stderr.decode("utf-8", "replace").strip().split("\n")[-1] or "ffmpeg falló")
    return np.frombuffer(p.stdout, np.int16).astype(np.float32) / 32768


class Mouth:
    def __init__(self, eng):
        self.eng = eng
        self.stop_flag = threading.Event()
        self.speaking = False
        self.ended_at = 0.0
        self.lock = threading.Lock()

    def stop(self):
        self.stop_flag.set()

    def play(self, samples, rate, device=None):
        import sounddevice as sd
        with sd.OutputStream(samplerate=rate, channels=1, dtype="float32", device=device) as st:
            step = rate // 10
            for i in range(0, len(samples), step):
                if self.stop_flag.is_set():
                    return
                st.write(samples[i:i + step].reshape(-1, 1))

    def say(self, text, voice, speed, device=None):
        self.stop_flag.set()  # lo nuevo corta lo anterior
        with self.lock:
            self.stop_flag.clear()
            parts = sentences(for_speech(text))
            if not parts:
                return False
            q = queue.Queue(maxsize=2)

            def produce():  # genera la frase siguiente mientras suena la actual
                try:
                    for p in parts:
                        if self.stop_flag.is_set():
                            break
                        q.put(self.eng.synth(p, voice, speed))
                except Exception as e:
                    emit({"event": "error", "message": f"No pude hablar: {e}"})
                q.put(None)
            th = threading.Thread(target=produce, daemon=True)
            th.start()
            try:
                while True:
                    item = q.get()
                    if item is None:
                        break
                    if not self.stop_flag.is_set():
                        self.speaking = True
                        emit({"event": "state", "state": "speaking"})
                        self.play(item[0], item[1], device)
            finally:
                self.speaking = False
                self.ended_at = time.time()
            return not self.stop_flag.is_set()


def chime(kind):
    rate = 24000
    notes = {"wake": (660, 880), "ok": (880,), "off": (660, 440)}.get(kind, (660,))
    out = []
    for n in notes:
        t = np.arange(int(rate * 0.09)) / rate
        out.append(np.sin(2 * np.pi * n * t) * np.hanning(len(t)) * 0.18)
    return np.concatenate(out).astype(np.float32), rate


class Ears(threading.Thread):
    def __init__(self, eng, mouth, cfg):
        super().__init__(daemon=True)
        self.eng, self.mouth, self.cfg = eng, mouth, cfg
        self.on = threading.Event()
        self.awake_until = 0.0
        self.enroll = None
        self.level = 0.0
        self.reopen = False
        self.owner = np.load(PRINT_FILE) if os.path.exists(PRINT_FILE) else None
        try:
            with open(ALIAS_FILE, encoding="utf-8") as fh:
                self.aliases = [tuple(a) for a in json.load(fh)]
        except (OSError, ValueError):
            self.aliases = []
        self.learn = None
        self.heard = queue.Queue(maxsize=4)
        threading.Thread(target=self._understand, daemon=True).start()

    def arm(self, seconds):
        self.awake_until = time.time() + seconds
        emit({"event": "state", "state": "listening"})

    def run(self):
        import sounddevice as sd
        vad = None
        while True:
            self.on.wait()
            try:
                vad = vad or make_vad(float(self.cfg.get("pause", 0.55)))
                blocks = queue.Queue()
                dev = self.cfg.get("mic")
                dev = int(dev) if str(dev or "").isdigit() else (dev or None)
                with sd.InputStream(samplerate=RATE, channels=1, dtype="float32", blocksize=BLOCK, device=dev,
                                    callback=lambda d, *_: blocks.put(d[:, 0].copy())):
                    self.reopen = False
                    emit({"event": "mic", "ok": True})
                    self._loop(vad, blocks)
                vad.reset()
                emit({"event": "mic", "ok": False})
            except Exception as e:
                emit({"event": "error", "message": f"Micrófono: {e}"})
                time.sleep(5)  # desconectado u ocupado: reintenta solo
                try:
                    sd._terminate()
                    sd._initialize()
                except Exception:
                    pass

    def _loop(self, vad, blocks):
        was_awake = False
        while self.on.is_set() and not self.reopen:
            b = blocks.get(timeout=5)  # sin audio 5 s = micrófono perdido
            self.level = float(np.sqrt(np.mean(b ** 2)))
            vad.accept_waveform(b)
            while not vad.empty():
                seg = np.array(vad.front.samples, np.float32)
                vad.pop()
                try:
                    self.heard.put_nowait((seg, self.mouth.speaking or time.time() - self.mouth.ended_at < 0.4))
                except queue.Full:
                    pass  # la CPU va atrasada: mejor perder charla de fondo que acumular retraso
            awake = time.time() < self.awake_until
            if was_awake and not awake and not vad.is_speech_detected() and self.heard.empty():
                emit({"event": "state", "state": "idle"})
                was_awake = False
            elif awake:
                was_awake = True

    def is_owner(self, seg):
        """(pasa, parecido). Con la verificación activa y sin poder comprobar, NO pasa."""
        if not self.cfg.get("voiceId"):
            return True, None
        if self.owner is None:
            return False, None
        try:
            score = float(self.eng.embed(seg) @ self.owner)
        except Exception as e:
            emit({"event": "error", "message": f"Huella vocal: {e}"})
            return False, None
        # Con menos de 1,5 s de voz el parecido baja aunque seas tú: se exige un poco menos.
        need = float(self.cfg.get("voiceIdThreshold", 0.45)) - (0.12 if len(seg) < 1.5 * RATE else 0)
        return score >= need, round(score, 2)

    def _understand(self):
        while True:
            seg, during_speech = self.heard.get()
            try:
                self._handle(seg, during_speech)
            except Exception as e:
                emit({"event": "error", "message": f"Transcripción: {e}"})

    def _handle(self, seg, during_speech):
        if self.enroll is not None:
            if len(seg) >= 1.2 * RATE:
                self.enroll.append(self.eng.embed(seg))
                emit({"event": "enroll", "count": len(self.enroll), "need": 5})
                if len(self.enroll) >= 5:
                    self._finish_enroll()
            return
        if self.learn is not None:
            return self._learn(seg)
        awake = time.time() - len(seg) / RATE - 1.0 < self.awake_until
        ok, score = self.is_owner(seg)
        if not ok:  # antes de transcribir: la TV casi no gasta CPU
            return
        t0 = time.time()
        called, order, skip = False, "", 0.0
        if len(seg) < 14.5 * RATE or not awake:
            head, at = self.eng.listen(seg[:4 * RATE] if not awake else seg)
            end = wake_end(head, self.aliases)
            if end >= 0:
                called = True
                # Lo que sigue a "Corvy" es la orden. Si no hay nada más, fue solo el llamado.
                skip = at(end) if (head[end:].strip(" ,.;:!?¡¿") or len(seg) > 4 * RATE) else -1
            elif not awake and maybe_wake(head):
                called, order = split_wake(self.eng.transcribe(seg))
                skip = -1
                if not called:
                    return
        if not called and not awake:
            return
        if during_speech:
            # Mientras Corvy habla solo se atiende "Corvy" o "Corvy, para" (evita que se responda a sí mismo).
            if called:
                order = order or (self.eng.transcribe(seg, skip) if skip > 0 else "")
                if not order or STOP_RE.match(order):
                    self.mouth.stop()
                    if order:
                        emit({"event": "state", "state": "idle"})
                    else:
                        self.arm(float(self.cfg.get("followUp", 8)))
            return
        if skip >= 0:
            emit({"event": "state", "state": "transcribing"})
            order = split_wake(self.eng.transcribe(seg, skip), self.aliases)[1]
        order = order[:1].upper() + order[1:]
        ms = int((time.time() - t0) * 1000)
        if NOISE_RE.match(order):
            if called:
                emit({"event": "wake", "score": score, "ms": ms})
                if self.cfg.get("chime", True):
                    self._chime("wake")
                self.arm(float(self.cfg.get("followUp", 8)))
            elif awake:
                emit({"event": "state", "state": "listening"})
            return
        self.awake_until = 0
        if STOP_RE.match(order):
            emit({"event": "stop"})
            emit({"event": "state", "state": "idle"})
            return
        emit({"event": "command", "text": order, "score": score, "ms": ms, "seconds": round(len(seg) / RATE, 1)})

    def _learn(self, seg):
        """Entrenamiento: di "Oye Corvy" 4 veces. Lo que el modelo escribió mal queda como otra forma válida de llamarlo."""
        text, _ = self.eng.listen(seg)
        words = plain(text)
        self.learn += 1
        hit = wake_end(text, self.aliases) >= 0
        # Solo formas de 2 o 3 palabras y parecidas a Corvy: una palabra común suelta lo despertaría a cada rato.
        if not hit and 2 <= len(words) <= 3 and maybe_wake(text) and tuple(words) not in self.aliases:
            self.aliases.append(tuple(words))
            hit = True
            with open(ALIAS_FILE, "w", encoding="utf-8") as fh:
                json.dump(self.aliases, fh, ensure_ascii=False)
        emit({"event": "learn", "count": self.learn, "need": 4, "heard": text, "ok": hit, "done": self.learn >= 4})
        if self.learn >= 4:
            self.learn = None

    def _chime(self, kind):
        try:
            a, r = chime(kind)
            self.mouth.stop_flag.clear()
            self.mouth.play(a, r, self.cfg.get("speaker") or None)
        except Exception:
            pass

    def _finish_enroll(self):
        clips = np.stack(self.enroll)
        self.enroll = None
        mean = clips.mean(0)
        mean /= np.linalg.norm(mean)
        # Parecido de cada frase con el promedio de las demás: de ahí sale un umbral a la medida de tu voz y micrófono.
        own = []
        for i in range(len(clips)):
            m = np.delete(clips, i, 0).mean(0)
            own.append(float(clips[i] @ (m / np.linalg.norm(m))))
        thr = round(float(np.clip(min(own) - 0.15, 0.35, 0.6)), 2)
        if min(own) < 0.35:
            emit({"event": "enroll", "done": True, "ok": False,
                  "message": "Las frases no se parecen entre sí. Repite en un lugar más silencioso."})
            return
        os.makedirs(DATA, exist_ok=True)
        np.save(PRINT_FILE, mean)
        self.owner = mean
        emit({"event": "enroll", "done": True, "ok": True, "threshold": thr, "similarity": round(min(own), 2)})


def devices():
    import sounddevice as sd
    seen, mics = set(), []
    for i, d in enumerate(sd.query_devices()):
        if d["max_input_channels"] > 0 and sd.query_hostapis(d["hostapi"])["name"] == "MME" and d["name"] not in seen:
            seen.add(d["name"])
            mics.append({"id": d["name"], "name": d["name"]})
    return mics[1:] if len(mics) > 1 else mics  # el primero es el "asignador" genérico


def main():
    for s in (sys.stdin, sys.stdout):
        s.reconfigure(encoding="utf-8")
    cfg = {}
    eng = Engines()
    mouth = Mouth(eng)
    ears = Ears(eng, mouth, cfg)
    ears.start()
    jobs = queue.Queue()

    def handle(m):
        cmd = m.get("cmd")
        if cmd == "transcribe":
            t0 = time.time()
            audio = read_audio(m["path"], m.get("ffmpeg"))
            if m.get("skip") is None:
                text = eng.transcribe_long(audio)
            else:
                text = split_wake(eng.transcribe(audio, float(m["skip"])))[1]
                text = text[:1].upper() + text[1:]
            return {"text": text, "seconds": round(len(audio) / RATE, 1), "ms": int((time.time() - t0) * 1000)}
        if cmd == "synth":
            a = []
            rate = 22050
            for p in sentences(for_speech(m["text"])):
                x, rate = eng.synth(p, m.get("voice") or cfg.get("voice"), float(m.get("speed") or cfg.get("speed") or 1))
                a += [x, np.zeros(rate // 8, np.float32)]
            if not a:
                raise RuntimeError("No hay texto para leer")
            with wave.open(m["out"], "wb") as w:
                w.setparams((1, 2, rate, 0, "NONE", ""))
                w.writeframes((np.concatenate(a) * 32767).astype(np.int16).tobytes())
            return {"path": m["out"]}
        if cmd == "hear":  # diagnóstico: procesa un archivo como si lo hubiera captado el micrófono
            ears.heard.put((read_audio(m["path"], m.get("ffmpeg")), False))
            return {}
        if cmd == "warm":
            eng.listen(np.zeros(RATE, np.float32))
            eng.transcribe(np.zeros(RATE, np.float32))
            eng.synth("Listo, aquí estoy.", cfg.get("voice"), float(cfg.get("speed") or 1), cache=False)
            return {}
        raise RuntimeError(f"Comando desconocido: {cmd}")

    def reply(m, fn):
        try:
            emit({"id": m.get("id"), "ok": True, **(fn(m) or {})})
        except Exception as e:
            emit({"id": m.get("id"), "ok": False, "error": str(e)})

    def worker():
        while True:
            reply(*jobs.get())
    threading.Thread(target=worker, daemon=True).start()
    emit({"event": "ready", "owner": ears.owner is not None})

    def quick(m):
        cmd = m["cmd"]
        if cmd == "config":
            mic = cfg.get("mic")
            cfg.update(m.get("config") or {})
            if cfg.get("mic") != mic:
                ears.reopen = True
        elif cmd == "listen":
            (ears.on.set if m.get("on") else ears.on.clear)()
        elif cmd == "arm":
            ears.arm(float(m.get("seconds") or cfg.get("followUp", 8)))
        elif cmd == "stop_speak":
            mouth.stop()
        elif cmd == "devices":
            return {"mics": devices()}
        elif cmd == "status":
            return {"listening": ears.on.is_set(), "owner": ears.owner is not None, "level": round(ears.level, 4)}
        elif cmd == "enroll":
            ears.enroll = [] if m.get("on", True) else None
        elif cmd == "learn":
            ears.learn = 0 if m.get("on", True) else None
        elif cmd == "forget":
            if os.path.exists(PRINT_FILE):
                os.remove(PRINT_FILE)
            ears.owner = None
        return {}

    def speak(m):
        done = mouth.say(m["text"], m.get("voice") or cfg.get("voice"), float(m.get("speed") or cfg.get("speed") or 1),
                         cfg.get("speaker") or None)
        if done and m.get("followUp") and ears.on.is_set():
            ears.arm(float(m["followUp"]))
        else:
            emit({"event": "state", "state": "idle"})
        return {"finished": done}

    for line in sys.stdin:
        try:
            m = json.loads(line)
        except ValueError:
            continue
        cmd = m.get("cmd")
        if cmd in ("transcribe", "synth", "warm", "hear"):
            jobs.put((m, handle))
        elif cmd == "speak":
            threading.Thread(target=reply, args=(m, speak), daemon=True).start()
        elif cmd == "quit":
            break
        else:
            reply(m, quick)
    os._exit(0)  # Corvy cerró la tubería: sin él, este proceso no debe quedar escuchando


def self_test():
    assert split_wake("Oye Corby, ¿qué hora es?") == (True, "Qué hora es?")
    assert split_wake("Corvy, abre Spotify.") == (True, "Abre Spotify")
    assert split_wake("Corvi") == (True, "")
    for t in ("Compré un Corvette rojo", "La curva es peligrosa", "Corbatas baratas", "Le dije a Corvy que no", "Oye, corre",
              "oye, corde, que llegamos tarde", "Hoy corrí cinco kilómetros"):
        assert split_wake(t)[0] is False, t
    assert split_wake("Корбі, sube el volumen.") == (True, "Sube el volumen")
    assert split_wake("Oye, corri, abre Word", [("oye", "corri")]) == (True, "Abre Word")
    assert maybe_wake("Oye, Corri") and not maybe_wake("La casa es grande")
    assert STOP_RE.match("Cállate.") and not STOP_RE.match("Para la música")
    assert NOISE_RE.match("Eh... mmm") and NOISE_RE.match("") and not NOISE_RE.match("Sí")
    assert for_speech("**Listo**, mira https://a.cl/x") == "Listo, mira el enlace"
    assert for_speech("Son las 15:05.") == "Son las 15 y 5."
    assert all(len(s) <= 220 for s in sentences("palabra " * 200))
    print("OK voice_worker.py")


if __name__ == "__main__":
    self_test() if "--test" in sys.argv else main()
