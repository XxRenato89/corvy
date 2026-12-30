"""Corvy — Quita el fondo de una foto con un modelo local. Lo llama cutout.js: cutout.py modelo entrada salida fondo recortar"""
import json
import sys

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

model, src, out, background, trim, solid = sys.argv[1:7]
raw = ImageOps.exif_transpose(Image.open(src))
ready = raw.convert("RGBA").getchannel("A") if "A" in raw.getbands() or "transparency" in raw.info else None
ready = ready if ready is not None and ready.getextrema()[0] < 40 else None
img = raw.convert("RGB")
x = np.asarray(img.resize((1024, 1024), Image.Resampling.LANCZOS), dtype=np.float32)
x = (x / max(float(x.max()), 1e-6) - 0.5).transpose(2, 0, 1)[None]
opts = ort.SessionOptions()
opts.intra_op_num_threads = 4
session = ort.InferenceSession(model, opts, providers=["CPUExecutionProvider"])
pred = np.squeeze(session.run(None, {session.get_inputs()[0].name: x})[0][:, 0])
pred = (pred - pred.min()) / max(float(pred.max() - pred.min()), 1e-6)
subject = float((pred > 0.5).mean())
doubt = float(((pred > 0.15) & (pred < 0.6)).mean()) / max(subject, 1e-6)
# El modelo deja zonas interiores a medias (una cola, un mango): se afirman, conservando el borde suave.
mask = Image.fromarray((np.clip((pred - 0.12) / 0.38, 0, 1) * 255).astype("uint8")).resize(img.size, Image.Resampling.LANCZOS)


def plain_background(image):
    """Si todo el borde es un color parejo o un degradado suave, el fondo se calcula. Devuelve la máscara o None."""
    a = np.asarray(image, dtype=np.float32)
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xx, yy = xx / w, yy / h
    terms = np.stack([np.ones_like(xx), xx, yy, xx * yy, xx**2, yy**2], -1)
    ring = np.zeros((h, w), bool)
    m = max(2, min(h, w) // 40)
    ring[:m] = ring[-m:] = True
    ring[:, :m] = ring[:, -m:] = True
    coef = np.linalg.lstsq(terms[ring], a[ring], rcond=None)[0]
    dist = np.abs(a - terms @ coef).max(-1)
    if np.percentile(dist[ring], 98) > 9:
        return None
    return Image.fromarray((np.clip((dist - 14) / 20, 0, 1) * 255).astype("uint8"))


# Dibujos, logos y fondos de estudio: si el modelo duda y el fondo es parejo, manda el fondo.
plain = plain_background(img) if doubt > 0.2 or subject < 0.01 else None
if plain is not None:
    mask, doubt = plain, 0.0
if ready is not None:
    # Ya venía sin fondo: se respeta su recorte.
    mask, doubt, plain = ready, 0.0, None
if solid == "1":
    # Objeto macizo: un hueco interior (una etiqueta blanca) es parte de él.
    pad = Image.new("L", (img.width + 2, img.height + 2), 0)
    pad.paste(mask.point(lambda v: 255 if v > 128 else 0), (1, 1))
    ImageDraw.floodfill(pad, (0, 0), 128)
    hole = pad.crop((1, 1, img.width + 1, img.height + 1)).point(lambda v: 255 if v == 0 else 0).filter(ImageFilter.MaxFilter(9))
    mask = ImageChops.lighter(mask, hole)
result = img.convert("RGBA")
result.putalpha(mask)
box = mask.point(lambda v: 255 if v > 20 else 0).getbbox()
if trim == "1" and box:
    result = result.crop(box)
if background:
    try:
        base = Image.new("RGBA", result.size, background)
    except ValueError:
        base = ImageOps.fit(Image.open(background).convert("RGBA"), result.size)
    base.alpha_composite(result)
    result = base.convert("RGB")
result.save(out)
a = np.asarray(mask)
print(json.dumps({"ancho": result.width, "alto": result.height, "sujeto_pct": round(float((a > 127).mean() * 100), 1), "dudoso_pct": round(doubt * 100), "metodo": "fondo parejo" if plain is not None else "modelo"}))
