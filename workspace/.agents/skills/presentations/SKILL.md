---
name: presentations
description: Crear, mejorar o rediseñar presentaciones (PPTX/ODP) con calidad de diseñador. Usar cuando pidan "hazme una presentación", "mejórame este PPT", "rediséñalo", "se ve feo" o "arregla las diapositivas".
---

# Presentaciones con criterio de diseño

Herramienta: `node "$env:CORVY_DIR\src\documents\office.js"` (LibreOffice oculto: no abre ventanas).
Nunca sobrescribas el original: el resultado va a `<nombre>-mejorado.pptx`.

## Flujo "mejórame este PPT" (render → crítica → plan → reconstruir → verificar)
1. **Inspeccionar**: `office.js inspect "<archivo>"` (títulos, texto, notas e imágenes por lámina).
2. **Ver de verdad**: `office.js render "<archivo>"` genera un PNG por lámina. Míralos antes de opinar.
3. **Criticar**: `office.js critique "<archivo>"` (reglas sin IA + modelo con visión solo en láminas dudosas o cambiadas).
4. **Rediseñar**: `office.js redesign "<archivo>" [--theme oscuro|claro|corporativo|calido]`.
   Conserva todo el texto, las notas y las imágenes; divide láminas densas y pasa el sobrante a notas.
   Si quieres control fino, arma tú el spec por lámina y usa `create-pptx --spec` (ver campos abajo).
5. **Verificar**: `office.js verify "<salida>" --render` y vuelve a criticar. Máximo 2 pasadas de corrección.
6. **Entregar**: `[ARCHIVO: ruta]` + qué cambió en 3 líneas + lo que quedó pendiente (si algo).

## Rúbrica (lo que se revisa en cada lámina)
- Una idea por lámina. Máximo 6 viñetas y ~60 palabras; lo demás va a notas del orador.
- Cuerpo ≥ 18 pt (nunca < 14 pt). Títulos ~2x el cuerpo. Contraste texto/fondo ≥ 4.5:1.
- Márgenes ≥ 5 % del ancho; nada pegado al borde ni encima de otra cosa; nada cortado.
- Jerarquía clara: título, apoyo, detalle. Máximo 2 tipografías y 1 color de acento.
- Cifras importantes como número grande (`layout: "stat"`), no perdidas en una viñeta.
- Coherencia: mismos márgenes, colores y estilo de títulos en todo el mazo.

## Layouts disponibles en el spec (`create-pptx --spec`)
`cover`, `section` (`number`/`kicker`), `bullets`, `columns` (`columns:[{title,bullets}]`), `comparison`
(`left`/`right`), `table`, `quote` (`quote`, `author`), `stat` (`stats:[{value,label}]`, hasta 4), `timeline`
(`items:[{label,title,text}]`), `image` (`image:{path, position:left|right|full, fit, caption}`).
Extras: `source` ("CNE, 2026": sale al pie), `notes`, `shapes:[{type:rect|ellipse, x,y,w,h, color:accent|surface}]` (cm, lámina 25.4 x 14.29).
Revisa el spec antes de crear: `office.js lint --spec "<spec.json>"`.

## Reglas
- **Fuentes.** Cada lámina con cifras lleva `source` (institución y año). La lámina de fuentes pone el enlace exacto de la página, copiado de la búsqueda o de lo que abriste, nunca armado de memoria. Si no lo tienes, deja la portada del sitio.
- **No inventes datos.** Si falta una cifra, escribe "[dato pendiente]" y avísalo.
- Las imágenes deben existir en disco; si generas una, guárdala primero y pasa su ruta.
- Cada ciclo queda registrado en `data/design-cycles/`: úsalo para ver qué errores se repiten.
