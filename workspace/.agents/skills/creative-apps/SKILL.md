---
name: creative-apps
description: Usar programas de edición, dibujo y modelado con mouse y teclado o por script - Photoshop, GIMP, Paint, Krita, Illustrator, Figma, Blender, SketchUp, Fusion, DaVinci, Premiere, CapCut, Audacity. Úsala para editar fotos, video o audio en un programa, dibujar en un lienzo o mover la vista 3D.
---

# Programas creativos

`node "$env:CORVY_DIR\src\creative\apps.js"` lista los instalados. Con un nombre (`apps.js "gimp"`) da sus atajos, cómo mover la vista y si se maneja sin ventana.

## Qué vía usar
1. ffmpeg o `img-opt.js`: cortar, unir, tamaño, formato, volumen.
2. Sin ventana (script del programa). Más rápido y no molesta al usuario.
3. Mouse y teclado: lo que solo existe en la ventana, o si el usuario lo pide.

Trabaja sobre una copia y guarda con otro nombre.

## Mouse en lienzos
Comando: `node "$env:CORVY_DIR\src\pc\pc-ctl.js"`. Puntos: `50%,40%` de la ventana · `@120,80` píxel de su `screenshot` · `640,360` de la pantalla. Prefiere los dos primeros: siguen sirviendo si la ventana se mueve.

- Trazo por varios puntos: `stroke @200,300 @260,250 @340,310 --in paint --ms 500`
- Figuras: `shape circle 50%,50% 60%,50% --in paint` (centro y borde) · `rect` · `line` · `ellipse` · `polygon`
- Arrastrar (clips, capas, deslizadores): `drag @300,700 @520,700 --in resolve`
- Botón central: `drag 50%,50% 60%,45% --in blender --button middle` (con `--mods shift` desplaza)
- Clic con tecla sostenida: `click @400,300 --in photoshop --mods shift`
- Acercar: `scroll up 3 --at 50%,50% --in blender --mods ctrl` (en Blender, sin `--mods`)
- Teclas: `key ctrl+j`. Valores exactos: atajo, `type "2.5"`, `key enter`.

## Ciclo
1. `screenshot <ventana>` y ábrela: los lienzos no aparecen en `snapshot`.
2. Elige la herramienta con su atajo, no buscando el ícono.
3. Una acción, otra captura. No encadenes más de 3 acciones sin mirar.
4. Si falla: `key ctrl+z` y prueba otra cosa. Dos fallos seguidos en lo mismo: cambia de vía.
5. Paneles, menús y cuadros de diálogo sí responden a `click "Exportar" --in <ventana>`.

El puntero es el del usuario: si está jugando o escribiendo, avísale antes de tomarlo.
