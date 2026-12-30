"""Corvy — Música y efectos de las caricaturas, compuestos aquí mismo: no tienen derechos de nadie. Lo llama toon.js.
  sound.py <plan.json> <musica.wav> <efectos.wav> <voz.wav>
Cada escena toca su ritmo y cada globo suena como un instrumento que "habla"."""
import json
import sys
import wave

import numpy as np

SR = 48000
rng = np.random.default_rng(11)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
axis = lambda d: np.arange(int(d * SR)) / SR


def noise(d, smooth=1):
    n = rng.standard_normal(int(d * SR) + smooth)
    return np.convolve(n, np.ones(smooth) / smooth, "valid")[: int(d * SR)]


def bright(x):
    return np.diff(x, prepend=0)


# ---------- instrumentos ----------
def uke(m, d=.5):
    """Cuerda pulsada corta."""
    t, f = axis(d), hz(m)
    y = sum(np.sin(2 * np.pi * f * k * t * (1 + .0004 * k * k)) * np.exp(-t * (5 + 3.2 * k)) / k ** 1.05 for k in range(1, 8))
    return y * np.minimum(1, t * 900) * .55


def clarinet(m, d=.4):
    t, f = axis(d), hz(m)
    p = 2 * np.pi * f * t + .05 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t * 4) * 6
    y = np.sin(p) + .42 * np.sin(3 * p) + .2 * np.sin(5 * p) + .08 * np.sin(7 * p)
    return y * np.minimum(1, t * 45) * np.minimum(1, (d - t) * 22) * .4


def contrabass(m, d=.34):
    t, f = axis(d), hz(m)
    return (np.sin(2 * np.pi * f * t) + .5 * np.sin(4 * np.pi * f * t) * np.exp(-t * 9) + .2 * np.sin(6 * np.pi * f * t) * np.exp(-t * 16)) * np.exp(-t * 6) * np.minimum(1, t * 300) * np.minimum(1, (d - t) * 60)


def glock(m, d=1.3):
    t, f = axis(d), hz(m)
    return (np.sin(2 * np.pi * f * t) + .35 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 6) + .12 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 14)) * np.exp(-t * 3.4) * np.minimum(1, t * 700) * .5


def soft_pad(m, d):
    t, f = axis(d), hz(m)
    return sum(np.sin(2 * np.pi * f * k * t + p) / k ** 1.7 for k, p in ((1, 0), (1.004, 1), (2, 2), (3, .4))) * np.minimum(1, t / .3) * np.minimum(1, (d - t) / .3)


kick = lambda: (lambda t: np.sin(2 * np.pi * (48 * t + 8 * (1 - np.exp(-t * 34)))) * np.exp(-t * 13))(axis(.28))
brush = lambda d=.13, g=1.: bright(noise(d, 6)) * np.exp(-axis(d) * 24) * g * .55
clap = lambda: noise(.16, 4) * np.exp(-axis(.16) * 28) * .55
hat = lambda: bright(noise(.05, 2)) * np.exp(-axis(.05) * 90) * .16


# ---------- efectos ----------
def pop(f=520, d=.13):
    t = axis(d)
    return np.sin(2 * np.pi * (f * t + f * 1.6 * t * t / d)) * np.exp(-t * 26) * np.minimum(1, t * 900)


def whoosh(d=.42):
    t = axis(d)
    return np.convolve(noise(d, 9), np.ones(24) / 24, "same") * np.sin(np.pi * t / d) ** 2.4 * 3


def talk(syllables, f0):
    """Voz de caricatura: un instrumento con sordina que toca las sílabas del plan, las mismas que mueven la boca."""
    first = syllables[0][0]
    y = np.zeros(int((syllables[-1][0] + syllables[-1][1] - first + .1) * SR))
    for k, (at, long) in enumerate(syllables):
        t = axis(long)
        f = f0 * (1 + .22 * np.sin(k * 1.7) + .1 * rng.standard_normal()) * (1 + .5 * t)
        p = 2 * np.pi * np.cumsum(f) / SR
        wah = .35 + .65 * np.sin(np.pi * t / long)
        v = (np.sin(p) + .75 * wah * np.sin(2 * p) + .55 * wah * np.sin(3 * p) + .3 * wah ** 2 * np.sin(4 * p) + .16 * np.sin(6 * p)) * np.sin(np.pi * t / long) ** .7
        i = int((at - first) * SR)
        y[i:i + len(v)] += v[: len(y) - i]
    return y * .36


