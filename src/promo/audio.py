"""Corvy — Voz y música de los videos promocionales. Lo llama promo.js.
  audio.py voice <trabajo.json>   [{ text, voice, rate, out }] -> mp3 y un .json con el tiempo de cada palabra
  audio.py music <estilo> <segundos> <salida.wav> <transiciones: 3.1,6.2>
La música se compone aquí mismo: no tiene derechos de nadie."""
import json
import sys
import wave

import numpy as np

SR = 44100


def voice(path):
    import asyncio
    import edge_tts

    async def one(j):
        words, audio = [], b""
        async for c in edge_tts.Communicate(j["text"], j["voice"], rate=j["rate"], boundary="WordBoundary").stream():
            if c["type"] == "audio":
                audio += c["data"]
            elif c["type"] == "WordBoundary":
                words.append([round(c["offset"] / 1e7, 3), round((c["offset"] + c["duration"]) / 1e7, 3), c["text"]])
        if not audio or not words:
            raise RuntimeError("La voz no respondió.")
        with open(j["out"] + ".mp3", "wb") as f:
            f.write(audio)
        with open(j["out"] + ".json", "w", encoding="utf-8") as f:
            json.dump(words, f, ensure_ascii=False)

    async def everything(jobs):
        gate = asyncio.Semaphore(4)

        async def guarded(j):
            async with gate:
                await one(j)
        await asyncio.gather(*(guarded(j) for j in jobs))

    with open(path, encoding="utf-8") as f:
        asyncio.run(everything(json.load(f)))


hz = lambda midi: 440 * 2 ** ((midi - 69) / 12)

# pulso por minuto, acordes (nota grave y terceras), y qué instrumentos suenan
STYLES = {
    "upbeat": (112, [(48, (60, 64, 67)), (43, (59, 62, 67)), (45, (60, 64, 69)), (41, (60, 65, 69))], dict(kick=1.0, clap=0.5, hat=0.22, pluck=0.5, pad=0.22, bass=0.55)),
    "calm": (78, [(41, (60, 64, 69)), (45, (60, 64, 67)), (48, (59, 64, 67)), (43, (59, 62, 67))], dict(kick=0.0, clap=0.0, hat=0.05, pluck=0.42, pad=0.42, bass=0.3)),
    "epic": (92, [(45, (57, 60, 64)), (41, (57, 60, 65)), (48, (55, 60, 64)), (43, (55, 59, 62))], dict(kick=1.1, clap=0.35, hat=0.1, pluck=0.3, pad=0.55, bass=0.6)),
    "tech": (104, [(45, (57, 64, 67)), (45, (57, 64, 69)), (41, (57, 60, 67)), (43, (59, 62, 69))], dict(kick=0.9, clap=0.4, hat=0.26, pluck=0.42, pad=0.28, bass=0.65)),
}


def music(style, seconds, out, hits):
    bpm, chords, vol = STYLES[style]
    beat = 60 / bpm
    n = int(seconds * SR)
    mix = np.zeros((n + SR * 3, 2))
    rng = np.random.default_rng(7)

    def add(at, sig, gain=1.0, pan=0.0):
        i = int(at * SR)
        if gain <= 0 or i >= n:
            return
        sig = sig[: len(mix) - i]
        mix[i:i + len(sig), 0] += sig * gain * (1 - max(0, pan))
        mix[i:i + len(sig), 1] += sig * gain * (1 + min(0, pan))

    axis = lambda d: np.arange(int(d * SR)) / SR
    t = axis(0.32)
    kick = np.sin(2 * np.pi * (46 * t + 9 * (1 - np.exp(-t * 32)))) * np.exp(-t * 11)
    t = axis(0.2)
    clap = np.diff(rng.standard_normal(len(t) + 1)) * np.exp(-t * 26) * 0.5
    t = axis(0.06)
    hat = np.diff(rng.standard_normal(len(t) + 2), 2) * np.exp(-t * 75) * 0.3

    def pluck(f):
        t = axis(0.9)
        return (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) * np.exp(-t * 7) + 0.12 * np.sin(6 * np.pi * f * t) * np.exp(-t * 12)) * np.exp(-t * 5.5) * np.minimum(1, t * 250)

    def pad(f, d):
        t = axis(d + 0.4)
        env = np.minimum(1, t / 0.35) * np.minimum(1, (d + 0.4 - t) / 0.4)
        return sum(np.sin(2 * np.pi * f * k * t + p) / k ** 1.6 for k, p in ((1, 0), (1.004, 1), (2, 2), (2.99, 0.5))) * env

    def bass(f, d):
        t = axis(d)
        return np.tanh(1.6 * np.sin(2 * np.pi * f * t)) * np.minimum(1, t * 120) * np.exp(-t * 2.2) * np.minimum(1, (d - t) * 60)

    bar, k = beat * 4, 0
    while k * bar < seconds:
        at, (root, notes) = k * bar, chords[k % 4]
        for i, m in enumerate(notes):
            add(at, pad(hz(m), bar), vol["pad"] * 0.2, (-0.4, 0, 0.4)[i])
        arp = [*notes, notes[1] + 12, notes[2], notes[1], notes[0] + 12, notes[2]]
        for i, m in enumerate(arp):
            add(at + i * beat / 2, pluck(hz(m + 12)), vol["pluck"] * (0.3 if i % 2 else 0.4), 0.35 if i % 2 else -0.35)
        for b in range(4):
            add(at + b * beat, bass(hz(root - 12), beat * 0.9), vol["bass"] * 0.42)
            # El ritmo entra en el segundo compás, para que el inicio respire.
            if k:
                add(at + b * beat, kick, vol["kick"] * 0.6)
                if b % 2:
                    add(at + b * beat, clap, vol["clap"] * 0.4)
                add(at + (b + 0.5) * beat, hat, vol["hat"], 0.2)
        k += 1
    t = axis(0.7)
    noise = np.convolve(rng.standard_normal(len(t)), np.ones(14) / 14, "same")
    swoosh = noise * np.sin(np.pi * np.minimum(1, t / 0.7)) ** 3
    for h in hits:
        add(max(0, h - 0.3), swoosh, 0.75)
    mix = mix[:n]
    fade = int(min(1.6, seconds / 4) * SR)
    mix[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.5
    mix = np.tanh(mix / np.percentile(np.abs(mix), 99.7) * 0.9) * 0.8
    with wave.open(out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((mix * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    if sys.argv[1] == "voice":
        voice(sys.argv[2])
    else:
        music(sys.argv[2], float(sys.argv[3]), sys.argv[4], [float(x) for x in sys.argv[5].split(",") if x])
