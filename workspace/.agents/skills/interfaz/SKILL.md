---
name: interfaz
description: Cambiar cómo se ve el panel corvyOS a gusto del usuario (color, pestañas ocultas, botones propios, CSS) sin tocar el código.
---

# Cambiar la interfaz de corvyOS

Los gustos de cada usuario viven en `data/ui.json` (no se publica y las actualizaciones no lo pisan). El panel lo aplica al instante, sin recompilar.

- Ver lo actual: `node "$env:CORVY_DIR\src\server\actions.js" ui.get`
- Cambiar (se mezcla con lo que ya había): `node "$env:CORVY_DIR\src\server\actions.js" ui.set '<json>'`
- Volver a lo de fábrica: `ui.set '{"reset":true}'`

Campos:
- `accent`: color principal `"#rrggbb"`. Elige uno con buen contraste sobre fondo oscuro (#0f172a); si el usuario dice un color por nombre, tradúcelo a hex.
- `hiddenTabs`: pestañas ocultas, de `inicio, control, agenda, hub, cuota, consola`. Chat y Sobre ti no se ocultan. Para mostrar de nuevo, manda la lista sin esa pestaña.
- `quickActions`: botones propios `[{"label":"Lofi","prompt":"pon música lofi en YouTube"}]` (máximo 8, aparecen en el chat vacío). Manda la lista completa: reemplaza la anterior.
- `css`: ajustes finos (tamaños, espaciados, esconder un bloque). Máximo 8000 caracteres; sin `@import`, sin `url()` externas. Las variables del tema: `--bg`, `--surface`, `--surface-2`, `--col-2` (acento), `--bg-ink` (texto), `--bg-sub` (texto suave), `--border-subtle`. Ejemplo: `html { font-size: 17px }`. Manda el CSS completo: reemplaza el anterior (léelo antes con ui.get y súmale lo nuevo).

Reglas:
- Gustos personales van aquí, nunca en `web/src` (eso es el código de todos y se pisa al actualizar).
- Si lo pedido no se puede con estos campos (una pantalla nueva, un dato que el panel no muestra), dilo y propón el cambio de código como tarea aparte, siguiendo la skill proyecto-corvy.
- Después de ui.set responde en una línea qué cambió; el usuario lo ve al momento.
