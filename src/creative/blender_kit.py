"""Corvy — Piezas listas para los scripts de Blender: escena limpia, materiales, luz, cámara y revisión de malla.

    from blender_kit import *
    limpiar()
    vaso = torno("Vaso", [(0, 0), (3, 0), (3.5, 10), (3.2, 10), (2.8, 0.4), (0, 0.4)])
    pintar(vaso, "#2f6fed", rugosidad=0.3)

Unidades: 1 unidad = 1 cm si se llamó limpiar("cm"); por defecto metros. blender.js guarda, revisa y saca las vistas.
"""
import json
import math
import sys

import bmesh
import bpy
from mathutils import Vector

ESCALAS = {"m": 1.0, "cm": 0.01, "mm": 0.001}


def limpiar(unidad="m"):
    """Escena vacía con la unidad de trabajo pedida."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    u = bpy.context.scene.unit_settings
    u.system = "METRIC"
    u.scale_length = ESCALAS[unidad]
    u.length_unit = {"m": "METERS", "cm": "CENTIMETERS", "mm": "MILLIMETERS"}[unidad]


def objeto(nombre, vertices, caras):
    """Objeto a partir de vértices y caras, con las normales hacia afuera."""
    malla = bpy.data.meshes.new(nombre)
    malla.from_pydata(vertices, [], caras)
    ob = bpy.data.objects.new(nombre, malla)
    bpy.context.scene.collection.objects.link(ob)
    bm = bmesh.new()
    bm.from_mesh(malla)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(malla)
    bm.free()
    return ob


def caja(nombre, x, y, z, en=(0, 0, 0)):
    """Caja de x·y·z apoyada en el piso; `en` es el centro de su base."""
    a, b = x / 2, y / 2
    v = [(sx * a, sy * b, h) for h in (0, z) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    c = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = objeto(nombre, v, c)
    ob.location = en
    return ob


def torno(nombre, perfil, lados=64):
    """Gira un perfil [(radio, altura), …] alrededor de Z: vasos, botellas, patas, ruedas.
    Empieza y termina en radio 0 para que quede cerrado."""
    v, c, anillos = [], [], []
    for r, h in perfil:
        if r <= 1e-9:
            v.append((0, 0, h))
            anillos.append([len(v) - 1])
        else:
            ini = len(v)
            v += [(r * math.cos(2 * math.pi * i / lados), r * math.sin(2 * math.pi * i / lados), h) for i in range(lados)]
            anillos.append(list(range(ini, ini + lados)))
    for a, b in zip(anillos, anillos[1:]):
        for i in range(lados):
            j = (i + 1) % lados
            cara = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            cara = list(dict.fromkeys(cara))
            if len(cara) >= 3:
                c.append(cara)
    ob = objeto(nombre, v, c)
    suavizar(ob)
    return ob


def modificar(ob, tipo, **opciones):
    """Agrega un modificador: BEVEL, SOLIDIFY, SUBSURF, MIRROR, ARRAY, BOOLEAN…"""
    m = ob.modifiers.new(tipo.title(), tipo)
    for k, valor in opciones.items():
        setattr(m, k, valor)
    return m


def aplicar(ob):
    """Convierte los modificadores en malla real."""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    nueva = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = nueva
    return ob


def restar(ob, *cortes):
    """Resta otros objetos (agujeros, ranuras) y los elimina."""
    for corte in cortes:
        modificar(ob, "BOOLEAN", operation="DIFFERENCE", object=corte, solver="EXACT")
        aplicar(ob)
        bpy.data.objects.remove(corte, do_unlink=True)
    return ob


def suavizar(ob, angulo=40):
    """Sombreado suave que respeta los bordes más marcados que `angulo` grados."""
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(angulo))


def _lineal(hexa):
    h = hexa.lstrip("#")
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (*[f(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4)], 1.0)


def pintar(ob, color="#cccccc", rugosidad=0.5, metal=0.0, transparente=0.0):
    """Material del objeto; color en hexadecimal."""
    mat = bpy.data.materials.new(f"{ob.name} material")
    mat.use_nodes = True
    p = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Base Color"].default_value = _lineal(color)
    p.inputs["Roughness"].default_value = rugosidad
    p.inputs["Metallic"].default_value = metal
    p.inputs["Transmission Weight"].default_value = transparente
    mat.diffuse_color = _lineal(color)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    return mat


# ---- Lo que sigue lo usa blender.js

def _mallas():
    return [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.hide_render]


def _limites():
    pts = [o.matrix_world @ Vector(c) for o in _mallas() for c in o.bound_box]
    if not pts:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return Vector(map(min, zip(*pts))), Vector(map(max, zip(*pts)))


def revisar():
    """Medidas y problemas de cada malla: bordes abiertos, caras sin área, escala sin aplicar."""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    objetos = []
    for o in _mallas():
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        bm = bmesh.new()
        bm.from_mesh(me)
        abiertos = sum(1 for e in bm.edges if not e.is_manifold)
        nulas = sum(1 for f in bm.faces if f.calc_area() < 1e-12)
        avisos = []
        if abiertos:
            avisos.append(f"{abiertos} bordes abiertos o repetidos: no es sólido (no sirve para imprimir en 3D)")
        elif bm.faces and bm.calc_volume(signed=True) < 0:
            avisos.append("normales hacia adentro")
        if nulas:
            avisos.append(f"{nulas} caras sin área")
        if any(abs(s - 1) > 1e-4 for s in o.scale):
            avisos.append("escala sin aplicar")
        if not o.data.materials:
            avisos.append("sin material")
        objetos.append({"nombre": o.name, "medidas": [round(d, 4) for d in o.dimensions], "triangulos": sum(len(f.verts) - 2 for f in bm.faces), "avisos": avisos})
        bm.free()
        ev.to_mesh_clear()
    a, b = _limites()
    u = bpy.context.scene.unit_settings.length_unit
    return {"unidad": {"CENTIMETERS": "cm", "MILLIMETERS": "mm"}.get(u, "m"), "medidas": [round(x, 4) for x in (b - a)], "base_z": round(a.z, 4),
            "triangulos": sum(o["triangulos"] for o in objetos), "objetos": objetos}


def _apuntar(ob, destino):
    ob.rotation_euler = (destino - ob.location).to_track_quat("-Z", "Y").to_euler()


VISTAS = {"perspectiva": (1.0, -1.25, 0.75), "frente": (0, -1, 0), "lado": (1, 0, 0), "arriba": (0, -0.001, 1)}


def fotografiar(destino, vistas, tam=800, usar_camara=False):
    """Imágenes de la escena. No modifica el archivo guardado: se llama después de guardar."""
    esc = bpy.context.scene
    r = esc.render
    r.resolution_x = r.resolution_y = tam
    r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    motores = {e.identifier for e in r.bl_rna.properties["engine"].enum_items}
    r.engine = next(e for e in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES") if e in motores)
    if usar_camara and esc.camera:
        r.filepath = f"{destino}-camara.png"
        bpy.ops.render.render(write_still=True)
        return [r.filepath]
    a, b = _limites()
    centro, radio = (a + b) / 2, max((b - a).length / 2, 1e-4)
    if not esc.world:
        esc.world = bpy.data.worlds.new("Fondo")
    esc.world.use_nodes = True
    fondo = next((n for n in esc.world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if fondo:
        fondo.inputs[0].default_value = (0.75, 0.78, 0.82, 1)
        fondo.inputs[1].default_value = 0.6
    if not any(o.type == "LIGHT" for o in esc.objects):
        for giro, fuerza in (((0.8, 0.1, 0.6), 3.0), ((1.0, 0, -1.2), 1.0)):
            sol = bpy.data.objects.new("Luz de vista previa", bpy.data.lights.new("Sol", "SUN"))
            sol.data.energy = fuerza
            sol.rotation_euler = giro
            esc.collection.objects.link(sol)
    cam = bpy.data.objects.new("Cámara de vista previa", bpy.data.cameras.new("Vista"))
    esc.collection.objects.link(cam)
    esc.camera = cam
    dist = radio / math.sin(cam.data.angle / 2) * 1.08
    cam.data.clip_start, cam.data.clip_end = dist / 1000, dist * 10
    fotos = []
    for v in vistas:
        cam.location = centro + Vector(VISTAS[v]).normalized() * dist
        _apuntar(cam, centro)
        r.filepath = f"{destino}-{v}.png"
        bpy.ops.render.render(write_still=True)
        fotos.append(r.filepath)
    return fotos


def exportar(ruta):
    """glb/gltf, fbx, obj, stl, ply o usd según la extensión."""
    ext = ruta.rsplit(".", 1)[-1].lower()
    escala = bpy.context.scene.unit_settings.scale_length
    if ext in ("glb", "gltf"):
        bpy.ops.export_scene.gltf(filepath=ruta, export_format="GLB" if ext == "glb" else "GLTF_SEPARATE", export_apply=True)
    elif ext == "fbx":
        bpy.ops.export_scene.fbx(filepath=ruta, apply_unit_scale=True)
    elif ext == "obj":
        bpy.ops.wm.obj_export(filepath=ruta, apply_modifiers=True)
    elif ext == "stl":
        # Los laminadores leen milímetros.
        bpy.ops.wm.stl_export(filepath=ruta, apply_modifiers=True, global_scale=escala * 1000)
    elif ext == "ply":
        bpy.ops.wm.ply_export(filepath=ruta, apply_modifiers=True)
    elif ext in ("usd", "usdc", "usdz"):
        bpy.ops.wm.usd_export(filepath=ruta)
    else:
        raise ValueError(f"No sé exportar a .{ext}")


def importar(ruta):
    ext = ruta.rsplit(".", 1)[-1].lower()
    if ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=ruta)
    elif ext == "fbx":
        bpy.ops.import_scene.fbx(filepath=ruta)
    elif ext in ("obj", "stl", "ply"):
        getattr(bpy.ops.wm, f"{ext}_import")(filepath=ruta)
    elif ext in ("usd", "usdc", "usdz"):
        bpy.ops.wm.usd_import(filepath=ruta)
    else:
        raise ValueError(f"No sé abrir .{ext}")


def _principal():
    """Etapas que pide blender.js, en orden: abrir → script → guardar → revisar → exportar → fotos."""
    p = json.loads(sys.argv[sys.argv.index("--") + 1])
    if p.get("abrir"):
        if p["abrir"].lower().endswith(".blend"):
            bpy.ops.wm.open_mainfile(filepath=p["abrir"], load_ui=False, use_scripts=False)
        else:
            limpiar()
            importar(p["abrir"])
    if p.get("script"):
        with open(p["script"], encoding="utf-8") as f:
            exec(compile(f.read(), p["script"], "exec"), {"__name__": "__main__", "__file__": p["script"]})
    if p.get("guardar"):
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=p["guardar"], compress=True)
    informe = revisar()
    for ruta in p.get("exportar", []):
        exportar(ruta)
    informe["fotos"] = fotografiar(p["fotos"], p["vistas"], p.get("tam", 800), p.get("camara", False)) if p.get("fotos") and informe["objetos"] else []
    print("CORVY_INFORME " + json.dumps(informe, ensure_ascii=False), flush=True)


__all__ = ["bpy", "bmesh", "math", "Vector", "limpiar", "objeto", "caja", "torno", "modificar", "aplicar", "restar", "suavizar", "pintar", "importar", "exportar"]

if __name__ == "__main__":
    # El script del usuario importa este mismo archivo por su nombre.
    sys.modules["blender_kit"] = sys.modules["__main__"]
    _principal()
