"""Corvy — Escenas 3D animadas para videos promocionales. Lo corre promo.js dentro de Blender, sin ventana.
Recibe un JSON con { width, height, fps, samples, scenes: [{ frames, out, object, motion, colors, … }] }."""
import json
import math
import os
import random
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import objects as lib  # noqa: E402

# Ancho visible en unidades y dónde queda el objeto en el cuadro, según el formato.
FRAMING = {"vertical": (3.75, 0.0, 0.10), "square": (4.9, 0.0, 0.13), "wide": (7.0, -0.2, 0.02)}


def ease(t):
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3


def spring(t):
    """De 0 a 1 pasándose un poco, para que la entrada tenga vida."""
    if t <= 0:
        return 0.0
    return 1.0 if t >= 1 else 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2


def bounce(t):
    if t >= 1:
        return 0.0
    for start, end, height in ((0, 0.45, 1), (0.45, 0.78, 0.16), (0.78, 1, 0.04)):
        if t < end:
            u = (t - start) / (end - start)
            return 1 - u * u if start == 0 else height * 4 * u * (1 - u)
    return 0.0


def pose(motion, t):
    """Posición en el segundo t: (altura, giro en grados, escala, x, empuje de cámara). No depende de la duración."""
    z, yaw, size, x, push = 0.10 + 0.05 * math.sin(t * 1.9), 20 * math.sin(t * 0.85 - 0.5), spring(t / 0.55), 0.0, 0.035 * t
    if motion == "spin":
        yaw = 360 * ease(t / 1.6) + 16 * max(0, t - 1.2)
    elif motion == "drop":
        z, size, yaw = 0.06 + 3.6 * bounce(t / 0.95), 1.0, 12 * math.sin(t * 0.8)
    elif motion == "rise":
        z, size = z - 2.6 * (1 - ease(t / 0.9)), 1.0
    elif motion == "slide":
        x, size = 4.2 * (1 - ease(t / 0.8)), 1.0
    elif motion == "zoom":
        push = 0.5 * ease(t / 2.2) + 0.03 * t
    elif motion == "fly":
        z, x, size, yaw = z + 1.5 * (1 - ease(t / 1.1)), -3.2 * (1 - ease(t / 1.1)), 1.0, -50 * (1 - ease(t / 1.1)) + 12 * math.sin(t)
    return z, yaw, size, x, push


def world(colors, fmt):
    s = bpy.context.scene
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = lib.rgb(lib.mix(colors["bg"], "#ffffff", 0.35))
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.5
    # Fondo: degradado redondo que no recibe luces, así el color de marca sale igual en todas las escenas.
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 14, 0), rotation=(math.pi / 2, 0, 0))
    ob = bpy.context.object
    m = bpy.data.materials.new("fondo")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    node = lambda kind: t.nodes.new(kind)
    out, emit, ramp, dist, coord = node("ShaderNodeOutputMaterial"), node("ShaderNodeEmission"), node("ShaderNodeValToRGB"), node("ShaderNodeVectorMath"), node("ShaderNodeTexCoord")
    dist.operation = "DISTANCE"
    dist.inputs[1].default_value = (0.7 if fmt == "wide" else 0.5, 0.45, 0)
    ramp.color_ramp.elements[0].color = lib.rgb(colors["glow"])
    ramp.color_ramp.elements[1].color = lib.rgb(colors["bg"])
    ramp.color_ramp.elements[1].position = 0.72
    ramp.color_ramp.interpolation = "EASE"
    t.links.new(coord.outputs["Window"], dist.inputs[0])
    t.links.new(dist.outputs["Value"], ramp.inputs["Fac"])
    t.links.new(ramp.outputs["Color"], emit.inputs["Color"])
    t.links.new(emit.outputs[0], out.inputs[0])
    ob.data.materials.append(m)


