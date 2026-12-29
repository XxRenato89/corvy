"""Corvy — Operaciones con PDF. Lo llama pdf.js; recibe un JSON con la operación e imprime un JSON."""
import json
import os
import sys

import pymupdf


def pages_of(text, total):
    """'1-3,5,-1' -> índices desde 0. Negativo cuenta desde el final; vacío es todo."""
    if not text:
        return list(range(total))
    out = []
    for part in str(text).split(","):
        part = part.strip()
        a, sep, b = (part, "", "") if part.startswith("-") else part.partition("-")
        first = int(a)
        last = int(b) if b else (total if sep else first)
        for n in range(first, last + 1):
            i = total + n if n < 0 else n - 1
            if not 0 <= i < total:
                raise SystemExit(f"La página {n} no existe: el archivo tiene {total}.")
            out.append(i)
    return out


def open_pdf(path, password=None):
    doc = pymupdf.open(path)
    if doc.needs_pass and not doc.authenticate(password or ""):
        raise SystemExit(f"{os.path.basename(path)} tiene contraseña" + (" y la indicada no sirve." if password else ": indícala con --password."))
    return doc


def number(doc):
    for i, page in enumerate(doc):
        r = page.rect
        page.insert_textbox(pymupdf.Rect(0, r.height - 34, r.width, r.height - 14) * page.derotation_matrix,
                            f"{i + 1} / {len(doc)}", fontsize=9, align=1, color=(0.35, 0.35, 0.35), rotate=page.rotation)


def save(doc, out, **kw):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    doc.save(out, garbage=4, deflate=True, **kw)


def summary(out, extra=None):
    doc = pymupdf.open(out)
    heads = [] if doc.needs_pass else [" ".join(p.get_text().split())[:60] for p in doc][:40]
    return {"archivo": os.path.abspath(out), "paginas": len(doc), "kb": round(os.path.getsize(out) / 1024), "inicio_de_cada_pagina": heads, **(extra or {})}


def join(o):
    out, skipped = pymupdf.open(), []
    for item in o["inputs"]:
        doc = open_pdf(item["file"], o.get("password"))
        for i in pages_of(item.get("pages"), len(doc)):
            if o.get("skip") and o["skip"].lower() in doc[i].get_text().lower():
                skipped.append(f"{os.path.basename(item['file'])} pág. {i + 1}")
                continue
            out.insert_pdf(doc, from_page=i, to_page=i)
    if not len(out):
        raise SystemExit("No quedó ninguna página.")
    if o.get("skip") and not skipped:
        raise SystemExit(f"Ninguna página dice «{o['skip']}» (si está escaneada no tiene texto: indica las páginas por número).")
    if o.get("number"):
        number(out)
    save(out, o["out"])
    return summary(o["out"], {"quitadas": skipped})


def edit(o):
    doc = open_pdf(o["input"], o.get("password"))
    if o.get("rotate"):
        for i in pages_of(o.get("pages"), len(doc)):
            doc[i].set_rotation((doc[i].rotation + int(o["rotate"])) % 360)
    if o.get("watermark"):
        for i in pages_of(o.get("pages"), len(doc)):
            page, text = doc[i], o["watermark"]
            r = page.rect
            size = min(90, r.width * 0.9 / max(1, pymupdf.get_text_length(text, "hebo", 1)))
            center = pymupdf.Point(r.width / 2, r.height / 2)
            start = pymupdf.Point(center.x - pymupdf.get_text_length(text, "hebo", size) / 2, center.y + size / 3)
            page.insert_text(start, text, fontsize=size, fontname="hebo", color=(0.6, 0.6, 0.6), fill_opacity=0.3, stroke_opacity=0.3, morph=(center, pymupdf.Matrix(45)))
    if o.get("image"):
        page = doc[pages_of(o.get("pages") or "-1", len(doc))[0]]
        x, y, w = (float(v) for v in str(o.get("at") or "60,85,25").split(","))
        pix = pymupdf.Pixmap(o["image"])
        width = page.rect.width * w / 100
        left, top = page.rect.width * x / 100, page.rect.height * y / 100
        page.insert_image(pymupdf.Rect(left, top, left + width, top + width * pix.height / pix.width), filename=o["image"])
    if o.get("number"):
        number(doc)
    if o.get("compress"):
        doc.rewrite_images(dpi_threshold=160, dpi_target=130, quality=70)
    kw = {}
    if o.get("lock"):
        kw = {"encryption": pymupdf.PDF_ENCRYPT_AES_256, "user_pw": o["lock"], "owner_pw": o["lock"]}
    elif o.get("unlock"):
        kw = {"encryption": pymupdf.PDF_ENCRYPT_NONE}
    save(doc, o["out"], **kw)
    return summary(o["out"], {"kb_antes": round(os.path.getsize(o["input"]) / 1024)})