def boing(d=.5):
    t = axis(d)
    return np.sin(2 * np.pi * (190 * t + 120 * t * t + 5 * np.sin(2 * np.pi * 13 * t) * np.exp(-t * 4))) * np.exp(-t * 6) * .8


def chime():
    y = np.zeros(int(1.3 * SR))
    for i, m in enumerate((79, 84, 88)):
        v, a = glock(m, 1.), int(i * .07 * SR)
        y[a:a + len(v)] += v
    return y


def crash():
    t = axis(1.2)
    return np.tanh(3 * noise(1.2, 4) * np.exp(-t * 5)) * .9 + np.sin(2 * np.pi * (60 * t - 14 * t * t)) * np.exp(-t * 6)


def skid():
    t = axis(.55)
    return (np.sin(2 * np.pi * (1150 * t + 9 * np.sin(2 * np.pi * 31 * t))) + .6 * np.sin(2 * np.pi * 1720 * t)) * np.sin(np.pi * t / .55) ** .6 * .28 + noise(.55, 2) * np.exp(-t * 4) * .12


def snore():
    t = axis(1.5)
    up = np.sin(np.pi * np.minimum(1, t / .8)) ** 2 * (np.sign(np.sin(2 * np.pi * 27 * t)) * .5 + .5) * noise(1.5, 12) * 2.2
    f = 2 * np.pi * np.cumsum(np.interp(t, [0, .85, 1.5], [900, 900, 560])) / SR
    return up + np.where(t > .85, np.sin(f) * np.sin(np.pi * np.clip((t - .85) / .6, 0, 1)) ** 2 * .22, 0)


def munch():
    return noise(.12, 7) * np.exp(-axis(.12) * 32) * 1.1


def horn():
    t = axis(.14)
    return sum(np.sign(np.sin(2 * np.pi * f * t)) for f in (415, 523)) * np.minimum(1, t * 200) * np.minimum(1, (.14 - t) * 90) * .22


def paper():
    y = np.zeros(int(1.1 * SR))
    for _ in range(26):
        v, i = noise(.03, 4) * np.exp(-axis(.03) * 120), int(rng.random() ** 1.6 * SR)
        y[i:i + len(v)] += v[: len(y) - i]
    t = axis(.2)
    y[: len(t)] += noise(.2, 3) * np.exp(-t * 30) * 1.6
    return y * .8


class Track:
    def __init__(self, seconds):
        self.n = int(seconds * SR)
        self.x = np.zeros((self.n + 3 * SR, 2))

    def add(self, at, y, gain=1., pan=0.):
        i = max(0, int(at * SR))
        if i >= self.n:
            return
        y = y[: len(self.x) - i]
        self.x[i:i + len(y), 0] += y * gain * (1 - max(0, pan))
        self.x[i:i + len(y), 1] += y * gain * (1 + min(0, pan))


# acordes: bajo y notas; melodía por compás: (pulso, nota)
F = [(41, (57, 60, 65, 69)), (38, (57, 62, 65, 69)), (43, (55, 58, 62, 67)), (36, (55, 58, 60, 64))]
D = [(38, (57, 62, 65, 69)), (43, (55, 58, 62, 67)), (45, (57, 61, 64, 67)), (38, (57, 62, 65, 69))]
M1 = [[(0, 77), (.5, 81), (1, 84), (1.5, 81), (2.5, 77)], [(0, 74), (1, 77), (2, 81), (3, 77)], [(0, 79), (.5, 82), (1, 86), (2, 82)], [(0, 84), (.5, 82), (1, 79), (2, 76), (3, 79)]]
M2 = [[(0, 74), (.5, 77), (1, 74), (2, 69)], [(0, 79), (1, 74), (2, 70)], [(0, 76), (.5, 73), (1, 69), (2, 73)], [(0, 74), (2, 69), (3, 74)]]
# pulso por minuto, acordes, melodía, instrumento, batería, volumen
TUNES = {"swing": (134, F, M1, "clarinet", 1, 1.), "happy": (126, F, M1, "glock", 1, .95), "party": (126, F, M1, "clarinet", 2, 1.05), "tense": (138, D, M2, "clarinet", 1, .95), "lullaby": (84, D, M2, "glock", 0, .75)}


