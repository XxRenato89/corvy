---
name: 3d-modeling
description: Modelar en 3D con Blender - crear objetos y escenas, piezas para imprimir, modelos para juegos o web, convertir entre GLB, FBX, OBJ y STL, sacar renders y revisar mallas. Úsala cuando pidan un modelo 3D, un .blend, un .stl o "hazme X en Blender".
---

# Modelado 3D

Comando: `node "$env:CORVY_DIR\src\creative\blender.js" <acción>`. Corre Blender sin abrir ventana.

| Acción | Para qué |
|---|---|
| `run modelo.py --out modelo.blend [--export glb,stl]` | Crear. Imprime medidas, avisos y 4 vistas. |
| `run cambios.py --from base.glb --out nuevo.blend` | Modificar algo existente (el original no cambia). |
| `inspect archivo` | Medidas, triángulos y problemas. |
| `preview archivo [--camera]` | Solo imágenes. |
| `convert a.fbx b.glb` | Cambiar de formato. |
| `open modelo.blend` | Mostrárselo al usuario en Blender. |

## Script
```python
from blender_kit import *
limpiar("cm")                                   # m, cm o mm: los números van en esa unidad
mesa = caja("Cubierta", 120, 60, 3, en=(0, 0, 72))
modificar(mesa, "BEVEL", width=0.4, segments=3)
pintar(mesa, "#8a5a33", rugosidad=0.6)
```
- `caja(nombre, x, y, z, en=centro de la base)`.
- `torno(nombre, [(radio, altura), …])`: todo lo redondo. Empieza y termina en radio 0 para que quede cerrado.
- `objeto(nombre, vertices, caras)`: forma libre.
- `restar(ob, corte)`: agujeros. El corte debe sobresalir de la pieza, nunca terminar al ras.
- `modificar(ob, "MIRROR"|"ARRAY"|"SOLIDIFY"|"SUBSURF"|"BEVEL", opcion=valor)`, `aplicar(ob)`, `suavizar(ob)`.
- `pintar(ob, "#hex", rugosidad, metal, transparente)`.
- `bpy`, `bmesh`, `math` y `Vector` ya vienen importados para lo demás.
- No guardes, exportes ni renderices dentro del script: lo hace `run`.

## Que quede bien
- Antes del script, escribe en una línea cómo se usa: qué se apoya dónde y hacia dónde empuja el peso. Al terminar, compruébalo en la vista de lado. En un soporte, el respaldo se inclina alejándose del tope y el objeto descansa entre los dos.
- Medidas reales. Una taza mide 9 cm de alto, una puerta 200 cm.
- Arma lo complejo por partes y mira las vistas en cada etapa. No escribas 300 líneas de una vez.
- Las piezas que se tocan se superponen un poco: si solo se rozan se ve una rendija.
- Un biselado chico en los cantos hace la diferencia entre "cubo" y "objeto".
- Imprimir en 3D: sin `bordes abiertos`, pared de 1,2 mm o más, base plana en z=0, `limpiar("mm")` y `--export stl`.
- Juegos y web: GLB, pocos triángulos (objeto chico, menos de 5 mil).
- `REVISAR: escala sin aplicar` importa si se exporta a un juego.

## Personas, animales y formas orgánicas
Por script salen toscas: dilo antes de empezar. Ofrece una versión estilizada o partir de un modelo que el usuario tenga.

## En la ventana de Blender
Solo si el usuario quiere verlo o trabajar ahí: `open` y luego la skill `creative-apps`.