def split(o):
    doc, files = open_pdf(o["input"], o.get("password")), []
    groups = [pages_of(g, len(doc)) for g in o["groups"]] if o.get("groups") else [[i] for i in range(len(doc))]
    stem = os.path.splitext(os.path.basename(o["input"]))[0]
    for n, group in enumerate(groups, 1):
        part = pymupdf.open()
        for i in group:
            part.insert_pdf(doc, from_page=i, to_page=i)
        files.append(os.path.join(os.path.abspath(o["out"]), f"{stem}-{n:02d}.pdf"))
        save(part, files[-1])
    return {"archivos": files}


def images(o):
    doc, files = open_pdf(o["input"], o.get("password")), []
    os.makedirs(o["out"], exist_ok=True)
    for i in pages_of(o.get("pages"), len(doc)):
        files.append(os.path.join(os.path.abspath(o["out"]), f"pagina-{i + 1:02d}.png"))
        doc[i].get_pixmap(dpi=int(o.get("dpi") or 150)).save(files[-1])
    return {"archivos": files}


def from_images(o):
    out = pymupdf.open()
    for f in o["images"]:
        pix = pymupdf.Pixmap(f)
        wide = pix.width > pix.height
        page = out.new_page(width=792 if wide else 612, height=612 if wide else 792)
        page.insert_image(page.rect + (24, 24, -24, -24), filename=f)
    save(out, o["out"])
    return summary(o["out"])


def self_test():
    import tempfile
    assert pages_of("1-3,5,-1", 6) == [0, 1, 2, 4, 5] and pages_of("4-", 6) == [3, 4, 5] and pages_of("", 2) == [0, 1]
    with tempfile.TemporaryDirectory() as t:
        p = lambda n: os.path.join(t, n)
        for name, texts in (("a.pdf", ["uno", "BORRADOR", "tres"]), ("b.pdf", ["cuatro"])):
            d = pymupdf.open()
            for x in texts:
                d.new_page().insert_text((72, 90), x, fontsize=20)
            d.save(p(name))
        r = join({"inputs": [{"file": p("a.pdf")}, {"file": p("b.pdf")}], "skip": "borrador", "number": True, "out": p("c.pdf")})
        assert r["paginas"] == 3 and r["quitadas"] == ["a.pdf pág. 2"] and "3 / 3" in r["inicio_de_cada_pagina"][2], r
        edit({"input": p("c.pdf"), "lock": "clave", "out": p("d.pdf")})
        try:
            open_pdf(p("d.pdf"))
            raise AssertionError("abrió sin contraseña")
        except SystemExit:
            pass
        assert edit({"input": p("d.pdf"), "password": "clave", "unlock": True, "watermark": "COPIA", "out": p("e.pdf")})["paginas"] == 3
        assert len(split({"input": p("e.pdf"), "groups": ["1-2", "3"], "out": t})["archivos"]) == 2
        img = images({"input": p("e.pdf"), "pages": "1", "out": p("img")})["archivos"]
        assert from_images({"images": img * 2, "out": p("f.pdf")})["paginas"] == 2
        for d in (p("c.pdf"),):
            assert edit({"input": d, "image": img[0], "compress": True, "rotate": 90, "out": p("g.pdf")})["paginas"] == 3
        pymupdf.TOOLS.store_shrink(100)
    return {"ok": True}


if __name__ == "__main__":
    job = json.loads(sys.argv[1])
    ops = {"join": join, "edit": edit, "split": split, "images": images, "from-images": from_images, "test": lambda o: self_test()}
    print(json.dumps(ops[job["op"]](job), ensure_ascii=False, indent=1))
