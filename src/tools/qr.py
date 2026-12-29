"""Corvy — Código QR que se comprueba leyéndolo de vuelta. Lo llama qr.js: qr.py texto salida color"""
import json
import os
import sys
import tempfile

import cv2
import numpy as np
import segno

text, out, dark = sys.argv[1:4]
code = segno.make(text, error="m", micro=False)
side = code.symbol_size(border=4)[0]
scale = max(8, -(-1200 // side))
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
code.save(out, scale=scale, border=4, dark=dark, light="white")
with tempfile.TemporaryDirectory() as t:
    probe = os.path.join(t, "qr.png")
    code.save(probe, scale=10, border=4, dark=dark, light="white")
    img = cv2.imdecode(np.fromfile(probe, dtype=np.uint8), cv2.IMREAD_COLOR)
    read = cv2.QRCodeDetector().detectAndDecode(img)[0]
if read != text:
    raise SystemExit("El QR no se pudo leer de vuelta: usa un color más oscuro o un texto más corto.")
print(json.dumps({"archivo": os.path.abspath(out), "lado_px": side * scale, "leido": read}, ensure_ascii=False))
