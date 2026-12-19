---
name: diseno-interfaces
description: Diseñar o rediseñar pantallas, landings y apps con calidad profesional sin depender de Forja. Usar cuando pidan una interfaz nueva, "que se vea más pro", un rediseño o revisar diseño antes de entregar.
---

# Diseño de interfaces (versión pública, sin Forja)

Si la skill `forja` está instalada en este PC, úsala: tiene más material. Esta skill es el mínimo que siempre existe.

## Antes de dibujar
1. Lee las reglas de diseño aprendidas del usuario: `node "$env:CORVY_DIR\src\ai\learn.js" rules design`.
2. Define en 3 líneas: para quién es, qué acción principal debe hacer, y el tono (sobrio, cálido, técnico...).
3. Elige un sistema y no lo rompas: 1 tipografía (2 como máximo), 1 color de acento, escala de espacios 4/8/12/16/24/32/48.

## Reglas que siempre se cumplen
- Jerarquía: un solo elemento protagonista por pantalla; el botón principal se distingue a simple vista.
- Texto de cuerpo ≥ 16 px en web (≥ 14 px en apps densas), interlineado 1.4 a 1.6, líneas de 60 a 80 caracteres.
- Contraste ≥ 4.5:1 para texto; estados hover/focus/disabled visibles; áreas táctiles ≥ 44 px.
- Responsive de verdad: sin scroll horizontal en 390 px; menú usable en celular.
- Contenido real o marcado como ejemplo ([PRECIO], [DIRECCIÓN]); nada de "lorem ipsum" en una entrega.
- Imágenes optimizadas (`node "$env:CORVY_DIR\src\tools\img-opt.js"`), con `alt` y tamaño reservado para que no salte el diseño.

## Verificar (obligatorio antes de entregar)
- Capturas: `node "$env:CORVY_DIR\src\tools\qa-web.js" shots <url> --widths 390,768,1280` y míralas una por una.
- Links: `node "$env:CORVY_DIR\src\tools\qa-web.js" links <url> --depth 1`.
- Pide al agente Inspector el veredicto; solo se entrega con PASA (ver skill `proyectos`, Fase 4).

## Aprender
Cuando el usuario corrija algo de diseño ("los botones muy chicos", "no me gusta ese azul"), guárdalo como regla de
diseño para la próxima vez (Corvy lo hace con su comando de aprender; categoría `design`).