def section(tr, a, b, tune, first, key):
    bpm, chords, melody, lead, drums, level = TUNES[tune]
    q = 60 / bpm
    k = first
    at = a
    while at < b - .1:
        root, notes = chords[k % 4]
        for beat in range(4):
            now = at + beat * q
            if now >= b - .12:
                break
            tr.add(now, contrabass(root + key + (7 if beat % 2 else 0) - (0 if root > 40 else 0), min(.34, q)), .62 * level)
            if drums:
                if beat % 2:
                    for i, m in enumerate(notes):
                        tr.add(now + i * .008, uke(m + key, .3), .24 * level, -.3)
                    tr.add(now, brush() if drums == 1 else clap(), .5 * level, .15)
                elif drums == 2 or beat == 0:
                    tr.add(now, kick(), .7 * level)
                if drums == 2:
                    tr.add(now, kick(), .3 * level)
                tr.add(now + q * .66, uke(notes[(beat + 1) % 4] + key, .22), .22 * level, .3)
                tr.add(now + q * .66, hat(), .5 * level, .3)
            else:
                tr.add(now, glock(notes[beat % 4] + 12 + key, 1.), .16 * level, .3)
        for i, m in enumerate(notes[:3]):
            d = min(4 * q, b - at)
            if d > .7:
                tr.add(at, soft_pad(m + key, d), (.05 if drums else .1) * level, (-.4, 0, .4)[i])
        notes_ = melody[k % 4]
        for i, (when, m) in enumerate(notes_):
            now = at + (when + (.16 if when % 1 else 0)) * q
            if now >= b - .15:
                break
            long = ((notes_[i + 1][0] if i + 1 < len(notes_) else 4) - when) * q * .9
            tr.add(now, clarinet(m + key - 12, min(long, .55, b - now)) if lead == "clarinet" else glock(m + key, 1.), (.3 if lead == "clarinet" else .34) * level, .12)
        at += 4 * q
        k += 1