def light(kind, loc, energy, size, color="#ffffff", target=(0, 0, 1)):
    d = bpy.data.lights.new("luz", kind)
    d.energy, d.color = energy, lib.rgb(color)[:3]
    if kind == "AREA":
        d.size = size
    ob = bpy.data.objects.new("luz", d)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def group(before, angle):
    """Junta lo nuevo en un solo control, lo centra sobre el pedestal y lo ajusta al cuadro."""
    parts = [o for o in bpy.context.collection.objects if o not in before]
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in parts:
        if o.type in {"MESH", "CURVE", "FONT", "SURFACE"}:
            e = o.evaluated_get(deps)
            pts += [e.matrix_world @ Vector(p) for p in e.bound_box]
    if not pts:
        raise ValueError("El objeto no tiene nada que mostrar.")
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    dim = hi - lo
    k = min(2.55 / max(dim.x, dim.y * 0.8, 1e-6), 2.35 / max(dim.z, 1e-6))
    inner = bpy.data.objects.new("ajuste", None)
    outer = bpy.data.objects.new("control", None)
    for e in (inner, outer):
        bpy.context.collection.objects.link(e)
    for o in parts:
        if o.parent is None:
            o.parent = inner
    a = math.radians(angle)
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)) * k
    inner.scale = (k, k, k)
    inner.rotation_euler.z = a
    inner.location = (-(center.x * math.cos(a) - center.y * math.sin(a)), -(center.x * math.sin(a) + center.y * math.cos(a)), -center.z)
    inner.parent = outer
    return outer


def decorations(colors, seed, confetti, fps, frames):
    rnd = random.Random(seed)
    tones = [colors["accent"], colors["second"], lib.mix(colors["accent"], "#ffffff", 0.5)]
    mats = []
    for tone in tones:
        o = lib.ball(0.1, (50, 50, 50))
        lib.paint(o, tone, 0.3)
        mats.append(o.data.materials[0])
    for i in range(7):
        side = -1 if i % 2 else 1
        loc = Vector((side * rnd.uniform(1.5, 2.9), rnd.uniform(1.5, 5), rnd.uniform(-0.4, 3.9)))
        ob = lib.ball(rnd.uniform(0.06, 0.2), loc) if i % 3 else lib.torus(rnd.uniform(0.12, 0.22), 0.045, loc, (rnd.random() * 3, rnd.random() * 3, 0))
        ob.data.materials.append(mats[i % 3])
        phase = rnd.random() * 6
        for f in range(1, frames + 1, 6):
            ob.location.z = loc.z + 0.16 * math.sin(f / fps * 1.1 + phase)
            ob.keyframe_insert("location", index=2, frame=f)
    if not confetti:
        return
    for i in range(70):
        s = rnd.uniform(0.035, 0.07)
        ob = lib.mesh("papel", [(-s, 0, -s * 0.6), (s, 0, -s * 0.6), (s, 0, s * 0.6), (-s, 0, s * 0.6)], [(0, 1, 2, 3)])
        ob.data.materials.append(mats[i % 3])
        x, y, top, speed, turn = rnd.uniform(-2.4, 2.4), rnd.uniform(-1.6, 2), rnd.uniform(4.2, 8.5), rnd.uniform(1.2, 2), rnd.uniform(2, 6)
        for f in range(1, frames + 1, 3):
            t = f / fps
            ob.location = (x + 0.25 * math.sin(t * 2 + i), y, top - speed * t)
            ob.rotation_euler = (t * turn, i, t * turn * 0.7)
            ob.keyframe_insert("location", frame=f)
            ob.keyframe_insert("rotation_euler", frame=f)


