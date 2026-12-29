"""Corvy — Biblioteca de objetos 3D para videos promocionales. Cada función arma el objeto mirando a la cámara (-Y)."""
import math
import os

import bmesh
import bpy

GLASS = "#11151f"
WHITE = "#f7f8fa"


def rgb(hexa):
    h = hexa.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def mix(a, b, t):
    pa, pb = ([int(x.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)] for x in (a, b))
    return "#" + "".join(f"{round(p + (q - p) * t):02x}" for p, q in zip(pa, pb))


def paint(ob, color, rough=0.35, metal=0.0, glow=0.0, image=None):
    m = bpy.data.materials.new("m")
    m.use_nodes = True
    n = m.node_tree.nodes["Principled BSDF"]
    n.inputs["Base Color"].default_value = rgb(color)
    n.inputs["Roughness"].default_value = rough
    n.inputs["Metallic"].default_value = metal
    if glow:
        n.inputs["Emission Color"].default_value = rgb(color)
        n.inputs["Emission Strength"].default_value = glow
    if image:
        t = m.node_tree.nodes.new("ShaderNodeTexImage")
        t.image = image
        t.extension = "EXTEND"
        # La pantalla o etiqueta emite un poco: se lee igual aunque quede en sombra.
        for socket in ("Base Color", "Emission Color"):
            m.node_tree.links.new(t.outputs["Color"], n.inputs[socket])
        n.inputs["Emission Strength"].default_value = 0.55
    ob.data.materials.clear()
    ob.data.materials.append(m)
    return ob


def finish(ob, bevel=0.0, segments=4, smooth=True):
    if bevel:
        b = ob.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method, b.harden_normals = bevel, segments, "ANGLE", smooth
    if smooth and ob.type == "MESH":
        for p in ob.data.polygons:
            p.use_smooth = True
    return ob


