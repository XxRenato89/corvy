"""Corvy — Descarga los modelos de voz a data/voice/models. Avanza con líneas JSON: {"pct":..,"step":".."}.
Uso: python voice_setup.py base | voz <id>"""
import json
import os
import sys
import tarfile
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("CORVY_VOICE_DIR") or os.path.join(HERE, "..", "..", "data", "voice")
MODELS = os.path.join(DATA, "models")
with open(os.path.join(HERE, "catalog.json"), encoding="utf-8") as f:
    CAT = json.load(f)


def say(**k):
    print(json.dumps(k, ensure_ascii=False), flush=True)


def download(url, dest, progress):
    tmp = dest + ".part"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "curl/8"}), timeout=60) as r, open(tmp, "wb") as out:
        total, got = int(r.headers.get("Content-Length") or 0), 0
        while True:
            b = r.read(1 << 18)
            if not b:
                break
            out.write(b)
            got += len(b)
            progress(got)
    if total and got != total:
        os.remove(tmp)
        raise RuntimeError("La descarga se cortó. Inténtalo de nuevo.")
    os.replace(tmp, dest)


def items_for(args):
    if args[:1] == ["voz"]:
        v = next((v for v in CAT["voices"] if v["id"] == args[1]), None)
        if not v:
            raise RuntimeError("Esa voz no existe")
        return [{**v, "url": "tts-models", "label": f"voz {v['name']}"}]
    first = CAT["voices"][0]
    return [{**CAT["vad"], "label": "detector de voz"}, {**CAT["speaker"], "label": "huella vocal"},
            {**CAT["wake"], "label": "escucha de Corvy"}, {**first, "url": "tts-models", "label": f"voz {first['name']}"},
            {**CAT["asr"], "label": "transcripción"}]


def main():
    os.makedirs(MODELS, exist_ok=True)
    todo = [i for i in items_for(sys.argv[1:]) if not os.path.exists(os.path.join(MODELS, i.get("folder") or i["file"]))]
    total = sum(i["mb"] for i in todo) or 1
    done, last = 0, -1
    for it in todo:
        def prog(got):
            nonlocal last
            pct = min(99, int((done + min(got / 1048576, it["mb"])) * 100 / total))
            if pct != last:
                last = pct
                say(pct=pct, step=f"Descargando {it['label']}")
        if it.get("file"):
            download(f"{CAT['base']}/{it['url']}/{it['file']}", os.path.join(MODELS, it["file"]), prog)
        else:
            tar = os.path.join(MODELS, it["folder"] + ".tar.bz2")
            download(f"{CAT['base']}/{it['url']}/{it['folder']}.tar.bz2", tar, prog)
            say(pct=max(0, last), step=f"Instalando {it['label']}")
            tmp = os.path.join(MODELS, ".tmp-" + it["folder"])
            with tarfile.open(tar) as t:
                t.extractall(tmp, filter="data")
            # Se mueve al final: una carpeta a medias nunca cuenta como instalada.
            os.replace(os.path.join(tmp, it["folder"]), os.path.join(MODELS, it["folder"]))
            os.rmdir(tmp)
            os.remove(tar)
        done += it["mb"]
    say(pct=100, step="Listo", done=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        say(error=str(e))
        sys.exit(1)