def compose(plan):
    music, fx = Track(plan["total"]), Track(plan["total"])
    pitch = {name: 170 + 23 * (sum(map(ord, name)) % 9) for name in plan["cast"]}
    for i, s in enumerate(plan["scenes"]):
        a, b = s["a"], s["b"]
        if plan["music"] and s["music"] != "none":
            section(music, a + (.1 if i else 0), b, s["music"], i, (0, 0, 3, -2, 2, -3, 0)[i % 7])
        if i:
            fx.add(a - .16, whoosh(), .34)
        if s.get("label"):
            fx.add(a + .13, pop(420), .5)
        if s.get("title"):
            for k in range(len(s["title"])):
                fx.add(a + .06 + .09 * k, pop(380 + 120 * k), .5)
        if s.get("parade"):
            n = int(np.ceil((b - a) / .55))
            for k in range(1, n):
                fx.add(a + k * (b - a) / n, pop(480 + 60 * k), .45, -.3)
        for k in range(len(s["people"])):
            fx.add(a + .06 + .08 * k, boing(.4), .16, -.4 + .2 * k)
        for p in s["panel"]:
            fx.add(a + p["at"] + .04, pop(620) if p["at"] else whoosh(.5), .4)
            if p.get("stamp"):
                fx.add(a + p["at"] + .1, kick(), 1.1)
        for x in s["bubbles"]:
            who = x["who"]
            track = s["people"][who] if isinstance(who, int) else s[who]
            f = pitch.get(track[0]["who"], 230)
            side = .3 if who == "right" else -.25
            fx.add(a + x["at"], pop(560), .3, side)
            if x["syllables"]:
                fx.add(a + x["syllables"][0][0], talk(x["syllables"], f * (1.3 if x["shout"] else 1)), .75 if x["shout"] else .55, side)
        for x in s["captions"]:
            fx.add(a + x["at"], chime(), .26)
        for e in s["effects"]:
            t0, t1, kind = a + e["at"], a + e["until"], e["kind"]
            if kind == "shake" and not any(o["kind"] == "burst" and o["at"] == e["at"] for o in s["effects"]):
                fx.add(t0, skid(), .6)
            if kind == "burst":
                fx.add(t0, crash(), .8)
            if kind == "zzz":
                for k in range(int((t1 - t0) / 1.6) + 1):
                    if t0 + .2 + k * 1.6 < t1 - .6:
                        fx.add(t0 + .2 + k * 1.6, snore(), .34, -.3)
            if kind == "crumbs":
                for k in range(int((t1 - t0) / .24)):
                    fx.add(t0 + k * .24, munch(), .16 + .1 * (k % 3 == 0), -.2)
            if kind == "sparkles":
                fx.add(t0 + .2, chime(), .4)
            if kind == "disco":
                for k in range(1, int((t1 - t0) / 1.25) + 1):
                    fx.add(t0 + 1.25 * k, whoosh(.25), .3)
    e = plan.get("ending")
    if e:
        a, b = e["hookAt"], e["logoAt"]
        fx.add(a - .1, whoosh(.55), .6)
        for i in range(len(e["hook"])):
            fx.add(a + .22 + .36 * i, pop(330 + 90 * i), .5)
        if plan["music"]:
            section(music, a + .1, b - .15, "happy", 0, 0)
            section(music, b + .02, e["end"] - 1.25, "swing", 0, 0)
            for i, m in enumerate((65, 69, 72, 77, 81)):
                music.add(e["end"] - 1.2 + i * .035, uke(m, 1.1), .34)
                music.add(e["end"] - 1.2 + i * .035, glock(m + 12, 1.1), .14)
            music.add(e["end"] - 1.2, contrabass(41, .9), .8)
        fx.add(b - .3, whoosh(.5), .55)
        fx.add(b + .12, chime(), .5)
        fx.add(b + .35, paper(), .7)
        fx.add(e["end"] - 2, pop(620), .5)
        fx.add(e["end"] - 1.7, whoosh(.6), .22)
        for d in (.95, .75):
            fx.add(e["end"] - d, horn(), .5, .2)
    return music, fx


def spoken(plan):
    """Cada frase en su muestra exacta: sin el silencio del comienzo y todas al mismo volumen."""
    tr = Track(plan["total"])
    for s in plan["speech"]:
        with wave.open(s["wav"]) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2") / 32768
        loud = np.flatnonzero(np.abs(x) > .06 * (np.abs(x).max() or 1))
        if not len(loud):
            raise SystemExit("Una frase de la voz quedó en silencio.")
        x = x[max(0, loud[0] - int(.012 * SR)): loud[-1] + int(.12 * SR)]
        active = x[np.abs(x) > .02]
        x = np.tanh(x * .16 / (np.sqrt(np.mean(active ** 2)) or 1))
        x[: int(.004 * SR)] *= np.linspace(0, 1, int(.004 * SR))
        tr.add(s["at"], x)
    return tr.x[: tr.n]


def room(x, wet):
    """Un poco de sala para que no suene seco."""
    out = x.copy()
    for k, (d, g) in enumerate(((.031, .5), (.047, .4), (.071, .3), (.103, .2))):
        n = int(d * SR)
        out[n:] += x[:-n, ::-1 if k % 2 else 1] * g * wet
    return out


def write(x, file):
    with wave.open(file, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def save(track, file, level, wet):
    x = room(track.x, wet)[: track.n]
    rms = np.sqrt(np.mean(x ** 2)) or 1
    x = np.tanh(x * min(level / rms, 6)) * .92
    f = int(.35 * SR)
    x[-f:] *= np.linspace(1, 0, f)[:, None]
    write(x, file)


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        plan = json.load(f)
    music, fx = compose(plan)
    save(music, sys.argv[2], .11, .5)
    save(fx, sys.argv[3], .075, .35)
    write(spoken(plan), sys.argv[4])