def turntable(job, sc):
    """Solo el objeto, sin fondo, meciéndose en un ciclo que empalma. Para webs."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    r = s.render
    r.engine, r.film_transparent, r.fps = "BLENDER_EEVEE", True, job["fps"]
    s.eevee.taa_render_samples = job["samples"]
    r.resolution_x, r.resolution_y = job["width"], job["height"]
    s.view_settings.view_transform = "Standard"
    r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGBA"
    c = sc["colors"]
    w = bpy.data.worlds.new("w")
    s.world, w.use_nodes = w, True
    w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.65
    light("AREA", (-3.2, -4.5, 5.2), 420, 3.5)
    light("AREA", (4.2, -3, 2.2), 160, 3)
    light("AREA", (2.2, 3.6, 4.6), 300, 2)
    before = set(bpy.context.collection.objects)
    lib.build(sc, {"main": c["main"], "second": c["second"], "font": job["font"], "image": sc.get("image")})
    control = group(before, lib.START_ANGLE.get(sc["object"], 0))
    cam = bpy.data.cameras.new("c")
    cam.lens = 72
    co = bpy.data.objects.new("c", cam)
    bpy.context.collection.objects.link(co)
    s.camera = co
    co.location = (0, -6.6, 1.9)
    co.rotation_euler = (Vector((0, 0, 1.2)) - co.location).to_track_quat("-Z", "Y").to_euler()
    for f in range(1, sc["frames"] + 1):
        a = 2 * math.pi * (f - 1) / sc["frames"]
        control.location.z = 0.03 + 0.05 * math.sin(a)
        sweep = sc.get("sweep")
        if sweep:
            # Recorrido para el desplazamiento: parte y termina mostrando la cara buena, inclinado hacia quien mira.
            t = (f - 1) / (sc["frames"] - 1)
            turn = 360 * t if sweep == 360 else -sweep * math.cos(math.pi * t)
            control.location.z = 0.1 + 0.16 * math.sin(math.pi * t)
            control.rotation_euler = (math.radians(10) * math.sin(2 * math.pi * t), math.radians(-9 + 18 * t), math.radians(turn))
        else:
            control.rotation_euler = (0, 0, math.radians(26) * math.sin(a))
        control.keyframe_insert("location", frame=f)
        control.keyframe_insert("rotation_euler", frame=f)
    s.frame_start, s.frame_end = 1, sc["frames"]
    r.filepath = os.path.join(sc["out"], "f_")
    bpy.ops.render.render(animation=True)
    print("CORVY_ESCENA " + json.dumps({"n": sc["n"]}), flush=True)


def make(job, sc):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    r = s.render
    r.engine = "BLENDER_EEVEE"
    s.eevee.taa_render_samples = job["samples"]
    r.resolution_x, r.resolution_y, r.resolution_percentage, r.fps = job["width"], job["height"], 100, job["fps"]
    s.view_settings.view_transform = "Standard"
    r.image_settings.file_format, r.image_settings.quality = "JPEG", 95
    c, fmt = sc["colors"], job["format"]
    world(c, fmt)
    light("AREA", (-3.2, -4.5, 5.2), 420, 3.5)
    light("AREA", (4.2, -3, 2.2), 150, 3, lib.mix(c["accent"], "#ffffff", 0.6))
    light("AREA", (2.2, 3.6, 4.6), 420, 2, lib.mix(c["accent"], "#ffffff", 0.35))
    base = lib.lathe([(0, -6), (1.42, -6), (1.42, -0.06), (1.38, 0), (0, 0)], 96)
    lib.paint(base, lib.mix(c["glow"], "#ffffff", 0.12), 0.45)
    lib.paint(lib.torus(1.42, 0.022, (0, 0, -0.16)), c["accent"], 0.3, glow=1.6)
    before = set(bpy.context.collection.objects)
    kind = sc["object"]
    lib.build(sc, {"main": sc.get("color") or c["accent"], "second": c["second"], "font": job["font"], "image": sc.get("image")})
    control = group(before, lib.START_ANGLE.get(kind, 0))
    decorations(c, sc.get("seed", 1), sc.get("confetti"), job["fps"], sc["frames"])
    span, shift_x, shift_y = FRAMING[fmt]
    cam = bpy.data.cameras.new("c")
    cam.lens, cam.sensor_width, cam.sensor_fit, cam.shift_x, cam.shift_y = 72, 36, "HORIZONTAL", shift_x, shift_y * job["height"] / job["width"]
    co = bpy.data.objects.new("c", cam)
    bpy.context.collection.objects.link(co)
    s.camera = co
    far = span * cam.lens / 36
    aim = Vector((0, 0, 1.12))
    for f in range(1, sc["frames"] + 1):
        z, yaw, size, x, push = pose(sc["motion"], (f - 1) / job["fps"])
        control.location, control.rotation_euler.z = (x, 0, z), math.radians(yaw)
        control.scale = (max(size, 0.001),) * 3
        co.location = (0, -far + push, 1.75)
        co.rotation_euler = (aim - co.location).to_track_quat("-Z", "Y").to_euler()
        for path in ("location", "rotation_euler", "scale"):
            control.keyframe_insert(path, frame=f)
        co.keyframe_insert("location", frame=f)
        co.keyframe_insert("rotation_euler", frame=f)
    s.frame_start, s.frame_end = 1, sc["frames"]
    r.filepath = os.path.join(sc["out"], "f_")
    if sc.get("still"):
        s.frame_set(sc["still"])
        r.filepath += "0001"
        bpy.ops.render.render(write_still=True)
    else:
        bpy.ops.render.render(animation=True)
    print("CORVY_ESCENA " + json.dumps({"n": sc["n"]}), flush=True)


if __name__ == "__main__":
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8") as fh:
        data = json.load(fh)
    for item in data["scenes"]:
        (turntable if item.get("turntable") else make)(data, item)
    print("CORVY_LISTO", flush=True)