def mesh(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def outline(points, depth, y=0.0, bevel=0.0, segments=4):
    """Silueta (x, z) con grosor hacia atrás. y es la cara de adelante."""
    n = len(points)
    area = sum(points[i][0] * points[(i + 1) % n][1] - points[(i + 1) % n][0] * points[i][1] for i in range(n))
    if area < 0:
        points = points[::-1]
    verts = [(x, y, z) for x, z in points] + [(x, y + depth, z) for x, z in points]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    ob = mesh("silueta", verts, faces)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return finish(ob, bevel, segments)


def rrect(w, h, r, cx=0.0, cz=0.0, steps=10):
    pts = []
    for ax, az, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(steps + 1):
            a = math.radians(start + 90 * i / steps)
            pts.append((cx + ax * (w / 2 - r) + r * math.cos(a), cz + az * (h / 2 - r) + r * math.sin(a)))
    return pts


def slab(w, h, r, depth, cx=0.0, cz=0.0, y=0.0, bevel=0.0):
    return outline(rrect(w, h, r, cx, cz), depth, y, bevel)


def picture(path, w, h, r, y, cx=0.0, cz=0.0):
    """Cara con imagen que llena el espacio sin deformarse."""
    ob = mesh("imagen", [(x, y, z) for x, z in rrect(w, h, r, cx, cz)], [tuple(range(44))])
    img = bpy.data.images.load(path)
    ratio = (img.size[0] / max(1, img.size[1])) / (w / h)
    sx, sy = (1 / ratio, 1) if ratio > 1 else (1, ratio)
    uv = ob.data.uv_layers.new()
    for loop in ob.data.loops:
        x, _, z = ob.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (0.5 + (x - cx) / w * sx, 0.5 + (z - cz) / h * sy)
    return paint(ob, WHITE, 0.4, image=img)


def box(w, d, h, cx=0.0, cy=0.0, z=0.0, bevel=0.03):
    v = [(cx + sx * w / 2, cy + sy * d / 2, z + sz * h) for sz in (0, 1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    return finish(mesh("caja", v, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]), bevel)


def lathe(profile, sides=72, cx=0.0, cy=0.0, bevel=0.0):
    """Todo lo redondo: perfil [(radio, alto)] que empieza y termina en radio 0."""
    verts, faces, rings = [], [], []
    for r, z in profile:
        if r < 1e-6:
            rings.append([len(verts)])
            verts.append((cx, cy, z))
        else:
            rings.append(list(range(len(verts), len(verts) + sides)))
            verts += [(cx + r * math.cos(2 * math.pi * i / sides), cy + r * math.sin(2 * math.pi * i / sides), z) for i in range(sides)]
    for a, b in zip(rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            q = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            q = list(dict.fromkeys(q))
            if len(q) > 2:
                faces.append(tuple(q))
    ob = finish(mesh("torno", verts, faces), bevel)
    for p in ob.data.polygons:
        p.use_smooth = True
    e = ob.modifiers.new("e", "EDGE_SPLIT")
    e.split_angle = math.radians(35)
    return ob


def torus(big, small, loc=(0, 0, 0), rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=big, minor_radius=small, major_segments=72, minor_segments=20, location=loc, rotation=rot)
    return finish(bpy.context.object)


def ball(r, loc):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=48, ring_count=24, location=loc)
    return finish(bpy.context.object)


def disc(r, depth, y, cz, bevel=0.03):
    return outline([(r * math.cos(2 * math.pi * i / 72), cz + r * math.sin(2 * math.pi * i / 72)) for i in range(72)], depth, y, bevel)


def lettering(text, size, y, cz, depth=0.05, font=None, cx=0.0, bevel=0.0):
    c = bpy.data.curves.new("texto", "FONT")
    c.body, c.size, c.extrude, c.bevel_depth, c.bevel_resolution = text, size, depth / 2, bevel, 3
    c.align_x, c.align_y = "CENTER", "CENTER"
    if font and os.path.exists(font):
        c.font = bpy.data.fonts.load(font, check_existing=True)
    ob = bpy.data.objects.new("texto", c)
    bpy.context.collection.objects.link(ob)
    ob.location, ob.rotation_euler = (cx, y, cz), (math.pi / 2, 0, 0)
    return ob


# --- Objetos ---------------------------------------------------------------------------------------------
# c: { main, second, font, image }. main es el color del objeto; second, el de sus detalles.

def screen_ui(c, w, h, r, y, cz):
    """Pantalla de ejemplo cuando no hay captura: bloques simples, sin texto falso."""
    paint(slab(w, h, r, 0.004, 0, cz, y), WHITE, 0.4, glow=0.35)
    paint(slab(w * 0.86, h * 0.3, r * 0.5, 0.006, 0, cz + h * 0.25, y - 0.006), c["main"], 0.4, glow=0.35)
    for i in range(3):
        z = cz - h * (0.02 + 0.13 * i)
        paint(slab(w * 0.18, w * 0.18, w * 0.05, 0.006, -w * 0.33, z, y - 0.006), mix(c["main"], WHITE, 0.45), 0.4, glow=0.3)
        paint(slab(w * 0.55, h * 0.025, h * 0.012, 0.006, w * 0.1, z + h * 0.018, y - 0.006), "#c5cad6", 0.4, glow=0.3)
        paint(slab(w * 0.36, h * 0.02, h * 0.01, 0.006, w * 0.005, z - h * 0.02, y - 0.006), "#dfe3ea", 0.4, glow=0.3)
    paint(slab(w * 0.86, h * 0.075, h * 0.037, 0.006, 0, cz - h * 0.42, y - 0.006), c["main"], 0.4, glow=0.4)


def phone(c):
    paint(slab(1.12, 2.3, 0.17, 0.12, 0, 1.15, 0, 0.025), "#23262f", 0.25, 0.7)
    if c["image"]:
        picture(c["image"], 1.03, 2.2, 0.13, -0.004, 0, 1.15)
    else:
        screen_ui(c, 1.03, 2.2, 0.13, -0.006, 1.15)
    paint(slab(0.3, 0.07, 0.035, 0.006, 0, 2.15, -0.02), "#05060a", 0.2)


def laptop(c):
    paint(box(2.5, 1.6, 0.09, 0, 0.0, 0, 0.03), "#c9cdd6", 0.3, 0.8)
    paint(box(2.1, 0.75, 0.01, 0, 0.18, 0.088, 0.004), "#2b2f3a", 0.6)
    paint(box(0.7, 0.42, 0.006, 0, -0.5, 0.088, 0.003), "#b4b9c4", 0.4, 0.6)
    before = set(bpy.data.objects)
    paint(slab(2.5, 1.6, 0.07, 0.06, 0, 0.8, 0, 0.015), "#c9cdd6", 0.3, 0.8)
    paint(slab(2.42, 1.52, 0.05, 0.006, 0, 0.8, -0.006), GLASS, 0.3)
    if c["image"]:
        picture(c["image"], 2.3, 1.4, 0.03, -0.012, 0, 0.8)
    else:
        paint(slab(2.3, 1.4, 0.03, 0.004, 0, 0.8, -0.014), WHITE, 0.4, glow=0.35)
        paint(slab(2.3, 0.16, 0.02, 0.004, 0, 1.42, -0.02), c["main"], 0.4, glow=0.35)
        paint(slab(1.0, 0.7, 0.05, 0.004, -0.55, 0.85, -0.02), mix(c["main"], WHITE, 0.35), 0.4, glow=0.35)
        for i in range(4):
            paint(slab(0.8 - 0.12 * i, 0.07, 0.03, 0.004, 0.55 - 0.06 * i, 1.1 - 0.17 * i, -0.02), "#c5cad6", 0.4, glow=0.3)
    lid = [o for o in bpy.data.objects if o not in before]
    for o in lid:
        o.rotation_euler = (math.radians(-14), 0, 0)
        o.location = (0, 0.74, 0.07)


def card(c):
    paint(slab(2.5, 1.55, 0.14, 0.05, 0, 0.8, 0, 0.012), c["main"], 0.25, 0.25)
    if c["image"]:
        picture(c["image"], 2.46, 1.51, 0.12, -0.004, 0, 0.8)
        return
    paint(slab(0.36, 0.28, 0.06, 0.012, -0.85, 0.95, -0.012), "#e8c464", 0.25, 0.9)
    for i in range(4):
        paint(slab(0.4, 0.06, 0.03, 0.008, -0.85 + i * 0.52, 0.55, -0.008), WHITE, 0.4)
    paint(disc(0.2, 0.01, -0.01, 1.25, 0), c["second"], 0.4).location.x = 0.75
    paint(disc(0.2, 0.01, -0.014, 1.25, 0), WHITE, 0.4).location.x = 0.97


def package(c):
    paint(box(1.9, 1.5, 1.5, 0, 0, 0, 0.05), "#c99a62", 0.75)
    paint(box(0.34, 1.52, 1.52, 0, 0, -0.005, 0.045), c["main"], 0.4)
    if c["image"]:
        picture(c["image"], 1.0, 0.75, 0.05, -0.77, 0, 0.72)
    else:
        paint(slab(0.75, 0.5, 0.05, 0.01, 0.0, 0.7, -0.775), WHITE, 0.6)
        for i in range(3):
            paint(slab(0.5 - i * 0.1, 0.05, 0.02, 0.006, -0.05 * i, 0.82 - 0.12 * i, -0.782), "#9aa1ae", 0.6)


def bag(c):
    b = paint(box(1.6, 0.75, 1.75, 0, 0, 0, 0.03), c["main"], 0.5)
    for v in b.data.vertices:
        if v.co.z > 1:
            v.co.x *= 1.1
    for y in (-0.36, 0.36):
        t = paint(torus(0.34, 0.032, (0, y, 1.72), (math.pi / 2, 0, 0)), c["second"], 0.5)
        t.scale.y = 1.25
    if c["image"]:
        picture(c["image"], 1.05, 1.05, 0.08, -0.385, 0, 0.85)
    else:
        paint(heart_shape(0.62, 0.03, -0.4, 0.85), WHITE, 0.4)


def bottle(c):
    paint(lathe([(0, 0), (0.5, 0), (0.55, 0.05), (0.55, 1.45), (0.5, 1.65), (0.24, 1.85), (0.22, 2.05), (0, 2.05)]), c["main"], 0.12, 0.05)
    paint(lathe([(0, 2.0), (0.27, 2.0), (0.27, 2.32), (0.24, 2.35), (0, 2.35)]), c["second"], 0.35)
    if c["image"]:
        # Etiqueta curvada por delante.
        n, w, h = 24, 1.5, 0.95
        a = [(-w / 2 + w * i / n) / 0.556 for i in range(n + 1)]
        ob = mesh("etiqueta", [(0.556 * math.sin(t), -0.556 * math.cos(t), z) for z in (0.3, 0.3 + h) for t in a], [(i, i + 1, i + n + 2, i + n + 1) for i in range(n)])
        img = bpy.data.images.load(c["image"])
        ratio = (img.size[0] / max(1, img.size[1])) / (w / h)
        sx, sy = (1 / ratio, 1) if ratio > 1 else (1, ratio)
        uv = ob.data.uv_layers.new()
        for loop in ob.data.loops:
            k = loop.vertex_index
            uv.data[loop.index].uv = (0.5 + (k % (n + 1) / n - 0.5) * sx, 0.5 + (k // (n + 1) - 0.5) * sy)
        paint(finish(ob), WHITE, 0.5, image=img)
    else:
        paint(lathe([(0.553, 0.35), (0.562, 0.36), (0.562, 1.2), (0.553, 1.21)]), WHITE, 0.5)
        paint(disc(0.2, 0.05, -0.59, 0.78, 0.01), c["second"], 0.4)


def cup(c):
    paint(lathe([(0, 0), (0.52, 0), (0.54, 0.03), (0.72, 1.7), (0, 1.7)]), WHITE, 0.5)
    paint(lathe([(0.571, 0.45), (0.6, 0.45), (0.685, 1.2), (0.665, 1.2)]), c["main"], 0.6)
    paint(lathe([(0, 1.68), (0.77, 1.68), (0.77, 1.76), (0.7, 1.8), (0.67, 1.95), (0.6, 1.95), (0.58, 1.89), (0, 1.89)]), c["second"], 0.35)
    if c["image"]:
        picture(c["image"], 0.6, 0.6, 0.29, -0.67, 0, 0.83)


def coin(c):
    gold = "#ffb51f"
    paint(disc(0.95, 0.2, -0.1, 1.0, 0.04), gold, 0.28, 0.25)
    paint(torus(0.8, 0.035, (0, -0.1, 1.0), (math.pi / 2, 0, 0)), "#ffd257", 0.25, 0.25)
    paint(lettering("$", 1.35, -0.13, 1.0, 0.08, c["font"], bevel=0.012), "#ffe08a", 0.25, 0.2)


def car(c):
    lower = [(-1.45, 0.28), (1.45, 0.28), (1.5, 0.5), (1.42, 0.72), (0.8, 0.82), (-1.25, 0.86), (-1.47, 0.7)]
    cabin = [(-1.12, 0.8), (0.82, 0.8), (0.32, 1.28), (0.18, 1.33), (-0.72, 1.33), (-0.86, 1.28)]
    paint(outline(lower, 1.3, -0.65, 0.09, 5), c["main"], 0.18, 0.35)
    paint(outline(cabin, 1.14, -0.57, 0.08, 5), c["main"], 0.18, 0.35)
    for y in (-0.578, 0.566):
        paint(outline([(-0.93, 0.88), (-0.22, 0.88), (-0.22, 1.23), (-0.72, 1.23)], 0.012, y), GLASS, 0.08, 0.3)
        paint(outline([(-0.13, 0.88), (0.6, 0.88), (0.24, 1.23), (-0.13, 1.23)], 0.012, y), GLASS, 0.08, 0.3)
    front = paint(mesh("parabrisas", [(0.8, -0.48, 0.86), (0.8, 0.48, 0.86), (0.36, 0.43, 1.275), (0.36, -0.43, 1.275)], [(0, 1, 2, 3)]), GLASS, 0.08, 0.3)
    front.location.x = 0.035
    for x in (-0.88, 0.92):
        for y in (-0.7, 0.48):
            w = paint(disc(0.31, 0.22, y, 0.31, 0.04), "#16181e", 0.7)
            w.location.x = x
            h = paint(disc(0.17, 0.02, y - 0.012 if y < 0 else y + 0.212, 0.31, 0.005), "#d5d9e2", 0.25, 0.85)
            h.location.x = x
    for y in (-0.45, 0.45):
        paint(ball(0.1, (1.43, y, 0.6)), "#fff6d8", 0.2, glow=1.6).scale = (0.45, 1.2, 0.8)
        paint(ball(0.09, (-1.45, y, 0.66)), "#ff3b3b", 0.3, glow=0.9).scale = (0.35, 1.3, 0.8)


def house(c):
    paint(box(1.7, 1.4, 1.1, 0, 0, 0, 0.03), WHITE, 0.6)
    paint(outline([(-1.08, 1.05), (1.08, 1.05), (0, 1.95)], 1.7, -0.85, 0.04), c["main"], 0.45)
    paint(slab(0.42, 0.75, 0.05, 0.04, -0.35, 0.375, -0.73, 0.01), c["second"], 0.4)
    paint(slab(0.5, 0.42, 0.05, 0.03, 0.42, 0.62, -0.725, 0.01), "#ffe9a8", 0.3, glow=0.8)
    paint(box(0.24, 0.24, 0.6, 0.55, 0.2, 1.35, 0.02), c["main"], 0.5)


def pin(c):
    prof = [(0, 0)] + [(0.72 * math.sin(a), 1.45 - 0.72 * math.cos(a)) for a in (math.radians(d) for d in range(58, 181, 6))]
    prof[-1] = (0, prof[-1][1])
    paint(lathe(prof), c["main"], 0.22, 0.1)
    paint(disc(0.3, 0.1, -0.76, 1.47, 0.03), WHITE, 0.35)


def heart_shape(size, depth, y, cz, bevel=0.0):
    pts = []
    for i in range(80):
        t = 2 * math.pi * i / 80
        pts.append((size / 34 * 16 * math.sin(t) ** 3, cz + size / 34 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t) + 2.5)))
    return outline(pts, depth, y, bevel)


def heart(c):
    paint(heart_shape(2.1, 0.55, -0.27, 1.0, 0.16), c["main"], 0.2, 0.05)


def star(c):
    pts = [((0.98 if i % 2 == 0 else 0.45) * math.sin(math.pi * i / 5), 1.0 + (0.98 if i % 2 == 0 else 0.45) * math.cos(math.pi * i / 5)) for i in range(10)]
    paint(outline(pts, 0.4, -0.2, 0.09, 5), "#ffb51f", 0.28, 0.12)


def check(c):
    paint(disc(0.95, 0.3, -0.15, 1.0, 0.08), c["main"], 0.25, 0.05)
    pts = [(-0.5, 1.0), (-0.36, 1.14), (-0.13, 0.91), (0.38, 1.42), (0.52, 1.28), (-0.13, 0.63)]
    paint(outline(pts, 0.14, -0.25, 0.03), WHITE, 0.3)


def calendar(c):
    paint(slab(1.9, 1.85, 0.16, 0.2, 0, 0.95, 0, 0.03), WHITE, 0.5)
    paint(slab(1.9, 0.48, 0.14, 0.22, 0, 1.66, -0.02, 0.03), c["main"], 0.4)
    for x in (-0.5, 0.5):
        paint(slab(0.1, 0.36, 0.05, 0.1, x, 1.92, -0.06, 0.02), "#3a3f4c", 0.3, 0.6)
    for r in range(3):
        for k in range(4):
            on = (r, k) == (1, 2)
            paint(slab(0.3, 0.26, 0.06, 0.03, -0.6 + 0.4 * k, 1.13 - 0.36 * r, -0.03, 0.006), c["second"] if on else "#dde1e9", 0.5)


def key(c):
    paint(torus(0.42, 0.13, (0, 0, 1.75), (math.pi / 2, 0, 0)), "#ffb51f", 0.28, 0.25)
    paint(slab(0.2, 1.35, 0.06, 0.2, 0, 0.67, -0.1, 0.03), "#ffb51f", 0.28, 0.25)
    for z, w in ((0.14, 0.42), (0.44, 0.32)):
        paint(slab(w, 0.18, 0.04, 0.2, w / 2, z, -0.1, 0.03), "#ffb51f", 0.28, 0.25)


def chart(c):
    for i, h in enumerate((0.55, 0.95, 1.35, 1.95)):
        paint(box(0.4, 0.4, h, -0.84 + 0.56 * i, 0, 0, 0.05), c["second"] if i == 3 else mix(c["main"], WHITE, 0.4 - 0.13 * i), 0.3)


def gift(c):
    paint(box(1.55, 1.4, 1.1, 0, 0, 0, 0.04), c["main"], 0.4)
    paint(box(1.7, 1.55, 0.32, 0, 0, 1.06, 0.04), c["main"], 0.35)
    paint(box(0.28, 1.58, 1.41, 0, 0, -0.005, 0.03), c["second"], 0.3)
    for s in (-1, 1):
        t = paint(torus(0.26, 0.075, (0.27 * s, -0.05, 1.6), (math.pi / 2, 0.5 * s, 0)), c["second"], 0.3)
        t.scale.x = 1.25
    paint(ball(0.13, (0, -0.07, 1.47)), c["second"], 0.3)


def rocket(c):
    paint(lathe([(0, 0.35), (0.34, 0.35), (0.46, 0.8), (0.48, 1.2), (0.38, 1.7), (0, 1.7)]), WHITE, 0.3)
    paint(lathe([(0.385, 1.69), (0.24, 2.05), (0.09, 2.3), (0, 2.36)]), c["main"], 0.3)
    paint(lathe([(0, 0.2), (0.24, 0.2), (0.3, 0.37), (0, 0.37)]), "#3a3f4c", 0.3, 0.7)
    for k in range(3):
        f = paint(outline([(0.38, 0.95), (0.85, 0.42), (0.85, 0.12), (0.34, 0.45)], 0.09, -0.045, 0.02), c["main"], 0.3)
        f.rotation_euler.z = math.radians(30 + 120 * k)
    paint(torus(0.19, 0.045, (0, -0.47, 1.25), (math.pi / 2, 0, 0)), c["second"], 0.3)
    paint(disc(0.18, 0.03, -0.475, 1.25, 0), "#8fd3ff", 0.1, glow=0.3)
    paint(lathe([(0, -0.35), (0.09, -0.1), (0.17, 0.08), (0.15, 0.21), (0, 0.21)]), "#ffb02e", 0.5, glow=2.5)


def logo(c):
    if not c["image"]:
        raise ValueError('El objeto "logo" necesita "image" con la ruta del logo.')
    img = bpy.data.images.load(c["image"], check_existing=True)
    r = img.size[0] / max(1, img.size[1])
    w, h = (2.3, 2.3 / r) if r >= 1 else (2.1 * r, 2.1)
    paint(slab(w + 0.3, h + 0.3, 0.16, 0.16, 0, h / 2 + 0.15, 0, 0.03), WHITE, 0.4)
    picture(c["image"], w, h, 0.03, -0.012, 0, h / 2 + 0.15)


def text3d(c, text):
    ob = paint(lettering(text, 1.0, 0, 1.0, 0.3, c["font"], bevel=0.02), c["main"], 0.22, 0.15)
    ob.data.space_line = 0.85
    return ob


def model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        with bpy.data.libraries.load(path) as (src, dst):
            dst.objects = src.objects
        for o in dst.objects:
            if o and o.type in {"MESH", "CURVE", "FONT", "EMPTY", "SURFACE"}:
                bpy.context.collection.objects.link(o)
        return
    ops = {".glb": bpy.ops.import_scene.gltf, ".gltf": bpy.ops.import_scene.gltf, ".fbx": bpy.ops.import_scene.fbx, ".obj": bpy.ops.wm.obj_import, ".stl": bpy.ops.wm.stl_import}
    ops[ext](filepath=path)


LIBRARY = {f.__name__: f for f in (phone, laptop, card, bag, bottle, cup, coin, car, house, pin, heart, star, check, calendar, key, chart, gift, rocket, logo)}
LIBRARY["box"] = package
# Vistos de costado o con volumen: parten girados para que se entienda la forma.
START_ANGLE = {"car": -32, "box": -28, "gift": -28, "house": -28, "laptop": -18, "bag": -22}


def build(spec, c):
    kind = spec["object"]
    if kind.startswith("text:"):
        text3d(c, kind[5:].strip())
    elif kind in LIBRARY:
        LIBRARY[kind](c)
    else:
        model(kind)
        for o in bpy.context.collection.objects:
            if o.type == "MESH" and not o.data.materials:
                paint(o, c["main"], 0.35)
