import os
import sys
import wave
import json
import time
import numpy as np

# Palabras que Whisper debe reconocer: base genérica + las de data/vocabulario.json (propias de cada usuario, no se versionan).
BASE_TERMS = ["Corvy", "corvyOS", "Tailscale", "GitHub", "Vercel", "Supabase", "API", "Expo", "Claude", "Gemini", "WhatsApp", "Gmail", "Discord", "commit", "push"]


def load_terms():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "vocabulario.json")
    try:
        with open(path, encoding="utf-8") as f:
            extra = [str(e.get("term", "")).strip() for e in json.load(f) if isinstance(e, dict)]
    except (OSError, ValueError):
        extra = []
    seen, out = set(), []
    for term in BASE_TERMS + extra:
        if term and term.lower() not in seen:
            seen.add(term.lower())
            out.append(term)
    return out[:60]


PROMPT = ", ".join(load_terms()) + "."

def transcribe(audio, total_sec, cpu_threads):
    from faster_whisper import BatchedInferencePipeline, WhisperModel

    model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=cpu_threads)
    # Notas cortas (<60 s): beam_size=3 mejora notablemente la precisión en español técnico/chileno con mínima latencia.
    short_clip = total_sec <= 60
    if short_clip:
        segments, _ = model.transcribe(
            audio,
            language="es",
            beam_size=3,
            best_of=3,
            temperature=0.0,
            condition_on_previous_text=True,
            without_timestamps=False,
            initial_prompt=PROMPT,
            vad_filter=True,
            vad_parameters=dict(min_silence_duration_ms=350, speech_pad_ms=250)
        )
    else:
        # Reuniones largas: por lotes (1,7x más rápido en Xeon sin AVX2) y un solo modelo en RAM.
        segments, _ = BatchedInferencePipeline(model=model).transcribe(
            audio,
            batch_size=max(2, cpu_threads),
            language="es",
            beam_size=2,
            without_timestamps=False,
            initial_prompt=PROMPT,
            vad_filter=True,
            vad_parameters=dict(min_silence_duration_ms=450)
        )

    results = []
    last_pct = 0
    for s in segments:
        text = s.text.strip()
        if text:
            results.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": text})
        pct = min(99, int(s.end * 100 / max(total_sec, 1)))
        if pct > last_pct:
            last_pct = pct
            print(f"AVANCE chunk=1/1 pct={pct}", flush=True)
    print("AVANCE chunk=1/1 pct=100", flush=True)
    print(f"PROGRESS chunk=1 segments={len(results)}", flush=True)
    return results

def collapse_loops(segments, min_run=3):
    """Whisper a veces repite la misma frase en bucle: 3 o más líneas idénticas seguidas quedan en una."""
    out = []
    i = 0
    while i < len(segments):
        key = segments[i]["text"].strip().lower()
        j = i
        while j + 1 < len(segments) and segments[j + 1]["text"].strip().lower() == key:
            j += 1
        if j - i + 1 >= min_run:
            out.append({**segments[i], "end": segments[j]["end"]})
        else:
            out.extend(segments[i:j + 1])
        i = j + 1
    return out

def self_test():
    seg = lambda a, b, t: {"start": a, "end": b, "text": t}
    assert collapse_loops([seg(0, 1, "Hola"), seg(1, 2, "hola"), seg(2, 3, "Chao")]) == [seg(0, 1, "Hola"), seg(1, 2, "hola"), seg(2, 3, "Chao")]
    assert collapse_loops([seg(0, 1, "Sí"), seg(1, 2, "sí"), seg(2, 3, "SÍ"), seg(3, 4, "Fin")]) == [seg(0, 3, "Sí"), seg(3, 4, "Fin")]
    assert collapse_loops([]) == []
    print("OK transcribe-meeting.py")

def main():
    if sys.argv[1:] == ["--test"]:
        return self_test()
    if len(sys.argv) < 3:
        print("Usage: transcribe-meeting.py <input.wav> <output.txt> [output.json] [max_threads]", file=sys.stderr)
        sys.exit(1)

    wav_path = sys.argv[1]
    out_txt = sys.argv[2]
    out_json = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
    max_threads = int(sys.argv[4]) if len(sys.argv) > 4 else 4

    try:
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.WinDLL("kernel32")
        # Sin estos tipos, el handle -1 se trunca en 64 bits y la llamada falla en silencio.
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.SetPriorityClass.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000) # BELOW_NORMAL_PRIORITY_CLASS
    except Exception:
        pass

    with wave.open(wav_path, "rb") as wf:
        n_frames = wf.getnframes()
        framerate = wf.getframerate()
        raw = wf.readframes(n_frames)

    total_sec = n_frames / float(framerate) if framerate > 0 else 0.0
    # 1 = nota de voz corta, que puede usar 4 hilos sin saturar.
    cpu_threads = max_threads if max_threads > 1 else 4

    all_segments = []
    if raw:
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        all_segments = transcribe(audio, total_sec, cpu_threads)

    all_segments = collapse_loops(sorted(all_segments, key=lambda x: x["start"]))

    os.makedirs(os.path.dirname(os.path.abspath(out_txt)), exist_ok=True)
    with open(out_txt, "w", encoding="utf-8") as f_txt:
        f_txt.write("TRANSCRIPCIÓN DE REUNIÓN\n")
        f_txt.write(f"Fecha: {time.strftime('%Y-%m-%d %H:%M')}\n")
        f_txt.write(f"Duración: {int(total_sec // 60)} min {int(total_sec % 60)} s\n")
        f_txt.write("=" * 70 + "\n\n")
        if not all_segments:
            f_txt.write("(No se detectó voz hablada en la grabación)\n")
        else:
            for s in all_segments:
                s_min, s_sec = int(s["start"] // 60), int(s["start"] % 60)
                e_min, e_sec = int(s["end"] // 60), int(s["end"] % 60)
                f_txt.write(f"[{s_min:02d}:{s_sec:02d} - {e_min:02d}:{e_sec:02d}] {s['text']}\n")

    if out_json:
        os.makedirs(os.path.dirname(os.path.abspath(out_json)), exist_ok=True)
        with open(out_json, "w", encoding="utf-8") as f_json:
            json.dump({
                "durationSec": round(total_sec, 1),
                "segments": all_segments
            }, f_json, ensure_ascii=False, indent=2)

    print(f"DONE segments={len(all_segments)} duration={total_sec:.1f}", flush=True)

if __name__ == "__main__":
    main()
